import { EventEmitter } from 'events';
import { ElectronBrowserView } from './electron-browser-view';

const PAGE = 'https://example.com/login';
const mockWindows: FakeWindow[] = [];
const session = new EventEmitter();

/** As much of a BrowserWindow as the view needs. */
class FakeWindow extends EventEmitter {
  processId = 0;

  url = PAGE;

  isPageLoading = false;

  isDestroyed = () => false;

  loadURL = jest.fn().mockResolvedValue(undefined);

  destroy = jest.fn();

  webContents = Object.assign(new EventEmitter(), {
    debugger: Object.assign(new EventEmitter(), {
      attach: jest.fn(),
      sendCommand: jest.fn().mockResolvedValue({}),
    }),
    getOSProcessId: () => this.processId,
    getURL: () => this.url,
    isLoadingMainFrame: () => this.isPageLoading,
    session,
    setAudioMuted: jest.fn(),
    setWindowOpenHandler: jest.fn(),
    setZoomFactor: jest.fn(),
  });

  constructor() {
    super();
    mockWindows.push(this);
  }

  get commands(): string[] {
    return this.webContents.debugger.sendCommand.mock.calls.map(
      ([method]) => method,
    );
  }

  showPage() {
    this.processId = 1;
    this.webContents.emit('did-navigate');
  }

  paint(sessionId = 1) {
    this.webContents.debugger.emit('message', {}, 'Page.screencastFrame', {
      data: Buffer.from('jpeg').toString('base64'),
      sessionId,
    });
  }
}

jest.mock('electron', () => ({
  get BrowserWindow() {
    return FakeWindow;
  },
}));

describe('ElectronBrowserView', () => {
  const size = { width: 800, height: 600, scale: 2 };
  let listener: Record<string, jest.Mock>;
  let view: ElectronBrowserView;
  let window: FakeWindow;

  beforeEach(() => {
    mockWindows.length = 0;
    session.removeAllListeners();
    listener = {
      onFrame: jest.fn().mockResolvedValue(undefined),
      onState: jest.fn(),
      onCursor: jest.fn(),
      onClosed: jest.fn(),
    };
    view = new ElectronBrowserView('persist:a', PAGE, size, listener as never);
    [window] = mockWindows;
  });

  const openPopup = () => {
    const popup = new FakeWindow();
    window.webContents.emit('did-create-window', popup);
    popup.showPage();
    return popup;
  };

  it('sends nothing to a page without a process, which would crash the app', () => {
    view.send({ id: '1', type: 'resize', ...size });
    view.send({ id: '1', type: 'text', text: 'hello' });
    expect(window.commands).toEqual([]);

    window.showPage();
    expect(window.commands).toEqual([
      'Emulation.setDeviceMetricsOverride',
      'Page.startScreencast',
    ]);

    window.processId = 0;
    view.send({ id: '1', type: 'resize', ...size });
    expect(window.commands).toHaveLength(2);
  });

  it('streams a page that could not be loaded, so that it can be reloaded', () => {
    window.processId = 1;
    window.webContents.emit('did-fail-load');
    expect(window.commands).toContain('Page.startScreencast');
  });

  it('asks for the next frame only after the client got the last one', async () => {
    let confirm: () => void = () => {};
    listener.onFrame.mockReturnValue(
      new Promise<void>((resolve) => {
        confirm = resolve;
      }),
    );
    window.showPage();
    window.paint();
    expect(listener.onFrame).toHaveBeenCalledWith(Buffer.from('jpeg'));
    expect(window.commands).not.toContain('Page.screencastFrameAck');

    confirm();
    await new Promise(process.nextTick);
    expect(window.commands).toContain('Page.screencastFrameAck');
  });

  it('tells what the page does, but not what the frames in it do', () => {
    window.showPage();
    expect(listener.onState.mock.calls).toEqual([
      [{ url: PAGE, isLoading: false }],
    ]);

    // An ad
    window.webContents.emit('did-start-loading');
    window.webContents.emit('did-navigate-in-page');
    window.webContents.emit('did-stop-loading');
    expect(listener.onState).toHaveBeenCalledTimes(1);

    window.isPageLoading = true;
    window.webContents.emit('did-start-loading');
    window.url = 'https://example.com/home';
    window.webContents.emit('did-navigate');
    window.isPageLoading = false;
    window.webContents.emit('did-stop-loading');
    expect(listener.onState.mock.calls.slice(1)).toEqual([
      [{ url: PAGE, isLoading: true }],
      [{ url: 'https://example.com/home', isLoading: true }],
      [{ url: 'https://example.com/home', isLoading: false }],
    ]);

    window.url = 'https://example.com/home#account';
    window.webContents.emit('did-navigate-in-page');
    expect(listener.onState).toHaveBeenLastCalledWith({
      url: 'https://example.com/home#account',
      isLoading: false,
    });
  });

  it('shows a popup until it closes, then the page again', () => {
    window.showPage();
    const popup = openPopup();
    window.paint();
    expect(listener.onFrame).not.toHaveBeenCalled();

    view.send({ id: '1', type: 'text', text: 'a' });
    expect(popup.commands).toContain('Input.dispatchKeyEvent');
    expect(window.commands).not.toContain('Input.dispatchKeyEvent');

    popup.emit('closed');
    expect(window.commands.at(-1)).toBe('Page.startScreencast');
    window.paint();
    expect(listener.onFrame).toHaveBeenCalledTimes(1);
    expect(listener.onClosed).not.toHaveBeenCalled();

    window.emit('closed');
    expect(listener.onClosed).toHaveBeenCalledTimes(1);
  });

  it('does not let a page open any number of popups', () => {
    window.showPage();
    const [[handler]] = window.webContents.setWindowOpenHandler.mock.calls;
    [1, 2, 3].forEach(openPopup);
    expect(handler().action).toBe('allow');
    openPopup();
    expect(handler().action).toBe('deny');
  });

  it('refuses downloads of its own pages only', () => {
    const popup = openPopup();
    const download = (source: unknown) => {
      const event = { preventDefault: jest.fn() };
      session.emit('will-download', event, {}, source);
      return event.preventDefault.mock.calls.length > 0;
    };
    expect(download(window.webContents)).toBe(true);
    expect(download(popup.webContents)).toBe(true);
    expect(download(new FakeWindow().webContents)).toBe(false);

    popup.emit('closed');
    window.emit('closed');
    expect(session.listenerCount('will-download')).toBe(0);
  });

  it('closes every window and leaves no zoom behind', () => {
    window.showPage();
    expect(window.webContents.setZoomFactor).toHaveBeenLastCalledWith(2);
    const popup = openPopup();

    view.close();

    [window, popup].forEach((w) => {
      expect(w.webContents.setZoomFactor).toHaveBeenLastCalledWith(1);
      expect(w.destroy).toHaveBeenCalled();
    });
    expect(listener.onClosed).not.toHaveBeenCalled();
  });
});
