/**
 * SubmissionsSection - Section panel content for submissions view.
 * Displays a scrollable list of submissions with filtering.
 * Works for both FILE and MESSAGE submission types.
 */

import { Trans, useLingui } from '@lingui/react/macro';
import { Box, Tabs } from '@mantine/core';
import { FileWithPath } from '@mantine/dropzone';
import { useDisclosure } from '@mantine/hooks';
import { SubmissionType } from '@postybirb/types';
import { IconArchive, IconFiles, IconMessage } from '@tabler/icons-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { tinykeys } from 'tinykeys';
import {
  DeleteSelectedKeybinding,
  toTinykeysFormat,
} from '../../../config/keybindings';
import { SUBMISSION_FILE_ACCEPT } from '../../../config/submission-file-types';
import { useSubmissionsLoading } from '../../../stores/entity/submission-store';
import type { SubmissionRecord } from '../../../stores/records';
import { useSubmissionHistoryDrawerStore } from '../../../stores/ui/submission-history-drawer-store';
import { ConfirmActionModal } from '../../confirm-action-modal';
import { ArchivedSubmissionList } from './archived-submission-list';
import { SubmissionsProvider } from './context';
import { FileSubmissionModal } from './file-submission-modal';
import {
  useGlobalDropzone,
  useSubmissionHandlers,
  useSubmissions,
  useSubmissionSelection,
} from './hooks';
import { PostConfirmModal } from './post-confirm-modal';
import { PostPreviewModal } from './post-preview-modal';
import { SubmissionList } from './submission-list';
import { SubmissionSectionHeader } from './submission-section-header';
import './submissions-section.css';
import type { SubmissionsSectionProps } from './types';

/** Tab values for submissions view */
type SubmissionTab = 'submissions' | 'archived';

/**
 * Section panel content for the submissions view.
 * Displays a scrollable list of submissions with search and filter.
 */
export function SubmissionsSection({
  viewState,
  submissionType,
}: SubmissionsSectionProps) {
  const { isLoading } = useSubmissionsLoading();
  const { t } = useLingui();

  // Current tab state
  const [activeTab, setActiveTab] = useState<SubmissionTab>('submissions');

  // Get filtered and ordered submissions
  const { orderedSubmissions, setOrderedSubmissions, isDragEnabled } =
    useSubmissions({ submissionType });

  // Selection management
  const { selectedIds, selectionState, handleSelect, handleToggleSelectAll } =
    useSubmissionSelection({
      viewState,
      orderedSubmissions,
    });

  // Get selected submission records for bulk actions
  const selectedSubmissions = useMemo(
    () => orderedSubmissions.filter((s) => selectedIds.includes(s.id)),
    [orderedSubmissions, selectedIds],
  );

  // Action handlers
  const {
    fileInputRef,
    isFileModalOpen,
    openFileModal,
    closeFileModal,
    handleFileUpload,
    handleCreateSubmission,
    handleCreateMessageSubmission,
    handleFileChange,
    handleDelete,
    handleDeleteSelected,
    handleDuplicate,
    handleArchive,
    handleEdit,
    handleDefaultOptionChange,
    handleCancel,
    handlePostSelected,
    handleScheduleChange,
  } = useSubmissionHandlers({
    submissionType,
  });

  // Global dropzone - opens modal when files are dragged into the section panel
  useGlobalDropzone({
    isOpen: isFileModalOpen,
    onOpen: openFileModal,
    onClose: closeFileModal,
    enabled: submissionType === SubmissionType.FILE,
    targetElementId: 'postybirb-section-panel',
  });

  // Delete confirmation modal
  const [deleteModalOpened, deleteModal] = useDisclosure(false);

  // Initial files for the modal (from header dropzone)
  const [initialFiles, setInitialFiles] = useState<FileWithPath[]>([]);

  // Post confirmation modal
  const [postModalOpened, postModal] = useDisclosure(false);

  // Individual post preview modal
  const [postPreviewSubmission, setPostPreviewSubmission] =
    useState<SubmissionRecord | null>(null);

  // Handle delete with confirmation
  const handleDeleteWithConfirm = useCallback(() => {
    if (selectedIds.length > 0) {
      deleteModal.open();
    }
  }, [selectedIds.length, deleteModal]);

  // Handle post with confirmation (only if items are selected)
  const handlePostWithConfirm = useCallback(() => {
    if (selectedIds.length > 0) {
      postModal.open();
    }
  }, [selectedIds.length, postModal]);

  const handleOpenPostPreview = useCallback(
    (id: string) => {
      setPostPreviewSubmission(
        orderedSubmissions.find((submission) => submission.id === id) ?? null,
      );
    },
    [orderedSubmissions],
  );

  const handleClosePostPreview = useCallback(() => {
    setPostPreviewSubmission(null);
  }, []);

  // Delete key handler
  useEffect(() => {
    const unsubscribe = tinykeys(window, {
      [toTinykeysFormat(DeleteSelectedKeybinding)]: (event: KeyboardEvent) => {
        // Don't trigger if user is typing in an input
        const { activeElement } = document;
        if (
          activeElement?.tagName === 'INPUT' ||
          activeElement?.tagName === 'TEXTAREA' ||
          (activeElement as HTMLElement)?.isContentEditable
        ) {
          return;
        }

        // Only trigger if items are selected
        if (selectedIds.length > 0) {
          event.preventDefault();
          deleteModal.open();
        }
      },
    });

    return unsubscribe;
  }, [selectedIds.length, deleteModal]);

  // Handle view history - open the global history drawer
  const handleViewHistory = useCallback((id: string) => {
    useSubmissionHistoryDrawerStore.getState().open(id);
  }, []);

  // Get the appropriate icon for the submissions tab
  const SubmissionsIcon =
    submissionType === SubmissionType.FILE ? IconFiles : IconMessage;

  return (
    <Box h="100%" className="postybirb__submission__section">
      {/* Delete confirmation modal */}
      <ConfirmActionModal
        opened={deleteModalOpened}
        onClose={deleteModal.close}
        onConfirm={handleDeleteSelected}
        title={<Trans>Delete Submissions</Trans>}
        message={
          <Trans>
            Are you sure you want to delete {selectedIds.length} submission(s)?
            This action cannot be undone.
          </Trans>
        }
        confirmLabel={<Trans>Delete</Trans>}
        confirmColor="red"
      />

      {/* Post confirmation modal with reorderable list */}
      <PostConfirmModal
        opened={postModalOpened}
        onClose={postModal.close}
        onConfirm={handlePostSelected}
        selectedSubmissions={selectedSubmissions}
        totalSelectedCount={selectedIds.length}
      />

      {postPreviewSubmission && (
        <PostPreviewModal
          opened
          submission={postPreviewSubmission}
          onClose={handleClosePostPreview}
        />
      )}

      {/* File submission modal */}
      {submissionType === SubmissionType.FILE && (
        <FileSubmissionModal
          opened={isFileModalOpen}
          onClose={() => {
            closeFileModal();
            setInitialFiles([]);
          }}
          onUpload={handleFileUpload}
          type={submissionType}
          initialFiles={initialFiles}
        />
      )}

      {/* Hidden file input for creating file submissions (legacy fallback) */}
      {submissionType === SubmissionType.FILE && (
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="postybirb__submission__file_input"
          onChange={handleFileChange}
          accept={SUBMISSION_FILE_ACCEPT.join(',')}
        />
      )}

      {/* Sticky header */}
      <SubmissionSectionHeader
        submissionType={submissionType}
        onCreateSubmission={handleCreateSubmission}
        onCreateMessageSubmission={handleCreateMessageSubmission}
        selectionState={selectionState}
        onToggleSelectAll={handleToggleSelectAll}
        selectedIds={selectedIds}
        selectedSubmissions={selectedSubmissions}
        selectedCount={selectedIds.length}
        totalCount={orderedSubmissions.length}
        onDeleteSelected={handleDeleteWithConfirm}
        onPostSelected={handlePostWithConfirm}
        onFileDrop={(files) => {
          setInitialFiles(files);
          openFileModal();
        }}
      />

      {/* Tabs for Submissions / Archived */}
      <Tabs
        value={activeTab}
        onChange={(value) => setActiveTab(value as SubmissionTab)}
        className="postybirb__submission__tabs"
      >
        <Tabs.List grow>
          <Tabs.Tab
            value="submissions"
            leftSection={<SubmissionsIcon size={14} />}
          >
            {t`Submissions`}
          </Tabs.Tab>
          <Tabs.Tab value="archived" leftSection={<IconArchive size={14} />}>
            {t`Archived`}
          </Tabs.Tab>
        </Tabs.List>
      </Tabs>

      {/* Tab content - wrap both in SubmissionsProvider for shared selection */}
      <SubmissionsProvider
        submissionType={submissionType}
        selectedIds={selectedIds}
        isDragEnabled={isDragEnabled}
        onSelect={handleSelect}
        onDelete={handleDelete}
        onDuplicate={handleDuplicate}
        onEdit={handleEdit}
        onPost={handleOpenPostPreview}
        onCancel={handleCancel}
        onArchive={handleArchive}
        onViewHistory={handleViewHistory}
        onDefaultOptionChange={handleDefaultOptionChange}
        onScheduleChange={handleScheduleChange}
      >
        {activeTab === 'submissions' ? (
          <SubmissionList
            isLoading={isLoading}
            submissions={orderedSubmissions}
            onReorder={setOrderedSubmissions}
          />
        ) : (
          <ArchivedSubmissionList submissionType={submissionType} />
        )}
      </SubmissionsProvider>
    </Box>
  );
}
