import { DirectoryWatcherImportAction } from '@postybirb/types';
import { Window } from 'happy-dom';
import * as React from 'react';
import { act, createElement, type ReactNode } from 'react';
import type { Root } from 'react-dom/client';
import { DirectoryWatcherRecord } from '../../../stores/records/directory-watcher-record';

const mockPost = jest.fn();
const mockPatch = jest.fn();
let mockWatcher: DirectoryWatcherRecord;

jest.mock('../../../transports/http-client', () => ({
  HttpClient: class {
    post = mockPost;
    patch = mockPatch;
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
  t: (strings: TemplateStringsArray) => strings.join(''),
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
  let FileWatcherDrawer: typeof import('./file-watcher-drawer').FileWatcherDrawer;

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
  });

  function renderDrawer() {
    act(() =>
      root.render(
        createElement(
          MantineProvider,
          { env: 'test' },
          createElement(FileWatcherDrawer),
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
      expect(container.textContent).not.toContain('Allowed subfolders');
      act(() => switchInput('Read subfolders').click());
      act(() => switchInput('Import duplicate files').click());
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
        (button) => button.textContent === 'Confirm',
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
      expect(switchInput('Import duplicate files').checked).toBe(true);
      expect(container.textContent).toContain('webp');
      expect(container.textContent).toContain('finished/drafts');
    },
  );

  it('requires confirmation before skipping pending legacy history', async () => {
    mockWatcher = new DirectoryWatcherRecord({
      ...dto,
      hasPendingLegacyBackfill: true,
    });
    mockPost.mockResolvedValue({ body: dto });
    renderDrawer();

    const skip = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'Skip legacy backfill',
    );
    expect(skip).toBeDefined();
    act(() => skip?.click());
    expect(mockPost).not.toHaveBeenCalled();
    const confirm = container.querySelector<HTMLButtonElement>(
      '[role="dialog"] button',
    );
    expect(confirm?.textContent).toBe('Skip legacy backfill');
    await act(async () => confirm?.click());
    expect(mockPost).toHaveBeenCalledWith('watcher/skip-legacy-backfill', {});
  });
});
