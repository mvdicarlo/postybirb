import { SubmissionType } from '@postybirb/types';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  createFileSubmissionsViewState,
  createMessageSubmissionsViewState,
} from '../../../types/view-state';
import { SubmissionsContent } from './submissions-content';

const mockSetViewState = jest.fn();
const mockSetPreferMultiEdit = jest.fn();
const mockSwitch = jest.fn();
let mockPreferMultiEdit = false;
let mockRecords: {
  id: string;
  type: SubmissionType;
  isArchived?: boolean;
  isMultiSubmission?: boolean;
}[] = [];

jest.mock('@lingui/react/macro', () => ({
  Trans: ({ children }: React.PropsWithChildren) => children,
}));
jest.mock('@mantine/core', () => ({
  ...Object.fromEntries(
    [
      'ActionIcon',
      'Box',
      'Card',
      'Center',
      'Container',
      'Divider',
      'Group',
      'ScrollArea',
      'Stack',
      'Text',
      'Title',
    ].map((name) => [
      name,
      ({ children }: React.PropsWithChildren) =>
        React.createElement('div', null, children),
    ]),
  ),
  Switch: (props: unknown) => {
    mockSwitch(props);
    return null;
  },
}));
jest.mock('../../../stores/entity/submission-store', () => ({
  useSubmissionsByType: (type: SubmissionType) =>
    mockRecords.filter((record) => record.type === type),
  useSubmissionsMap: () =>
    new Map(mockRecords.map((record) => [record.id, record])),
}));
jest.mock('../../../stores/ui/navigation-store', () => ({
  useNavigationStore: (selector: (state: unknown) => unknown) =>
    selector({ setViewState: mockSetViewState }),
}));
jest.mock('../../../stores/ui/submissions-ui-store', () => ({
  useSubNavVisible: () => ({ visible: true }),
  useToggleSectionPanel: () => jest.fn(),
  useSubmissionsContentPreferences: () => ({
    preferMultiEdit: mockPreferMultiEdit,
    setPreferMultiEdit: mockSetPreferMultiEdit,
  }),
}));
jest.mock('./submission-edit-card', () => ({
  SubmissionEditCard: () => null,
}));

const originalReact = Object.getOwnPropertyDescriptor(globalThis, 'React');
beforeAll(() => {
  Object.defineProperty(globalThis, 'React', {
    configurable: true,
    value: React,
  });
});
afterAll(() => {
  if (originalReact) Object.defineProperty(globalThis, 'React', originalReact);
  else Reflect.deleteProperty(globalThis, 'React');
});

describe.each([SubmissionType.FILE, SubmissionType.MESSAGE])(
  'mass edit selection for %s submissions',
  (submissionType) => {
    const createViewState =
      submissionType === SubmissionType.FILE
        ? createFileSubmissionsViewState
        : createMessageSubmissionsViewState;

    beforeEach(() => {
      jest.clearAllMocks();
      mockPreferMultiEdit = false;
      mockRecords = [
        { id: 'active', type: submissionType },
        { id: 'other-active', type: submissionType },
        { id: 'archived', type: submissionType, isArchived: true },
        { id: 'multi', type: submissionType, isMultiSubmission: true },
      ];
    });

    function toggle(selectedIds: string[], enabled: boolean) {
      renderToStaticMarkup(
        <SubmissionsContent
          submissionType={submissionType}
          viewState={createViewState({ selectedIds, mode: 'multi' })}
        />,
      );
      const props = mockSwitch.mock.calls[0][0];
      expect(props.disabled).toBeFalsy();
      props.onChange({ currentTarget: { checked: enabled } });
    }

    it.each<[string[], string[], 'multi' | 'single']>([
      [
        ['active', 'archived', 'other-active'],
        ['active', 'other-active'],
        'multi',
      ],
      [['active', 'archived'], ['active'], 'single'],
      [['archived'], [], 'single'],
    ])(
      'removes archived selections from %j when enabling mass edit',
      (selectedIds, remainingIds, mode) => {
        toggle(selectedIds, true);

        expect(mockSetViewState).toHaveBeenCalledWith(
          createViewState({
            selectedIds: remainingIds,
            mode,
          }),
        );
        expect(mockSetPreferMultiEdit).toHaveBeenCalledWith(true);
      },
    );

    it.each<[string[]]>([[[]], [['active']]])(
      'preserves selection without archived submissions (%j)',
      (selectedIds) => {
        toggle(selectedIds, true);

        expect(mockSetViewState).not.toHaveBeenCalled();
        expect(mockSetPreferMultiEdit).toHaveBeenCalledWith(true);
      },
    );

    it('can disable mass edit without changing archived selections', () => {
      mockPreferMultiEdit = true;
      toggle(['active', 'archived'], false);

      expect(mockSetViewState).not.toHaveBeenCalled();
      expect(mockSetPreferMultiEdit).toHaveBeenCalledWith(false);
    });
  },
);
