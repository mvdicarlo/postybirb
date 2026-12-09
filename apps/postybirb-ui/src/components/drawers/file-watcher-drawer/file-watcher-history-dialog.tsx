import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import {
  Alert,
  Button,
  Group,
  Loader,
  Modal,
  Pagination,
  ScrollArea,
  Stack,
  Text,
} from '@mantine/core';
import type { EntityId } from '@postybirb/types';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from 'react-query';
import directoryWatchersApi from '../../../api/directory-watchers.api';
import type { DirectoryWatcherRecord } from '../../../stores/records';

interface FileWatcherHistoryDialogProps {
  watcher: DirectoryWatcherRecord;
  onClose: () => void;
}

export function FileWatcherHistoryDialog({
  watcher,
  onClose,
}: FileWatcherHistoryDialogProps) {
  const [page, setPage] = useState(1);
  const [confirmForgetAll, setConfirmForgetAll] = useState(false);
  const queryClient = useQueryClient();
  const historyKey = ['directory-watcher-history', watcher.id];
  const history = useQuery(
    [...historyKey, page],
    () =>
      directoryWatchersApi
        .listImportedFiles(watcher.id, page)
        .then(({ body }) => body),
    { cacheTime: 0, keepPreviousData: true, retry: false },
  );
  const forget = useMutation(
    (fileId?: EntityId) =>
      fileId === undefined
        ? directoryWatchersApi.forgetAllImportedFiles(watcher.id)
        : directoryWatchersApi.forgetImportedFile(watcher.id, fileId),
    {
      onSuccess: async () => {
        await queryClient.invalidateQueries(historyKey);
        setConfirmForgetAll(false);
      },
      onError: () => queryClient.invalidateQueries(historyKey),
    },
  );
  const canForget =
    !watcher.hasPendingLegacyBackfill &&
    !forget.isLoading &&
    !history.isFetching &&
    !history.isError;
  const closeConfirmation = () => {
    if (!forget.isLoading) {
      forget.reset();
      setConfirmForgetAll(false);
    }
  };

  return (
    <Modal.Stack>
      <Modal
        opened
        stackId="history"
        onClose={() => {
          if (!forget.isLoading) onClose();
        }}
        withCloseButton={!forget.isLoading}
        title={<Trans>Import history</Trans>}
        size="lg"
      >
        <Stack>
          {watcher.path && (
            <Text size="sm" fw={500} style={{ overflowWrap: 'anywhere' }}>
              {watcher.path}
            </Text>
          )}
          <Text size="sm" c="dimmed">
            <Trans>
              Forgetting files won&apos;t delete them or their submissions. This
              watcher may import them again.
            </Trans>
          </Text>
          {watcher.hasPendingLegacyBackfill && (
            <Alert color="yellow">
              <Trans>
                You can forget files after PostyBirb finishes checking the old
                folder.
              </Trans>
            </Alert>
          )}
          {!confirmForgetAll && forget.isError && (
            <Alert color="red" role="alert">
              <Trans>Couldn&apos;t forget the file.</Trans>
            </Alert>
          )}
          {history.isLoading && (
            <Loader size="sm" aria-label={t`Loading import history`} />
          )}
          {history.isError && (
            <Alert color="red" role="alert">
              <Group justify="space-between">
                <Trans>Couldn&apos;t load import history.</Trans>
                <Button
                  variant="light"
                  size="compact-sm"
                  loading={history.isFetching}
                  onClick={() => history.refetch()}
                >
                  <Trans>Try again</Trans>
                </Button>
              </Group>
            </Alert>
          )}
          {!history.isError &&
            history.data &&
            (history.data.files.length === 0 ? (
              <Text size="sm">
                <Trans>No files in import history.</Trans>
              </Text>
            ) : (
              <>
                <ScrollArea.Autosize mah="min(45vh,28rem)" type="auto">
                  <Stack component="ul" m={0} p={0} gap="xs">
                    {history.data.files.map(({ id, fileName }) => (
                      <Group
                        key={id}
                        component="li"
                        justify="space-between"
                        wrap="nowrap"
                        pr="sm"
                      >
                        <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
                          {fileName}
                        </Text>
                        <Button
                          size="compact-sm"
                          variant="subtle"
                          color="red"
                          aria-label={t`Forget ${fileName}`}
                          disabled={!canForget}
                          loading={forget.isLoading && forget.variables === id}
                          onClick={() => forget.mutate(id)}
                        >
                          <Trans>Forget</Trans>
                        </Button>
                      </Group>
                    ))}
                  </Stack>
                </ScrollArea.Autosize>
                <Group justify="space-between">
                  <Button
                    color="red"
                    variant="light"
                    disabled={!canForget}
                    onClick={() => {
                      forget.reset();
                      setConfirmForgetAll(true);
                    }}
                  >
                    <Trans>Forget all</Trans>
                  </Button>
                  {history.data.totalPages > 1 && (
                    <Pagination
                      size="sm"
                      total={history.data.totalPages}
                      value={history.isPreviousData ? page : history.data.page}
                      onChange={(next) => {
                        forget.reset();
                        setPage(next);
                      }}
                      disabled={forget.isLoading}
                    />
                  )}
                </Group>
              </>
            ))}
        </Stack>
      </Modal>
      <Modal
        opened={confirmForgetAll}
        stackId="confirm-forget-all"
        onClose={closeConfirmation}
        withCloseButton={false}
        title={<Trans>Forget all imported files?</Trans>}
      >
        <Stack>
          <Text size="sm">
            <Trans>
              This clears this watcher&apos;s entire import history. The files
              and submissions will stay where they are.
            </Trans>
          </Text>
          {forget.isError && (
            <Alert color="red" role="alert">
              <Trans>Couldn&apos;t forget the files.</Trans>
            </Alert>
          )}
          <Group justify="flex-end">
            <Button
              variant="default"
              data-autofocus
              disabled={forget.isLoading}
              onClick={closeConfirmation}
            >
              <Trans>Cancel</Trans>
            </Button>
            <Button
              color="red"
              disabled={watcher.hasPendingLegacyBackfill}
              loading={forget.isLoading}
              onClick={() => forget.mutate(undefined)}
            >
              <Trans>Forget all</Trans>
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Modal.Stack>
  );
}
