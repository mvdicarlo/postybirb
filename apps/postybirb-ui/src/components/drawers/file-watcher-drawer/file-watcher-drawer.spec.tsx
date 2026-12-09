import { DirectoryWatcherImportAction } from '@postybirb/types';
import { Window } from 'happy-dom';
import * as React from 'react';
import { act, createElement, type ReactNode } from 'react';
import type { Root } from 'react-dom/client';
import type { QueryClient } from 'react-query';
import { DirectoryWatcherRecord } from '../../../stores/records/directory-watcher-record';

const mockPost = jest.fn();
const mockPatch = jest.fn();
const mockGet = jest.fn();
const mockDelete = jest.fn();
let mockWatcher: DirectoryWatcherRecord;

jest.mock('../../../transports/http-client', () => ({
  HttpClient: class {
    post = mockPost;
    patch = mockPatch;
    get = mockGet;
    delete = mockDelete;
  },
}));
jest.mock('../../../stores', () => ({
  useDirectoryWatchers: () => [mockWatcher],
}));
jest.mock('../../../stores/ui/drawer-store', () => ({
  useActiveDrawer: () => 'fileWatchers',
  useDrawerActions: () => ({ closeDrawer: jest.fn() }),
}));
jest.mock('../../../stores/ui/tour-store', () => ({
  useTourActions: () => ({ startTour: jest.fn() }),
}));
jest.mock('../../../utils/notifications', () => ({
  showUpdatedNotification: jest.fn(),
  showUpdateErrorNotification: jest.fn(),
}));
jest.mock('@lingui/core/macro', () => ({
  t: (strings: TemplateStringsArray, ...values: string[]) =>
    strings.reduce(
      (message, text, index) => message + text + (values[index] ?? ''),
      '',
    ),
}));
jest.mock('@lingui/react/macro', () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('../section-drawer', () => ({
  SectionDrawer: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('../../error-boundary', () => ({
  ComponentErrorBoundary: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('../../shared/template-picker', () => ({
  TemplatePicker: () => null,
}));
jest.mock('../../empty-state', () => ({
  EmptyState: () => null,
}));
jest.mock('../../hold-to-confirm', () => ({
  HoldToConfirmButton: React.forwardRef<HTMLButtonElement>(() => null),
}));
jest.mock('../../confirm-action-modal', () => ({
  ConfirmActionModal: ({
    opened,
    onConfirm,
    confirmLabel,
    message,
  }: {
    opened: boolean;
    onConfirm: () => void;
    confirmLabel?: ReactNode;
    message: ReactNode;
  }) =>
    opened
      ? createElement(
          'div',
          { role: 'dialog' },
          message,
          createElement(
            'button',
            { onClick: onConfirm },
            confirmLabel ?? 'Confirm',
          ),
        )
      : null,
}));

describe('FileWatcherDrawer settings', () => {
  const dto = {
    id: 'watcher',
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
    path: '/art',
    importAction: DirectoryWatcherImportAction.NEW_SUBMISSION,
    allowList: ['webp'],
    importDuplicateFiles: false,
    includeSubfolders: false,
    folderAllowList: ['finished'],
    folderExcludeList: ['finished/drafts'],
    hasPendingLegacyBackfill: false,
  };
  const originalGlobals = new Map<string, PropertyDescriptor | undefined>();
  let browser: Window;
  let container: HTMLDivElement;
  let root: Root;
  let MantineProvider: typeof import('@mantine/core').MantineProvider;
  let reactQuery: typeof import('react-query');
  let FileWatcherDrawer: typeof import('./file-watcher-drawer').FileWatcherDrawer;
  let queryClient: QueryClient;

  beforeAll(async () => {
    browser = new Window({ url: 'http://localhost' });
    const globals = {
      window: browser,
      document: browser.document,
      Document: browser.Document,
      navigator: browser.navigator,
      HTMLElement: browser.HTMLElement,
      HTMLInputElement: browser.HTMLInputElement,
      Element: browser.Element,
      Node: browser.Node,
      ShadowRoot: browser.ShadowRoot,
      ResizeObserver: browser.ResizeObserver,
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
    const { createRoot } = await import('react-dom/client');
    ({ MantineProvider } = await import('@mantine/core'));
    reactQuery = await import('react-query');
    ({ FileWatcherDrawer } = await import('./file-watcher-drawer'));
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterAll(async () => {
    act(() => root?.unmount());
    await browser.happyDOM.close();
    originalGlobals.forEach((descriptor, key) => {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    });
  });

  beforeEach(() => {
    act(() => root.render(null));
    mockPost.mockReset();
    mockPatch.mockReset();
    mockGet.mockReset();
    mockDelete.mockReset();
    queryClient?.clear();
    queryClient = new reactQuery.QueryClient();
  });

  function renderDrawer() {
    act(() =>
      root.render(
        createElement(
          MantineProvider,
          { env: 'test' },
          createElement(
            reactQuery.QueryClientProvider,
            { client: queryClient },
            createElement(FileWatcherDrawer),
          ),
        ),
      ),
    );
  }

  function switchInput(label: string) {
    const entry = Array.from(container.querySelectorAll('label')).find((node) =>
      node.textContent?.startsWith(label),
    );
    const input = entry?.querySelector('[role="switch"]');
    if (!(input instanceof HTMLInputElement)) {
      throw new Error(`Missing switch '${label}'`);
    }
    return input;
  }

  function button(label: string, within: ParentNode = container) {
    const element = Array.from(within.querySelectorAll('button')).find(
      (entry) =>
        (entry.getAttribute('aria-label') ?? entry.textContent) === label,
    );
    if (!element) throw new Error(`Missing button '${label}'`);
    return element;
  }

  async function clickButton(label: string, within?: ParentNode) {
    await act(async () => button(label, within).click());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  it('opens import history, forgets a single row, and confirms before clearing the watcher', async () => {
    const first = { id: 'first', fileName: 'finished/first.webp' };
    const second = { id: 'second', fileName: 'second.webp' };
    mockWatcher = new DirectoryWatcherRecord(dto);
    mockGet
      .mockResolvedValueOnce({
        body: { files: [second], page: 1, totalPages: 2 },
      })
      .mockResolvedValueOnce({
        body: { files: [first], page: 2, totalPages: 2 },
      })
      .mockResolvedValueOnce({
        body: { files: [second], page: 1, totalPages: 1 },
      })
      .mockResolvedValueOnce({ body: { files: [], page: 1, totalPages: 1 } });
    mockDelete.mockResolvedValue({ body: { success: true } });
    renderDrawer();
    expect(mockGet).not.toHaveBeenCalled();

    await clickButton('Import history');
    expect(mockGet).toHaveBeenCalledWith('watcher/files', { page: 1 });
    await clickButton('2');
    expect(mockGet).toHaveBeenLastCalledWith('watcher/files', { page: 2 });
    await clickButton(`Forget ${first.fileName}`);
    expect(mockDelete).toHaveBeenCalledWith('watcher/files/first');
    expect(container.textContent).not.toContain(first.fileName);
    expect(container.textContent).toContain(second.fileName);

    await clickButton('Forget all');
    expect(mockDelete).toHaveBeenCalledTimes(1);
    const confirmation = Array.from(
      container.querySelectorAll('[role="dialog"]'),
    ).find((dialog) =>
      dialog.textContent?.startsWith('Forget all imported files?'),
    );
    expect(confirmation).toBeDefined();
    await clickButton('Cancel', confirmation);
    expect(mockDelete).toHaveBeenCalledTimes(1);

    await clickButton('Forget all');
    const confirmDialog = Array.from(
      container.querySelectorAll('[role="dialog"]'),
    ).find((dialog) =>
      dialog.textContent?.startsWith('Forget all imported files?'),
    );
    await clickButton('Forget all', confirmDialog);
    expect(mockDelete).toHaveBeenLastCalledWith('watcher/files');
    expect(container.textContent).toContain('No files in import history.');
    expect(container.textContent).not.toContain(second.fileName);
  });

  it('can retry loading history and disables forgetting while the old folder is being checked', async () => {
    mockWatcher = new DirectoryWatcherRecord({
      ...dto,
      hasPendingLegacyBackfill: true,
    });
    mockGet
      .mockRejectedValueOnce(new Error('Unable to load'))
      .mockResolvedValue({
        body: {
          files: [{ id: 'old', fileName: 'old.webp' }],
          page: 1,
          totalPages: 1,
        },
      });
    renderDrawer();

    await clickButton('Import history');
    expect(container.textContent).toContain("Couldn't load import history.");
    await clickButton('Try again');
    expect(container.textContent).toContain('old.webp');
    expect(button('Forget old.webp').disabled).toBe(true);
    expect(button('Forget all').disabled).toBe(true);
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it.each([
    { count: 10, unreadableFolders: [], confirmNeeded: false },
    { count: 11, unreadableFolders: [], confirmNeeded: true },
    { count: 1, unreadableFolders: ['finished/offline'], confirmNeeded: true },
  ])(
    'previews and saves recursive rules with $count files (confirmation: $confirmNeeded)',
    async ({ count, unreadableFolders, confirmNeeded }) => {
      mockWatcher = new DirectoryWatcherRecord(dto);
      mockPost.mockResolvedValue({
        body: {
          valid: true,
          count,
          files: ['finished/work.webp'],
          unreadableFolders,
        },
      });
      const savedDto = {
        ...dto,
        includeSubfolders: true,
        importDuplicateFiles: true,
      };
      mockPatch.mockResolvedValue({ body: savedDto });
      renderDrawer();

      expect(switchInput('Read subfolders').checked).toBe(false);
      expect(switchInput('Ignore duplicate files').checked).toBe(true);
      expect(container.textContent).not.toContain('Subfolders to look in');
      act(() => switchInput('Read subfolders').click());
      act(() => switchInput('Ignore duplicate files').click());
      expect(container.textContent).toContain('finished/drafts');

      const save = container.querySelector<HTMLButtonElement>(
        '[aria-label="Save changes"]',
      );
      expect(save).not.toBeNull();
      await act(async () => save?.click());
      expect(mockPost).toHaveBeenCalledWith('check-path', {
        path: '/art',
        includeSubfolders: true,
        allowList: ['webp'],
        folderAllowList: ['finished'],
        folderExcludeList: ['finished/drafts'],
      });
      const confirm = Array.from(container.querySelectorAll('button')).find(
        (button) => button.textContent === 'Save settings',
      );
      if (confirmNeeded) {
        expect(mockPatch).not.toHaveBeenCalled();
        expect(confirm).toBeDefined();
        if (unreadableFolders.length) {
          expect(
            container.querySelector('[role="dialog"]')?.textContent,
          ).toContain(unreadableFolders[0]);
        }
        await act(async () => confirm?.click());
      } else {
        expect(confirm).toBeUndefined();
      }
      expect(mockPatch).toHaveBeenCalledWith('watcher', {
        path: '/art',
        importAction: DirectoryWatcherImportAction.NEW_SUBMISSION,
        templateId: null,
        allowList: ['webp'],
        includeSubfolders: true,
        importDuplicateFiles: true,
        folderAllowList: ['finished'],
        folderExcludeList: ['finished/drafts'],
      });
      act(() => root.render(null));
      mockWatcher = new DirectoryWatcherRecord(savedDto);
      renderDrawer();
      expect(switchInput('Read subfolders').checked).toBe(true);
      expect(switchInput('Ignore duplicate files').checked).toBe(false);
      expect(container.textContent).toContain('webp');
      expect(container.textContent).toContain('finished/drafts');
    },
  );

  it('requires an extension before saving and accepts a leading dot', async () => {
    mockWatcher = new DirectoryWatcherRecord(dto);
    mockPost.mockResolvedValue({
      body: { valid: true, count: 0, files: [], unreadableFolders: [] },
    });
    mockPatch.mockResolvedValue({ body: { ...dto, allowList: ['png'] } });
    renderDrawer();

    const label = Array.from(container.querySelectorAll('label')).find((node) =>
      node.textContent?.startsWith('File extensions to import'),
    );
    const field = browser.document.getElementById(label?.htmlFor ?? '');
    if (!(field instanceof browser.HTMLInputElement)) {
      throw new Error('Missing file extensions input');
    }
    const save = container.querySelector<HTMLButtonElement>(
      '[aria-label="Save changes"]',
    );

    act(() => {
      field.dispatchEvent(
        new browser.KeyboardEvent('keydown', {
          key: 'Backspace',
          bubbles: true,
        }),
      );
    });
    expect(field.required).toBe(true);
    expect(container.textContent).toContain('Add at least one file extension.');
    expect(save?.disabled).toBe(true);
    act(() => save?.click());
    expect(mockPost).not.toHaveBeenCalled();
    expect(mockPatch).not.toHaveBeenCalled();

    const clipboardData = new browser.DataTransfer();
    clipboardData.setData('text/plain', '.PNG');
    act(() => {
      field.dispatchEvent(
        new browser.ClipboardEvent('paste', { bubbles: true, clipboardData }),
      );
    });
    expect(save?.disabled).toBe(false);
    await act(async () => save?.click());
    expect(mockPatch).toHaveBeenCalledWith(
      'watcher',
      expect.objectContaining({ allowList: ['png'] }),
    );
  });

  it('requires confirmation before skipping pending legacy history', async () => {
    mockWatcher = new DirectoryWatcherRecord({
      ...dto,
      hasPendingLegacyBackfill: true,
    });
    mockPost.mockResolvedValue({ body: dto });
    renderDrawer();

    const skip = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'Skip checking the old folder',
    );
    expect(skip).toBeDefined();
    act(() => skip?.click());
    expect(mockPost).not.toHaveBeenCalled();
    const confirm = container.querySelector<HTMLButtonElement>(
      '[role="dialog"] button',
    );
    expect(confirm?.textContent).toBe('Skip checking the old folder');
    await act(async () => confirm?.click());
    expect(mockPost).toHaveBeenCalledWith('watcher/skip-legacy-backfill', {});
  });
});
