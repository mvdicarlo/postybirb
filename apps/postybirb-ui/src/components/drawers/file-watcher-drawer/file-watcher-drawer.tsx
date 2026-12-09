/**
 * FileWatcherDrawer - Drawer for managing directory/file watchers.
 * Watches folders and automatically imports new files as submissions.
 */

import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import {
  ActionIcon,
  Alert,
  Box,
  Button,
  Card,
  Group,
  Input,
  Select,
  Stack,
  Switch,
  TagsInput,
  Text,
  Tooltip,
} from '@mantine/core';
import {
  CheckPathResult,
  DirectoryWatcherFilters,
  DirectoryWatcherImportAction,
  EntityId,
  SubmissionType,
  UpdateDirectoryWatcherDto,
} from '@postybirb/types';
import {
  IconDeviceFloppy,
  IconFolder,
  IconHelp,
  IconPlus,
  IconTrash,
} from '@tabler/icons-react';
import { isEqual } from 'lodash';
import { useCallback, useMemo, useState } from 'react';
import directoryWatchersApi, {
  FILE_COUNT_WARNING_THRESHOLD,
} from '../../../api/directory-watchers.api';
import { useDirectoryWatchers } from '../../../stores';
import type { DirectoryWatcherRecord } from '../../../stores/records';
import {
  useActiveDrawer,
  useDrawerActions,
} from '../../../stores/ui/drawer-store';
import { useTourActions } from '../../../stores/ui/tour-store';
import {
  showCreatedNotification,
  showCreateErrorNotification,
  showDeletedNotification,
  showDeleteErrorNotification,
  showUpdatedNotification,
  showUpdateErrorNotification,
} from '../../../utils/notifications';
import { ConfirmActionModal } from '../../confirm-action-modal';
import { EmptyState } from '../../empty-state';
import { ComponentErrorBoundary } from '../../error-boundary';
import { HoldToConfirmButton } from '../../hold-to-confirm';
import { FILE_WATCHERS_TOUR_ID } from '../../onboarding-tour/tours/file-watchers-tour';
import { TemplatePicker } from '../../shared/template-picker';
import { SectionDrawer } from '../section-drawer';
import { FileWatcherHistoryDialog } from './file-watcher-history-dialog';

const DRAWER_KEY = 'fileWatchers' as const;
const isDuplicateFolder = (value: string, tags: string[]) =>
  tags.includes(value);

// ============================================================================
// Folder Confirm Modal Component
// ============================================================================

interface FolderConfirmModalProps {
  opened: boolean;
  pendingPath: string | null;
  pathCheckResult: CheckPathResult | null;
  onCancel: () => void;
  onConfirm: () => void;
}

function PreviewNames({ names }: { names: string[] }) {
  const remainingCount = names.length - 5;
  return (
    <Text size="sm" c="dimmed">
      {names.slice(0, 5).join(', ')}
      {remainingCount > 0 && `, ... ${t`and ${remainingCount} more`}`}
    </Text>
  );
}

function FolderConfirmModal({
  opened,
  pendingPath,
  pathCheckResult,
  onCancel,
  onConfirm,
}: FolderConfirmModalProps) {
  const folderName = pendingPath?.split(/[\\/]/).filter(Boolean).pop() ?? '';
  const fileCount = pathCheckResult?.count ?? 0;
  const unreadableFolders = pathCheckResult?.unreadableFolders ?? [];

  return (
    <ConfirmActionModal
      opened={opened}
      onClose={onCancel}
      onConfirm={onConfirm}
      title={
        unreadableFolders.length ? (
          <Trans>Some subfolders were skipped</Trans>
        ) : (
          <Trans>Review matching files</Trans>
        )
      }
      message={
        <Stack gap="xs">
          <Text>
            <Trans>
              Matching files in "{folderName}": {fileCount}
            </Trans>
          </Text>
          {pathCheckResult && pathCheckResult.files.length > 0 && (
            <PreviewNames names={pathCheckResult.files} />
          )}
          {unreadableFolders.length > 0 && (
            <>
              <Text>
                <Trans>
                  PostyBirb couldn&apos;t check these subfolders. You can still
                  save your settings.
                </Trans>
              </Text>
              <PreviewNames names={unreadableFolders} />
            </>
          )}
        </Stack>
      }
      confirmLabel={<Trans>Save settings</Trans>}
      confirmColor="blue"
    />
  );
}

// ============================================================================
// Watcher Card Component
// ============================================================================

interface FileWatcherCardProps {
  watcher: DirectoryWatcherRecord;
  onShowHistory: (id: EntityId) => void;
}

/**
 * Individual file watcher card with editable fields.
 */
function FileWatcherCard({ watcher, onShowHistory }: FileWatcherCardProps) {
  const [path, setPath] = useState(watcher.path ?? '');
  const [importAction, setImportAction] = useState(watcher.importAction);
  const [template, setTemplate] = useState<string | null>(
    watcher.template ?? null,
  );
  const [allowList, setAllowList] = useState(watcher.allowList);
  const [importDuplicateFiles, setImportDuplicateFiles] = useState(
    watcher.importDuplicateFiles,
  );
  const [includeSubfolders, setIncludeSubfolders] = useState(
    watcher.includeSubfolders,
  );
  const [folderAllowList, setFolderAllowList] = useState(
    watcher.folderAllowList,
  );
  const [folderExcludeList, setFolderExcludeList] = useState(
    watcher.folderExcludeList,
  );
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [confirmSkipBackfill, setConfirmSkipBackfill] = useState(false);
  const [isSkippingBackfill, setIsSkippingBackfill] = useState(false);
  const [pendingSave, setPendingSave] = useState<{
    update: UpdateDirectoryWatcherDto;
    preview: CheckPathResult;
  } | null>(null);

  // Memoize import action options to avoid re-renders
  const importActionOptions = useMemo(
    () => [
      {
        label: t`Create a submission`,
        value: DirectoryWatcherImportAction.NEW_SUBMISSION,
      },
    ],
    [],
  );

  const update = UpdateDirectoryWatcherDto.schema.safeParse({
    path: path || undefined,
    importAction,
    templateId: template,
    allowList,
    importDuplicateFiles,
    includeSubfolders,
    folderAllowList,
    folderExcludeList,
  });
  const hasFilterError = (field: keyof DirectoryWatcherFilters) =>
    !update.success &&
    update.error.issues.some((issue) => issue.path[0] === field);
  const needsExtension = allowList.length === 0;
  const folderError = t`Enter a subfolder like exports/art. Don't use a full path or "..".`;
  const filters = update.success
    ? update.data
    : { allowList, folderAllowList, folderExcludeList };
  const folderRulesChanged =
    !isEqual(filters.folderAllowList, watcher.folderAllowList) ||
    !isEqual(filters.folderExcludeList, watcher.folderExcludeList);
  const scopeChanged =
    path !== (watcher.path ?? '') ||
    !isEqual(filters.allowList, watcher.allowList) ||
    includeSubfolders !== watcher.includeSubfolders ||
    (includeSubfolders && folderRulesChanged);
  const hasChanges =
    scopeChanged ||
    importAction !== watcher.importAction ||
    template !== (watcher.template ?? null) ||
    importDuplicateFiles !== watcher.importDuplicateFiles ||
    folderRulesChanged;

  const handlePickFolder = async () => {
    try {
      const folder = await window?.electron?.pickDirectory?.(path);
      if (folder) setPath(folder);
    } catch {
      showUpdateErrorNotification();
    }
  };

  const save = async (
    settings: UpdateDirectoryWatcherDto,
    checkScope: boolean,
  ) => {
    setIsSaving(true);
    try {
      if (checkScope && settings.path) {
        const {
          path: watchedPath,
          allowList: extensions,
          includeSubfolders: subfolders,
          folderAllowList: allowed,
          folderExcludeList: excluded,
        } = settings;
        const { body } = await directoryWatchersApi.checkPath({
          path: watchedPath,
          allowList: extensions,
          includeSubfolders: subfolders,
          folderAllowList: allowed,
          folderExcludeList: excluded,
        });
        if (!body.valid) {
          showUpdateErrorNotification();
          return;
        }
        if (
          body.count > FILE_COUNT_WARNING_THRESHOLD ||
          body.unreadableFolders.length
        ) {
          setPendingSave({ update: settings, preview: body });
          return;
        }
      }
      await directoryWatchersApi.update(watcher.id, settings);
      showUpdatedNotification();
    } catch {
      showUpdateErrorNotification();
    } finally {
      setIsSaving(false);
    }
  };

  const handleSkipBackfill = async () => {
    setIsSkippingBackfill(true);
    try {
      await directoryWatchersApi.skipLegacyBackfill(watcher.id);
      showUpdatedNotification();
    } catch {
      showUpdateErrorNotification();
    } finally {
      setIsSkippingBackfill(false);
    }
  };

  const handleDelete = useCallback(async () => {
    setIsDeleting(true);
    try {
      await directoryWatchersApi.remove([watcher.id]);
      showDeletedNotification(1);
    } catch {
      showDeleteErrorNotification();
      setIsDeleting(false);
    }
  }, [watcher.id]);

  return (
    <Card padding="md" withBorder data-tour-id="file-watchers-card">
      <ComponentErrorBoundary>
        <Stack gap="sm">
          {watcher.hasPendingLegacyBackfill && (
            <Alert color="yellow">
              <Stack gap="xs" align="flex-start">
                <Text size="sm">
                  <Trans>
                    New imports are paused while PostyBirb checks the old
                    "completed" folder for files it already imported.
                  </Trans>
                </Text>
                <Button
                  size="compact-sm"
                  variant="light"
                  color="yellow"
                  onClick={() => setConfirmSkipBackfill(true)}
                  loading={isSkippingBackfill}
                >
                  <Trans>Skip checking the old folder</Trans>
                </Button>
              </Stack>
            </Alert>
          )}
          {/* Folder Path */}
          <Input.Wrapper label={<Trans>Folder to watch</Trans>} required>
            <Input
              leftSection={<IconFolder size={16} />}
              value={path || t`No folder selected`}
              readOnly
              disabled={!window?.electron?.pickDirectory}
              styles={{
                input: {
                  cursor: window?.electron?.pickDirectory
                    ? 'pointer'
                    : 'not-allowed',
                  fontFamily: 'monospace',
                  fontSize: 'var(--mantine-font-size-xs)',
                },
              }}
              onClick={handlePickFolder}
            />
          </Input.Wrapper>

          <TagsInput
            size="sm"
            label={<Trans>File extensions to import</Trans>}
            required
            value={allowList}
            onChange={setAllowList}
            error={
              needsExtension ? (
                <Trans>Add at least one file extension.</Trans>
              ) : (
                hasFilterError('allowList') && (
                  <Trans>Enter one file extension at a time, like png.</Trans>
                )
              )
            }
          />
          <Switch
            label={<Trans>Ignore duplicate files</Trans>}
            description={
              <Trans>
                Skip files that are identical to ones this watcher already
                imported.
              </Trans>
            }
            checked={!importDuplicateFiles}
            onChange={(event) =>
              setImportDuplicateFiles(!event.currentTarget.checked)
            }
          />
          <Switch
            label={<Trans>Read subfolders</Trans>}
            checked={includeSubfolders}
            onChange={(event) =>
              setIncludeSubfolders(event.currentTarget.checked)
            }
          />
          {(includeSubfolders ||
            hasFilterError('folderAllowList') ||
            hasFilterError('folderExcludeList')) && (
            <>
              <TagsInput
                size="sm"
                label={<Trans>Subfolders to look in</Trans>}
                description={
                  <Trans>
                    Start from the folder you chose, for example exports/art.
                    Leave this blank to look in every subfolder except the ones
                    you skip below.
                  </Trans>
                }
                value={folderAllowList}
                onChange={setFolderAllowList}
                isDuplicate={isDuplicateFolder}
                splitChars={[]}
                error={hasFilterError('folderAllowList') && folderError}
              />
              <TagsInput
                size="sm"
                label={<Trans>Subfolders to skip</Trans>}
                description={
                  <Trans>
                    PostyBirb skips these folders and everything inside them,
                    even if they&apos;re included above.
                  </Trans>
                }
                value={folderExcludeList}
                onChange={setFolderExcludeList}
                isDuplicate={isDuplicateFolder}
                splitChars={[]}
                error={hasFilterError('folderExcludeList') && folderError}
              />
            </>
          )}

          {/* Import Action */}
          <Select
            size="sm"
            label={<Trans>When PostyBirb imports a file</Trans>}
            data={importActionOptions}
            value={importAction}
            onChange={(value) =>
              setImportAction(
                (value as DirectoryWatcherImportAction) ??
                  DirectoryWatcherImportAction.NEW_SUBMISSION,
              )
            }
          />

          {/* Template Picker - only show for NEW_SUBMISSION action */}
          {importAction === DirectoryWatcherImportAction.NEW_SUBMISSION && (
            <TemplatePicker
              size="sm"
              type={SubmissionType.FILE}
              value={template ?? undefined}
              onChange={setTemplate}
              description={
                <Trans>
                  Use a template for each new submission (optional).
                </Trans>
              }
            />
          )}

          {/* Actions */}
          <Group justify="space-between" mt="xs">
            <Tooltip label={<Trans>Hold to delete</Trans>}>
              <HoldToConfirmButton
                variant="subtle"
                color="red"
                size="sm"
                onConfirm={handleDelete}
                loading={isDeleting}
              >
                <IconTrash size={16} />
              </HoldToConfirmButton>
            </Tooltip>

            <Button
              size="compact-sm"
              variant="subtle"
              onClick={() => onShowHistory(watcher.id)}
            >
              <Trans>Import history</Trans>
            </Button>

            <Tooltip
              label={
                hasChanges ? (
                  <Trans>Save changes</Trans>
                ) : (
                  <Trans>No changes</Trans>
                )
              }
            >
              <ActionIcon
                variant="filled"
                color="blue"
                size="md"
                aria-label={t`Save changes`}
                onClick={async () => {
                  if (update.success && !needsExtension) {
                    await save(update.data, scopeChanged);
                  }
                }}
                disabled={!hasChanges || !update.success || needsExtension}
                loading={isSaving}
              >
                <IconDeviceFloppy size={16} />
              </ActionIcon>
            </Tooltip>
          </Group>
        </Stack>
      </ComponentErrorBoundary>

      <FolderConfirmModal
        opened={!!pendingSave}
        pendingPath={pendingSave?.update.path ?? null}
        pathCheckResult={pendingSave?.preview ?? null}
        onCancel={() => setPendingSave(null)}
        onConfirm={async () => {
          setPendingSave(null);
          if (pendingSave) await save(pendingSave.update, false);
        }}
      />
      <ConfirmActionModal
        opened={confirmSkipBackfill && watcher.hasPendingLegacyBackfill}
        onClose={() => setConfirmSkipBackfill(false)}
        onConfirm={handleSkipBackfill}
        title={<Trans>Skip checking the old folder?</Trans>}
        message={
          <Trans>
            Skip this only if you can&apos;t get to the old folder anymore.
            PostyBirb will keep the import history it already saved, but it may
            import some old files again if it sees them later.
          </Trans>
        }
        confirmLabel={<Trans>Skip checking the old folder</Trans>}
        confirmColor="yellow"
      />
    </Card>
  );
}

// ============================================================================
// Create Button Component
// ============================================================================

/**
 * Button to create a new file watcher.
 */
function CreateWatcherButton() {
  const [isCreating, setIsCreating] = useState(false);

  const handleCreate = useCallback(async () => {
    setIsCreating(true);
    try {
      await directoryWatchersApi.create({
        importAction: DirectoryWatcherImportAction.NEW_SUBMISSION,
      });
      showCreatedNotification();
    } catch {
      showCreateErrorNotification();
    } finally {
      setIsCreating(false);
    }
  }, []);

  return (
    <Tooltip label={<Trans>Add a file watcher</Trans>}>
      <ActionIcon
        data-tour-id="file-watchers-create"
        variant="filled"
        size="lg"
        onClick={handleCreate}
        loading={isCreating}
      >
        <IconPlus size={18} />
      </ActionIcon>
    </Tooltip>
  );
}

// ============================================================================
// Watcher List Component
// ============================================================================

interface WatcherListProps {
  watchers: DirectoryWatcherRecord[];
  onShowHistory: (id: EntityId) => void;
}

/**
 * List of file watcher cards.
 */
function WatcherList({ watchers, onShowHistory }: WatcherListProps) {
  if (watchers.length === 0) {
    return (
      <EmptyState
        preset="no-records"
        description={<Trans>Add a watcher to choose your first folder.</Trans>}
      />
    );
  }

  return (
    <Stack gap="sm">
      {watchers.map((watcher) => (
        <FileWatcherCard
          key={watcher.id}
          watcher={watcher}
          onShowHistory={onShowHistory}
        />
      ))}
    </Stack>
  );
}

// ============================================================================
// Main Drawer Component
// ============================================================================

/**
 * File Watcher Drawer - manages directory watchers for auto-importing files.
 * Gate pattern: returns null when closed to avoid entity store subscriptions.
 */
export function FileWatcherDrawer() {
  const activeDrawer = useActiveDrawer();
  const { closeDrawer } = useDrawerActions();

  if (activeDrawer !== DRAWER_KEY) return null;

  return <FileWatcherDrawerContent onClose={closeDrawer} />;
}

/**
 * Inner content — only mounted when drawer is open.
 */
function FileWatcherDrawerContent({ onClose }: { onClose: () => void }) {
  const watchers = useDirectoryWatchers();
  const { startTour } = useTourActions();
  const [historyWatcherId, setHistoryWatcherId] = useState<EntityId | null>(
    null,
  );
  const historyWatcher = watchers.find(({ id }) => id === historyWatcherId);

  return (
    <SectionDrawer
      opened
      onClose={onClose}
      closeOnEscape={!historyWatcher}
      title={
        <Group gap="xs">
          <Trans>File Watchers</Trans>
          <Tooltip label={<Trans>How file watchers work</Trans>}>
            <ActionIcon
              variant="subtle"
              size="xs"
              onClick={() => startTour(FILE_WATCHERS_TOUR_ID)}
            >
              <IconHelp size={16} />
            </ActionIcon>
          </Tooltip>
        </Group>
      }
      width={400}
    >
      <Stack gap="md" h="100%">
        {/* Header with description and create button */}
        <Group justify="space-between" align="flex-start">
          <Box style={{ flex: 1 }}>
            <Text size="sm" c="dimmed">
              <Trans>
                Choose a folder to watch. PostyBirb makes submissions from new
                files and leaves them where they are.
              </Trans>
            </Text>
          </Box>
          <CreateWatcherButton />
        </Group>

        {/* Watcher list */}
        <Box style={{ flex: 1, overflow: 'auto' }}>
          <WatcherList
            watchers={watchers}
            onShowHistory={setHistoryWatcherId}
          />
        </Box>
      </Stack>
      {historyWatcher && (
        <FileWatcherHistoryDialog
          key={historyWatcher.id}
          watcher={historyWatcher}
          onClose={() => setHistoryWatcherId(null)}
        />
      )}
    </SectionDrawer>
  );
}
