import { Window } from 'happy-dom';
import * as React from 'react';
import { act, createElement } from 'react';
import type { Root } from 'react-dom/client';

let createRoot: typeof import('react-dom/client').createRoot;
let MantineProvider: typeof import('@mantine/core').MantineProvider;
let FilePreview: typeof import('./file-preview').FilePreview;

jest.mock('@lingui/react/macro', () => ({
  Trans: ({ children }: React.PropsWithChildren) => children,
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: string[]) =>
      strings.reduce(
        (result, part, index) => result + part + (values[index] ?? ''),
        '',
      ),
  }),
}));

describe('FilePreview title editing', () => {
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
    ({ FilePreview } = await import('./file-preview'));
  });

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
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

  function changeValue(input: HTMLInputElement, value: string) {
    Object.getOwnPropertyDescriptor(
      browser.HTMLInputElement.prototype,
      'value',
    )?.set?.call(input, value);
    const event = document.createEvent('Event');
    event.initEvent('input', true, false);
    input.dispatchEvent(event);
  }

  function pressKey(input: HTMLInputElement, key: string) {
    input.dispatchEvent(
      new browser.KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
      }) as unknown as KeyboardEvent,
    );
  }

  it('edits immediately and commits the new title on blur or Enter', () => {
    const file = new File(['text'], 'sample.txt', { type: 'text/plain' });
    const onTitleChange = jest.fn();
    act(() =>
      root.render(
        createElement(
          MantineProvider,
          { env: 'test' },
          createElement(FilePreview, {
            item: { file, title: 'sample' },
            onDelete: jest.fn(),
            onTitleChange,
          }),
        ),
      ),
    );
    const input = container.querySelector('input') as HTMLInputElement;
    expect(input.getAttribute('aria-label')).toBe('Title for sample.txt');
    expect(input.value).toBe('sample');

    act(() => {
      input.focus();
      changeValue(input, 'Custom title');
    });
    expect(onTitleChange).not.toHaveBeenCalled();
    act(() => input.blur());
    expect(onTitleChange).toHaveBeenLastCalledWith(file, 'Custom title');

    act(() => {
      input.focus();
      changeValue(input, 'Another title');
    });
    act(() => pressKey(input, 'Enter'));
    expect(onTitleChange).toHaveBeenLastCalledWith(file, 'Another title');
  });

  it('uses the blurred title when Create is clicked', () => {
    const file = new File(['text'], 'sample.txt', { type: 'text/plain' });
    const onCreate = jest.fn();
    function PreviewWithCreate() {
      const [title, setTitle] = React.useState('sample');
      return createElement(
        React.Fragment,
        null,
        createElement(FilePreview, {
          item: { file, title },
          onDelete: jest.fn(),
          onTitleChange: (_file, nextTitle) => setTitle(nextTitle),
        }),
        createElement('button', { onClick: () => onCreate(title) }, 'Create'),
      );
    }

    act(() =>
      root.render(
        createElement(
          MantineProvider,
          { env: 'test' },
          createElement(PreviewWithCreate),
        ),
      ),
    );
    const input = container.querySelector('input') as HTMLInputElement;
    const button = Array.from(container.querySelectorAll('button')).find(
      (element) => element.textContent === 'Create',
    ) as HTMLButtonElement;
    act(() => {
      input.focus();
      changeValue(input, 'Custom title');
    });
    act(() => button.focus());
    act(() => button.click());
    expect(onCreate).toHaveBeenCalledWith('Custom title');
  });

  it('restores the saved title on Escape without closing the modal', () => {
    const file = new File(['text'], 'sample.txt', { type: 'text/plain' });
    const onTitleChange = jest.fn();
    const outerKeyDown = jest.fn();
    document.addEventListener('keydown', outerKeyDown);
    try {
      act(() =>
        root.render(
          createElement(
            MantineProvider,
            { env: 'test' },
            createElement(FilePreview, {
              item: { file, title: 'sample' },
              onDelete: jest.fn(),
              onTitleChange,
            }),
          ),
        ),
      );
      const input = container.querySelector('input') as HTMLInputElement;
      act(() => {
        input.focus();
        changeValue(input, 'Discard me');
      });
      act(() => pressKey(input, 'Escape'));
      expect(input.value).toBe('sample');
      expect(outerKeyDown).not.toHaveBeenCalled();
      act(() => pressKey(input, 'Escape'));
      expect(outerKeyDown).toHaveBeenCalledTimes(1);
      act(() => input.blur());
      expect(onTitleChange).toHaveBeenCalledWith(file, 'sample');
    } finally {
      document.removeEventListener('keydown', outerKeyDown);
    }
  });
});
