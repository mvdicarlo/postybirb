import { MantineProvider } from '@mantine/core';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SubmissionRecord } from '../../../../stores/records';
import { SubmissionBadges } from './submission-badges';

let mockQueuePaused = false;
jest.mock('@lingui/react/macro', () => ({
  Trans: ({ children }: React.PropsWithChildren) => children,
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join('') }),
}));
jest.mock('../../../../stores', () => ({
  useQueuePaused: () => mockQueuePaused,
  useAccountsMap: () => new Map(),
  useSubmissionsMap: () => new Map(),
}));
jest.mock('../../../../hooks', () => ({
  useLocale: () => ({
    formatDateTime: jest.fn(),
    formatRelativeTime: jest.fn(),
  }),
}));
jest.mock('../../../../i18n/validation-translation', () => ({
  ValidationTranslation: () => null,
}));
jest.mock('../../../shared/queue-paused-badge', () => ({
  QueuePausedBadge: () => React.createElement('span', null, 'Queue paused'),
}));
jest.mock('../submission-history/history-utils', () => ({
  getUnitErrorMessages: () => [],
}));
jest.mock('./utils', () => ({ getNextPostAt: () => undefined }));

describe('submission paused queue status', () => {
  const originalReact = Object.getOwnPropertyDescriptor(globalThis, 'React');

  beforeAll(() => {
    Object.defineProperty(globalThis, 'React', {
      configurable: true,
      value: React,
    });
  });
  afterAll(() => {
    if (originalReact)
      Object.defineProperty(globalThis, 'React', originalReact);
    else Reflect.deleteProperty(globalThis, 'React');
  });

  function renderStatus(overrides: Partial<SubmissionRecord> = {}) {
    const submission = {
      dependsOn: [],
      unitsOfWorkByAccount: new Map(),
      unitStats: { total: 0 },
      options: [{ isDefault: false }],
      validations: [],
      hasWebsiteOptions: true,
      ...overrides,
    } as SubmissionRecord;
    return renderToStaticMarkup(
      <MantineProvider>
        <SubmissionBadges submission={submission} />
      </MantineProvider>,
    );
  }

  it.each([{ isQueued: true }, { isPosting: true }, { isScheduled: true }])(
    'shows paused status for affected submissions: %j',
    (state) => {
      mockQueuePaused = true;
      expect(renderStatus(state)).toContain('Queue paused');
    },
  );

  it.each([
    {},
    { isArchived: true, isQueued: true },
    { isPostCancelled: true, isQueued: true },
  ])('does not label unaffected submissions as paused: %j', (state) => {
    mockQueuePaused = true;
    expect(renderStatus(state)).not.toContain('Queue paused');
  });

  it('removes the paused badge after resuming and preserves queued status', () => {
    mockQueuePaused = true;
    expect(renderStatus({ isQueued: true })).toContain('Queue paused');
    mockQueuePaused = false;
    const markup = renderStatus({ isQueued: true });
    expect(markup).not.toContain('Queue paused');
    expect(markup).toContain('Queued');
  });
});
