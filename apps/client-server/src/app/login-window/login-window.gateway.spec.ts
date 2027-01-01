import {
  PlatformBrowserViewListener,
  PlatformService,
} from '@postybirb/platform';
import {
  LOGIN_WINDOW_CLOSED,
  LOGIN_WINDOW_CURSOR,
  LOGIN_WINDOW_FRAME,
  LOGIN_WINDOW_STATE,
} from '@postybirb/socket-events';
import { Socket } from 'socket.io';
import { createNoopPlatformContext } from '../platform/testing/noop-platform-context';
import { LoginWindowGateway } from './login-window.gateway';

const MINUTE = 60_000;
const size = { width: 800, height: 600, scale: 1 };
const url = 'https://example.com/login';

describe('LoginWindowGateway', () => {
  let platform: PlatformService;
  let gateway: LoginWindowGateway;
  let flushCookies: jest.SpyInstance;
  let views: Array<{
    accountId: string;
    listener: PlatformBrowserViewListener;
    send: jest.Mock;
    close: jest.Mock;
  }>;

  const createClient = (id: string) => {
    const emitWithAck = jest.fn().mockResolvedValue(undefined);
    const client = {
      id,
      emit: jest.fn(),
      emitWithAck,
      timeout: () => ({ emitWithAck }),
    };
    return client as unknown as Socket & typeof client;
  };

  const open = (client: Socket, id: string, accountId = 'account') =>
    gateway.onCommand(client, { type: 'open', id, accountId, url, ...size });

  const getClosed = () => views.map(({ close }) => close.mock.calls.length);

  beforeEach(() => {
    jest.useFakeTimers();
    views = [];
    platform = createNoopPlatformContext();
    flushCookies = jest.spyOn(platform.session, 'flushCookies');
    jest
      .spyOn(platform.browser, 'openView')
      .mockImplementation((accountId, _url, _size, listener) => {
        const view = { accountId, listener, send: jest.fn(), close: jest.fn() };
        views.push(view);
        return view;
      });
    gateway = new LoginWindowGateway(platform);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('opens the page in the session of the account', () => {
    open(createClient('a'), '1');

    expect(platform.browser.openView).toHaveBeenCalledWith(
      'account',
      url,
      size,
      expect.anything(),
    );
  });

  it('passes commands on to the window they are meant for', () => {
    const client = createClient('a');
    open(client, '1');
    open(client, '2');
    open(createClient('b'), '3');

    const command = { id: '2', type: 'text', text: 'hello' };
    gateway.onCommand(client, command);

    expect(views.map(({ send }) => send.mock.calls)).toEqual([
      [],
      [[command]],
      [],
    ]);
  });

  it('ignores what is no valid command', () => {
    const client = createClient('a');
    open(client, '1');

    gateway.onCommand(client, { id: '1', type: 'evaluate' });
    gateway.onCommand(client, undefined);
    gateway.onCommand(client, {
      type: 'open',
      id: '2',
      accountId: 'account',
      url: 'file:///etc/passwd',
      ...size,
    });

    expect(views).toHaveLength(1);
    expect(views[0].send).not.toHaveBeenCalled();
  });

  it('sends what the page shows only to its client', async () => {
    const client = createClient('a');
    const other = createClient('b');
    open(client, '1');
    open(other, '2');
    const { listener } = views[0];
    const frame = new Uint8Array([1]);
    const state = { url, isLoading: false };

    await listener.onFrame(frame);
    listener.onState(state);
    listener.onCursor('text');

    expect(client.emitWithAck).toHaveBeenCalledWith(
      LOGIN_WINDOW_FRAME,
      '1',
      frame,
    );
    expect(client.emit.mock.calls).toEqual([
      [LOGIN_WINDOW_STATE, '1', state],
      [LOGIN_WINDOW_CURSOR, '1', 'text'],
    ]);
    expect(other.emit).not.toHaveBeenCalled();
    expect(other.emitWithAck).not.toHaveBeenCalled();
  });

  it('goes on when a client does not confirm a frame', async () => {
    const client = createClient('a');
    client.emitWithAck.mockRejectedValue(new Error('timeout'));
    open(client, '1');

    await expect(
      views[0].listener.onFrame(new Uint8Array()),
    ).resolves.toBeUndefined();
  });

  it('closes a window and stores its cookies', () => {
    const client = createClient('a');
    open(client, '1');

    gateway.onCommand(client, { id: '1', type: 'close' });
    gateway.onCommand(client, { id: '1', type: 'reload' });

    expect(getClosed()).toEqual([1]);
    expect(views[0].send).not.toHaveBeenCalled();
    expect(flushCookies).toHaveBeenCalledWith('account');
  });

  it('replaces a window that is opened for another account', () => {
    const client = createClient('a');
    open(client, '1');
    open(client, '1', 'another account');

    expect(views[1].accountId).toBe('another account');
    expect(getClosed()).toEqual([1, 0]);
  });

  it('gives the page back to a client that lost its connection', async () => {
    const client = createClient('a');
    open(client, '1');
    gateway.handleDisconnect(client);
    const state = { url, isLoading: false };
    views[0].listener.onState(state);

    const sameClient = createClient('b');
    open(sameClient, '1');

    expect(getClosed()).toEqual([0]);
    expect(sameClient.emit.mock.calls).toEqual([
      [LOGIN_WINDOW_STATE, '1', state],
    ]);
    expect(views[0].send).toHaveBeenCalledWith({
      id: '1',
      type: 'resize',
      ...size,
    });

    await views[0].listener.onFrame(new Uint8Array());
    views[0].listener.onCursor('text');
    expect(sameClient.emitWithAck).toHaveBeenCalledTimes(1);
    expect(sameClient.emit).toHaveBeenLastCalledWith(
      LOGIN_WINDOW_CURSOR,
      '1',
      'text',
    );
    expect(client.emitWithAck).not.toHaveBeenCalled();

    jest.advanceTimersByTime(20 * MINUTE);
    expect(getClosed()).toEqual([0]);
  });

  it('closes the windows of a client that does not come back, and no others', () => {
    const client = createClient('a');
    open(client, '1');
    open(client, '2');
    open(createClient('b'), '3');

    gateway.handleDisconnect(client);
    jest.advanceTimersByTime(4 * MINUTE);
    expect(getClosed()).toEqual([0, 0, 0]);

    jest.advanceTimersByTime(2 * MINUTE);
    expect(getClosed()).toEqual([1, 1, 0]);
  });

  it('keeps the page when the lost connection ends after the new one began', () => {
    const client = createClient('a');
    open(client, '1');
    open(createClient('b'), '1');

    gateway.handleDisconnect(client);
    jest.advanceTimersByTime(20 * MINUTE);

    expect(getClosed()).toEqual([0]);
  });

  it('closes a window that nobody uses', () => {
    const client = createClient('a');
    open(client, '1');
    jest.advanceTimersByTime(20 * MINUTE);
    gateway.onCommand(client, { id: '1', type: 'reload' });
    jest.advanceTimersByTime(20 * MINUTE);
    expect(getClosed()).toEqual([0]);

    jest.advanceTimersByTime(20 * MINUTE);
    expect(getClosed()).toEqual([1]);
    expect(client.emit).toHaveBeenCalledWith(LOGIN_WINDOW_CLOSED, '1');
  });

  it('stores the cookies when the page closes itself', () => {
    const client = createClient('a');
    open(client, '1');

    views[0].listener.onClosed();

    expect(client.emit).toHaveBeenCalledWith(LOGIN_WINDOW_CLOSED, '1');
    expect(flushCookies).toHaveBeenCalledWith('account');
  });

  it('closes the oldest window when there are too many', () => {
    const client = createClient('a');
    open(client, '1');
    ['2', '3', '4', '5'].forEach((id) => open(createClient('b'), id));

    expect(getClosed()).toEqual([1, 0, 0, 0, 0]);
    expect(client.emit).toHaveBeenCalledWith(LOGIN_WINDOW_CLOSED, '1');
  });
});
