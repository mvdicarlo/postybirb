import {
  ConnectedSocket,
  MessageBody,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import { Logger } from '@postybirb/logger';
import { PlatformBrowserView, PlatformService } from '@postybirb/platform';
import {
  LOGIN_WINDOW_CLOSED,
  LOGIN_WINDOW_COMMAND,
  LOGIN_WINDOW_CURSOR,
  LOGIN_WINDOW_FRAME,
  LOGIN_WINDOW_STATE,
} from '@postybirb/socket-events';
import {
  LoginWindowCommand,
  LoginWindowCommandSchema,
  LoginWindowState,
} from '@postybirb/types';
import { Socket } from 'socket.io';

/** A client that does not confirm a frame in time is only sent the next one. */
const FRAME_TIMEOUT = 10_000;
/** An open page costs memory, also when it was forgotten in some browser tab. */
const MAX_WINDOWS = 4;
const IDLE_TIMEOUT = 30 * 60_000;
/** Phones cut the connection while another app is used, to copy the password for example. */
const RECONNECT_TIMEOUT = 5 * 60_000;

type OpenCommand = Extract<LoginWindowCommand, { type: 'open' }>;

interface LoginWindow {
  /** Another one when the connection was lost and is back. */
  client: Socket;
  accountId: string;
  view?: PlatformBrowserView;
  state?: LoginWindowState;
  closeTimer?: NodeJS.Timeout;
}

/**
 * Lets clients without a <webview> log in to websites, a browser for example.
 *
 * The login page is open on the server, in the session of the account. The
 * client sees pictures of it and sends back clicks and keys. WSGateway only lets
 * sockets in that know the remote password.
 */
@WebSocketGateway({ cors: true })
export class LoginWindowGateway implements OnGatewayDisconnect {
  private readonly logger = Logger(this.constructor.name);

  /** Open windows by the id the client gave them, the oldest first. */
  private readonly windows = new Map<string, LoginWindow>();

  constructor(private readonly platform: PlatformService) {}

  @SubscribeMessage(LOGIN_WINDOW_COMMAND)
  onCommand(@ConnectedSocket() client: Socket, @MessageBody() body: unknown) {
    const { success, data: command } = LoginWindowCommandSchema.safeParse(body);
    if (!success) {
      this.logger.warn('Ignored an invalid login window command');
      return;
    }

    if (command.type === 'open') {
      this.open(client, command);
    } else if (command.type === 'close') {
      this.close(command.id);
    } else {
      const window = this.windows.get(command.id);
      window?.closeTimer?.refresh();
      window?.view?.send(command);
    }
  }

  handleDisconnect(client: Socket) {
    this.windows.forEach((window, id) => {
      if (window.client.id === client.id) this.closeIn(id, RECONNECT_TIMEOUT);
    });
  }

  private open(client: Socket, command: OpenCommand) {
    const { id, accountId, url, width, height, scale } = command;
    const size = { width, height, scale };
    const current = this.windows.get(id);
    if (current?.accountId === accountId) {
      // The client is back and goes on with the page as it left it.
      current.client = client;
      this.closeIn(id, IDLE_TIMEOUT);
      client.emit(LOGIN_WINDOW_STATE, id, current.state);
      current.view?.send({ id, type: 'resize', ...size });
      return;
    }

    this.close(id);
    if (this.windows.size >= MAX_WINDOWS) {
      const [oldest] = this.windows.keys();
      this.end(oldest);
    }

    this.logger.withMetadata({ accountId }).info('Opening login window');
    const window: LoginWindow = { client, accountId };
    window.view = this.platform.browser.openView(accountId, url, size, {
      onFrame: async (frame) => {
        try {
          await window.client
            .timeout(FRAME_TIMEOUT)
            .emitWithAck(LOGIN_WINDOW_FRAME, id, frame);
        } catch {
          // Slow or gone. The window of a client that stays away gets closed.
        }
      },
      onState: (state) => {
        window.state = state;
        window.client.emit(LOGIN_WINDOW_STATE, id, state);
      },
      onCursor: (cursor) => window.client.emit(LOGIN_WINDOW_CURSOR, id, cursor),
      onClosed: () => this.end(id),
    });
    this.windows.set(id, window);
    this.closeIn(id, IDLE_TIMEOUT);
  }

  private closeIn(id: string, timeout: number) {
    const window = this.windows.get(id);
    if (!window) return;

    clearTimeout(window.closeTimer);
    window.closeTimer = setTimeout(() => this.end(id), timeout);
  }

  /** Closes a window without having been asked to by its client. */
  private end(id: string) {
    const client = this.windows.get(id)?.client;
    this.close(id);
    client?.emit(LOGIN_WINDOW_CLOSED, id);
  }

  private close(id: string) {
    const window = this.windows.get(id);
    if (!window) return;

    this.windows.delete(id);
    clearTimeout(window.closeTimer);
    window.view?.close();
    // A login should survive a restart right after it.
    this.platform.session.flushCookies(window.accountId).catch((error) => {
      this.logger.withError(error).warn('Could not store the cookies');
    });
  }
}
