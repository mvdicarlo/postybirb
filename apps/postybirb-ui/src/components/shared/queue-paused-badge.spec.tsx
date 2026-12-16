import { Window } from 'happy-dom';
import * as React from 'react';
import { act, createElement } from 'react';
import type { Root } from 'react-dom/client';

let createRoot: typeof import('react-dom/client').createRoot;
let MantineProvider: typeof import('@mantine/core').MantineProvider;
let QueuePausedBadge: typeof import('./queue-paused-badge').QueuePausedBadge;
const mockUnpause = jest.fn();
const mockCancelQueries = jest.fn();
const mockSetQueryData = jest.fn();
const mockCardClick = jest.fn();

jest.mock('@lingui/react/macro', () => ({
  Trans: ({ children }: React.PropsWithChildren) => children,
}));
jest.mock('../../api/posting.api', () => ({
  __esModule: true,
  default: { unpause: () => mockUnpause() },
}));
jest.mock('react-query', () => ({
  useQueryClient: () => ({
    cancelQueries: mockCancelQueries,
    setQueryData: mockSetQueryData,
  }),
}));

describe('QueuePausedBadge', () => {
  let browser: Window;
  let container: HTMLDivElement;
  let root: Root;
  const originalGlobals = new Map<string, PropertyDescriptor | undefined>();

  beforeAll(async () => {
    browser = new Window({ url: 'http://localhost' });
    const globals: Record<string, unknown> = {
      window: browser,
      document: browser.document,
      navigator: browser.navigator,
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
    ({ QueuePausedBadge } = await import('./queue-paused-badge'));
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockUnpause.mockResolvedValue({ body: { paused: false } });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() =>
      root.render(
        createElement(
          MantineProvider,
          { env: 'test' },
          createElement(
            'div',
            { onClick: mockCardClick },
            createElement(QueuePausedBadge),
          ),
        ),
      ),
    );
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  afterAll(async () => {
    await browser.happyDOM.close();
    originalGlobals.forEach((descriptor, key) => {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    });
  });

  function badgeButton() {
    return container.querySelector('button') as HTMLButtonElement;
  }

  function resumeButton() {
    return Array.from(document.querySelectorAll('button')).find(
      (button) => button.textContent === 'Resume Posting',
    ) as HTMLButtonElement;
  }

  it('reveals the resume action on hover without resuming automatically', async () => {
    await act(async () => {
      badgeButton().dispatchEvent(
        new browser.MouseEvent('mouseover', {
          bubbles: true,
        }) as unknown as MouseEvent,
      );
      await new Promise((resolve) => setTimeout(resolve, 300));
    });

    expect(resumeButton()).toBeDefined();
    expect(document.body.textContent).toContain('all queued submissions');
    expect(mockUnpause).not.toHaveBeenCalled();
  });

  it('opens by activation without triggering the submission card', () => {
    act(() => badgeButton().click());

    expect(badgeButton().getAttribute('aria-expanded')).toBe('true');
    expect(resumeButton()).toBeDefined();
    expect(mockCardClick).not.toHaveBeenCalled();
    expect(mockUnpause).not.toHaveBeenCalled();
  });

  it('resumes the queue and synchronizes the dashboard status cache', async () => {
    act(() => badgeButton().click());
    await act(async () => resumeButton().click());

    expect(mockCancelQueries).toHaveBeenCalledWith('posting-status');
    expect(mockUnpause).toHaveBeenCalledTimes(1);
    expect(mockSetQueryData).toHaveBeenCalledWith('posting-status', {
      paused: false,
      startupPauseRemainingMs: null,
    });
    expect(badgeButton().getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps failures visible and permits retrying without reporting success', async () => {
    mockUnpause.mockRejectedValueOnce(new Error('Offline'));
    act(() => badgeButton().click());
    await act(async () => resumeButton().click());

    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'Unable to update posting status.',
    );
    expect(mockSetQueryData).not.toHaveBeenCalled();
    expect(badgeButton().getAttribute('aria-expanded')).toBe('true');

    await act(async () => resumeButton().click());
    expect(mockUnpause).toHaveBeenCalledTimes(2);
    expect(mockSetQueryData).toHaveBeenCalledWith('posting-status', {
      paused: false,
      startupPauseRemainingMs: null,
    });
  });
});
