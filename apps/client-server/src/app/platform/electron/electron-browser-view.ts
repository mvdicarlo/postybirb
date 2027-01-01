import {
  PlatformBrowserView,
  PlatformBrowserViewListener,
} from '@postybirb/platform';
import {
  LoginWindowCursor,
  LoginWindowKey,
  LoginWindowSize,
  LoginWindowState,
} from '@postybirb/types';
import {
  BrowserWindow,
  BrowserWindowConstructorOptions,
  DownloadItem,
  Event,
  WebContents,
} from 'electron';

const JPEG_QUALITY = 75;

/** Electron has no popup blocker. */
const MAX_WINDOWS = 5;

const MOUSE_EVENTS = {
  move: 'mouseMoved',
  down: 'mousePressed',
  up: 'mouseReleased',
} as const;

const MODIFIERS = { alt: 1, control: 2, shift: 8 } as const;

const KEY_CODES: Record<LoginWindowKey, number> = {
  Backspace: 8,
  Tab: 9,
  Enter: 13,
  Escape: 27,
  PageUp: 33,
  PageDown: 34,
  End: 35,
  Home: 36,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  Delete: 46,
  a: 65,
  z: 90,
};

/** Electron's names for cursors, the arrow being its "pointer". */
const CURSORS: Record<string, LoginWindowCursor> = {
  hand: 'pointer',
  text: 'text',
};

/**
 * A window that is never shown on this machine, but streamed to a remote client.
 *
 * It is used through the DevTools protocol. Unlike Electron's own offscreen mode
 * and `sendInputEvent`, that also works for popups and for frames of another
 * website, which is where captchas are.
 */
export class ElectronBrowserView implements PlatformBrowserView {
  /** The page and the popups it opened. The client sees and uses the last one. */
  private windows: BrowserWindow[] = [];

  private isMouseDown = false;

  /** What the client knows about the page. */
  private state?: LoginWindowState;

  constructor(
    private readonly partition: string,
    url: string,
    private size: LoginWindowSize,
    private readonly listener: PlatformBrowserViewListener,
  ) {
    const window = new BrowserWindow(this.getWindowOptions());
    this.add(window);
    window.loadURL(url).catch(() => {
      // The page itself shows what went wrong, and it can be reloaded.
    });
  }

  send(command: Parameters<PlatformBrowserView['send']>[0]): void {
    const window = this.windows.at(-1);
    if (!window) return;

    switch (command.type) {
      case 'resize':
        this.size = command;
        this.show(window);
        break;
      case 'mouse':
        if (command.action !== 'move') {
          this.isMouseDown = command.action === 'down';
        }
        this.control(window, 'Input.dispatchMouseEvent', {
          type: MOUSE_EVENTS[command.action],
          x: command.x,
          y: command.y,
          button: command.action === 'move' ? 'none' : 'left',
          buttons: this.isMouseDown ? 1 : 0,
          clickCount: command.clicks,
        });
        break;
      case 'wheel':
        this.control(window, 'Input.dispatchMouseEvent', {
          type: 'mouseWheel',
          x: command.x,
          y: command.y,
          deltaX: command.deltaX * this.size.scale,
          deltaY: command.deltaY * this.size.scale,
        });
        break;
      case 'key':
        this.press(window, {
          key: command.key,
          text: command.key === 'Enter' ? '\r' : undefined,
          windowsVirtualKeyCode: KEY_CODES[command.key],
          modifiers: command.modifiers.reduce(
            (sum, modifier) => sum + MODIFIERS[modifier],
            0,
          ),
        });
        break;
      case 'text':
        if ([...command.text].length === 1) {
          // As a key, because some pages wait for key events.
          this.press(window, { key: command.text, text: command.text });
        } else {
          this.control(window, 'Input.insertText', { text: command.text });
        }
        break;
      case 'back':
        window.webContents.navigationHistory.goBack();
        break;
      case 'forward':
        window.webContents.navigationHistory.goForward();
        break;
      case 'reload':
        window.webContents.reload();
        break;
      default:
        break;
    }
  }

  close(): void {
    const { windows } = this;
    this.windows = [];
    windows.forEach((window) => {
      // Electron would keep the zoom for the next window with the same website.
      window.webContents.setZoomFactor(1);
      window.destroy();
    });
  }

  /** The larger the scale, the larger the window and the zoom of the page in it. */
  private getWindowSize() {
    const { width, height, scale } = this.size;
    return {
      width: Math.round(width * scale),
      height: Math.round(height * scale),
    };
  }

  private getWindowOptions(): BrowserWindowConstructorOptions {
    return {
      show: false,
      useContentSize: true,
      ...this.getWindowSize(),
      webPreferences: {
        partition: this.partition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        // Keeps a hidden window painting.
        backgroundThrottling: false,
        // Nobody could see a native dialog here, and it would block the page.
        disableDialogs: true,
      },
    };
  }

  private add(window: BrowserWindow): void {
    const { webContents } = window;
    const previous = this.windows.at(-1);
    this.windows.push(window);

    webContents.setAudioMuted(true);
    webContents.debugger.attach();
    webContents.debugger.on('message', (_event, method, params) => {
      if (method === 'Page.screencastFrame') {
        this.sendFrame(window, params.data, params.sessionId);
      }
    });
    webContents.on('cursor-changed', (_event, type) => {
      if (window === this.windows.at(-1)) {
        this.listener.onCursor(CURSORS[type] ?? 'default');
      }
    });

    // The first page, or one after a crash, does not know its size yet. When it
    // could not be loaded, there is an empty page instead.
    const show = () => {
      if (window === this.windows.at(-1)) this.show(window);
    };
    webContents.on('did-navigate', show);
    webContents.on('did-fail-load', show);

    // Nobody could answer the dialog that asks where to save a file.
    const { session } = webContents;
    const refuseDownload = (
      event: Event,
      _item: DownloadItem,
      source: WebContents,
    ) => {
      if (source === webContents) event.preventDefault();
    };
    session.on('will-download', refuseDownload);
    window.on('closed', () => session.off('will-download', refuseDownload));

    const sendState = () => this.sendState();
    webContents.on('did-start-loading', sendState);
    webContents.on('did-stop-loading', sendState);
    webContents.on('did-navigate-in-page', sendState);

    // Some logins open a popup and wait for its answer.
    webContents.setWindowOpenHandler(() => {
      if (this.windows.length >= MAX_WINDOWS) return { action: 'deny' };
      return {
        action: 'allow',
        overrideBrowserWindowOptions: this.getWindowOptions(),
      };
    });
    webContents.on('did-create-window', (popup) => this.add(popup));

    window.on('closed', () => {
      if (!this.windows.includes(window)) return;
      this.windows = this.windows.filter((w) => w !== window);
      const last = this.windows.at(-1);
      if (last) {
        this.show(last);
      } else {
        this.listener.onClosed();
      }
    });

    if (previous) this.control(previous, 'Page.stopScreencast');
    this.show(window);
  }

  /** Streams a window in the size of the client, beginning with what it shows now. */
  private show(window: BrowserWindow): void {
    const { width, height } = this.getWindowSize();
    this.control(window, 'Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    window.webContents.setZoomFactor(this.size.scale);
    this.control(window, 'Page.startScreencast', {
      format: 'jpeg',
      quality: JPEG_QUALITY,
      maxWidth: width,
      maxHeight: height,
    });
    this.sendState();
  }

  /**
   * Tells what is new about the page itself. The frames in it do not count, ads
   * load all the time.
   */
  private sendState(): void {
    const webContents = this.windows.at(-1)?.webContents;
    if (!webContents) return;

    const url = webContents.getURL();
    const isLoading = webContents.isLoadingMainFrame();
    if (url === this.state?.url && isLoading === this.state.isLoading) return;

    this.state = { url, isLoading };
    this.listener.onState(this.state);
  }

  private async sendFrame(
    window: BrowserWindow,
    data: string,
    sessionId: number,
  ): Promise<void> {
    if (window === this.windows.at(-1)) {
      await this.listener.onFrame(Buffer.from(data, 'base64'));
    }
    // The next frame only comes after this.
    this.control(window, 'Page.screencastFrameAck', { sessionId });
  }

  private press(window: BrowserWindow, key: Record<string, unknown>): void {
    this.control(window, 'Input.dispatchKeyEvent', {
      ...key,
      type: key.text ? 'keyDown' : 'rawKeyDown',
    });
    this.control(window, 'Input.dispatchKeyEvent', {
      ...key,
      text: undefined,
      type: 'keyUp',
    });
  }

  private control(window: BrowserWindow, method: string, params = {}): void {
    // Setting the size of a page without a process crashes the whole app. That is
    // the case before the first page is there and after the page itself crashed.
    if (window.isDestroyed() || !window.webContents.getOSProcessId()) return;
    window.webContents.debugger.sendCommand(method, params).catch(() => {
      // The page was closed or left in the meantime.
    });
  }
}
