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
          <Trans>Some subfolders could not be read</Trans>
        ) : (
          <Trans>Folder Contains Files</Trans>
        )
      }
      message={
        <Stack gap="xs">
          <Text>
            <Trans>
              {fileCount} files in "{folderName}" match the import rules.
            </Trans>
          </Text>
          {pathCheckResult && pathCheckResult.files.length > 0 && (
            <PreviewNames names={pathCheckResult.files} />
          )}
          {unreadableFolders.length > 0 && (
            <>
              <Text>
                <Trans>These subfolders were skipped in the preview:</Trans>
              </Text>
              <PreviewNames names={unreadableFolders} />
            </>
          )}
          <Text>
            <Trans>Save these import rules?</Trans>
          </Text>
        </Stack>
      }
      confirmLabel={<Trans>Confirm</Trans>}
      confirmColor="blue"
    />
  );
}

// ============================================================================
// Watcher Card Component
// ============================================================================

interface FileWatcherCardProps {
  watcher: DirectoryWatcherRecord;
}

/**
 * Individual file watcher card with editable fields.
 */
function FileWatcherCard({ watcher }: FileWatcherCardProps) {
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
        label: t`Create new submission`,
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
  const folderError = t`Enter paths relative to the watched folder. Do not use absolute paths or "..".`;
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
                    This watcher is waiting to read its old completed folder
                    before importing new files.
                  </Trans>
                </Text>
                <Button
                  size="compact-sm"
                  variant="light"
                  color="yellow"
                  onClick={() => setConfirmSkipBackfill(true)}
                  loading={isSkippingBackfill}
                >
                  <Trans>Skip legacy backfill</Trans>
                </Button>
              </Stack>
            </Alert>
          )}
          {/* Folder Path */}
          <Input.Wrapper label={<Trans>Folder Path</Trans>} required>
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
            label={<Trans>Allowed file extensions</Trans>}
            description={
              <Trans>
                Enter extensions such as png or jpg. An empty list imports
                nothing. Source files stay in place.
              </Trans>
            }
            value={allowList}
            onChange={setAllowList}
            error={
              hasFilterError('allowList') && (
                <Trans>Enter one extension per tag, such as png.</Trans>
              )
            }
          />
          <Switch
            label={<Trans>Import duplicate files</Trans>}
            description={
              <Trans>
                Allow identical content at different paths. Previously imported
                paths are always skipped.
              </Trans>
            }
            checked={importDuplicateFiles}
            onChange={(event) =>
              setImportDuplicateFiles(event.currentTarget.checked)
            }
          />
          <Switch
            label={<Trans>Read subfolders</Trans>}
            description={
              <Trans>
                Also look for files inside subfolders of the watched folder.
              </Trans>
            }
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
                label={<Trans>Allowed subfolders</Trans>}
                description={
                  <Trans>
                    Use relative paths such as exports/art. Leave empty to allow
                    all subfolders not excluded.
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
                label={<Trans>Excluded subfolders</Trans>}
                description={
                  <Trans>
                    Skip these relative paths and all their descendants, even if
                    allowed above.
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
            label={<Trans>Import Action</Trans>}
            description={<Trans>What to do when new files are detected</Trans>}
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
                <Trans>Optional template to apply to imported files</Trans>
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
                  if (update.success) await save(update.data, scopeChanged);
                }}
                disabled={!hasChanges || !update.success}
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
        title={<Trans>Skip legacy backfill?</Trans>}
        message={
          <Trans>
            Only skip if the old completed folder cannot be recovered. Existing
            import history is kept, but files not yet recorded may be imported
            again.
          </Trans>
        }
        confirmLabel={<Trans>Skip legacy backfill</Trans>}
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
    <Tooltip label={<Trans>Create new file watcher</Trans>}>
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
}

/**
 * List of file watcher cards.
 */
function WatcherList({ watchers }: WatcherListProps) {
  if (watchers.length === 0) {
    return (
      <EmptyState
        preset="no-records"
        description={
          <Trans>
            Create a file watcher to automatically import new files from a
            folder
          </Trans>
        }
      />
    );
  }

  return (
    <Stack gap="sm">
      {watchers.map((watcher) => (
        <FileWatcherCard key={watcher.id} watcher={watcher} />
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

  return (
    <SectionDrawer
      opened
      onClose={onClose}
      title={
        <Group gap="xs">
          <Trans>File Watchers</Trans>
          <Tooltip label={<Trans>File Watchers Tour</Trans>}>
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
                Automatically import new files from specified folders
              </Trans>
            </Text>
          </Box>
          <CreateWatcherButton />
        </Group>

        {/* Watcher list */}
        <Box style={{ flex: 1, overflow: 'auto' }}>
          <WatcherList watchers={watchers} />
        </Box>
      </Stack>
    </SectionDrawer>
  );
}
