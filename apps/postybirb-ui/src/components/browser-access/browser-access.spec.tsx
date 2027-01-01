import { Window } from 'happy-dom';
import * as React from 'react';
import { act, createElement } from 'react';
import type { Root } from 'react-dom/client';

let createRoot: typeof import('react-dom/client').createRoot;
let MantineProvider: typeof import('@mantine/core').MantineProvider;
let BrowserAccess: typeof import('./browser-access').BrowserAccess;
let HttpError: typeof import('../../transports/http-client').HttpError;

const mockGetInfo = jest.fn();
const mockReload = jest.fn();

jest.mock('@lingui/react/macro', () => ({
  Trans: ({ children }: React.PropsWithChildren) => children,
}));
jest.mock('../../api/remote.api', () => ({
  __esModule: true,
  default: { getInfo: () => mockGetInfo() },
}));

describe('BrowserAccess', () => {
  let browser: Window;
  let container: HTMLDivElement;
  let root: Root;
  const originalGlobals = new Map<string, PropertyDescriptor | undefined>();

  beforeAll(async () => {
    browser = new Window({ url: 'https://birb.example.com' });
    Object.defineProperty(browser.location, 'reload', { value: mockReload });
    const globals: Record<string, unknown> = {
      window: browser,
      document: browser.document,
      navigator: browser.navigator,
      localStorage: browser.localStorage,
      HTMLElement: browser.HTMLElement,
      Element: browser.Element,
      Node: browser.Node,
      getComputedStyle: browser.getComputedStyle.bind(browser),
      requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
      cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
      IS_REACT_ACT_ENVIRONMENT: true,
      React,
    };
    Object.entries(globals).forEach(([key, value]) => {
      originalGlobals.set(
        key,
        Object.getOwnPropertyDescriptor(globalThis, key),
      );
      Object.defineProperty(globalThis, key, {
        configurable: true,
        writable: true,
        value,
      });
    });
    ({ createRoot } = await import('react-dom/client'));
    ({ MantineProvider } = await import('@mantine/core'));
    ({ HttpError } = await import('../../transports/http-client'));
    ({ BrowserAccess } = await import('./browser-access'));
  });

  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    delete window.electron;
  });

  afterAll(async () => {
    await browser.happyDOM.close();
    originalGlobals.forEach((descriptor, key) => {
      if (descriptor) {
        Object.defineProperty(globalThis, key, descriptor);
      } else {
        Reflect.deleteProperty(globalThis, key);
      }
    });
  });

  const wrongPassword = () =>
    new HttpError({
      status: 401,
      statusText: '',
      body: {},
      error: {},
    } as never);

  const render = () =>
    act(async () => {
      root.render(
        createElement(
          MantineProvider,
          null,
          createElement(BrowserAccess, null, 'the app'),
        ),
      );
    });

  const connect = (password: string) =>
    act(async () => {
      const input = container.querySelector<HTMLInputElement>(
        'input[name=password]',
      );
      Object.getOwnPropertyDescriptor(
        browser.HTMLInputElement.prototype,
        'value',
      )?.set?.call(input, password);
      input?.dispatchEvent(
        new browser.Event('input', { bubbles: true }) as unknown as Event,
      );
      container.querySelector('form')?.dispatchEvent(
        new browser.Event('submit', {
          bubbles: true,
          cancelable: true,
        }) as unknown as Event,
      );
    });

  it('does not ask in the desktop app', async () => {
    window.electron = {} as typeof window.electron;
    await render();

    expect(container.textContent).toContain('the app');
    expect(mockGetInfo).not.toHaveBeenCalled();
  });

  it('does not ask when the server lets the browser in', async () => {
    mockGetInfo.mockResolvedValue({ body: { version: '1.2.3' } });
    await render();

    expect(container.textContent).toContain('the app');
  });

  it('asks for the password and keeps the right one', async () => {
    mockGetInfo.mockRejectedValue(wrongPassword());
    await render();
    expect(container.textContent).not.toContain('the app');

    await connect('wrong');
    expect(container.textContent).toContain('not the password');
    expect(localStorage.getItem('remote_password')).toBeNull();
    expect(mockReload).not.toHaveBeenCalled();

    mockGetInfo.mockResolvedValue({ body: { version: '1.2.3' } });
    await connect('right');
    expect(localStorage.getItem('remote_password')).toBe('right');
    expect(mockReload).toHaveBeenCalled();
  });

  it('does not ask for a password when the server is down', async () => {
    mockGetInfo.mockRejectedValue(new Error('no answer'));
    await render();

    expect(container.querySelector('input')).toBeNull();
    expect(container.textContent).toContain('Server unreachable');
  });
});
