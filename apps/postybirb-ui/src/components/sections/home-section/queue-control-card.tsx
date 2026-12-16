/**
 * QueueControlCard - Card for controlling the post queue (pause/resume).
 * Shows the startup countdown and confirms pausing before updating posting status.
 */

import { Trans } from '@lingui/react/macro';
import { Button, Loader, Paper, Stack, Text } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import type { IPostingStatus } from '@postybirb/types';
import { IconPlayerPause, IconPlayerPlay } from '@tabler/icons-react';
import { useState } from 'react';
import { useQuery, useQueryClient } from 'react-query';
import postingApi from '../../../api/posting.api';
import { ConfirmActionModal } from '../../confirm-action-modal';

const postingStatusQueryKey = 'posting-status';

/**
 * QueueControlCard component for the home dashboard.
 * Shows queue status and the startup countdown, with pause/resume controls.
 */
export function QueueControlCard() {
  const [pauseConfirmationOpened, pauseConfirmation] = useDisclosure(false);
  const [isLoading, setIsLoading] = useState(false);
  const [updateFailed, setUpdateFailed] = useState(false);
  const queryClient = useQueryClient();
  const {
    data: postingStatus,
    isLoading: isLoadingStatus,
    isError,
  } = useQuery(
    postingStatusQueryKey,
    async () => (await postingApi.getStatus()).body,
    { refetchInterval: 1000, enabled: !isLoading },
  );
  const queuePaused = postingStatus?.paused;
  const startupSeconds = Math.ceil(
    (postingStatus?.startupPauseRemainingMs ?? 0) / 1000,
  );
  const startupCountdown = `${Math.floor(startupSeconds / 60)}:${String(
    startupSeconds % 60,
  ).padStart(2, '0')}`;

  const handleSetPaused = async (paused: boolean) => {
    if (queuePaused === undefined || isLoading || isError) {
      return;
    }

    setIsLoading(true);
    setUpdateFailed(false);
    try {
      await queryClient.cancelQueries(postingStatusQueryKey);
      const response = paused
        ? await postingApi.pause()
        : await postingApi.unpause();
      queryClient.setQueryData<IPostingStatus>(postingStatusQueryKey, {
        paused: response.body.paused,
        startupPauseRemainingMs: null,
      });
    } catch {
      setUpdateFailed(true);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Paper
      withBorder
      p="md"
      radius="md"
      h="100%"
      data-tour-id="home-queue-control"
    >
      <Stack gap="sm" justify="center" h="100%">
        <Stack gap={4}>
          <Text size="sm" fw={600}>
            <Trans>Posting Queue</Trans>
          </Text>
          <Text size="xs" c="dimmed">
            <Trans>
              Controls queued and scheduled posts. Pausing does not interrupt
              posts already in progress.
            </Trans>
          </Text>
        </Stack>
        {!isError && queuePaused && startupSeconds > 0 && (
          <Text size="xs" c="dimmed">
            <Trans>
              Startup pause: posting resumes automatically in {startupCountdown}
              .
            </Trans>
          </Text>
        )}
        <Button
          variant="light"
          color={queuePaused ? 'green' : 'orange'}
          size="xs"
          leftSection={
            isLoading || isLoadingStatus ? (
              <Loader size={14} />
            ) : queuePaused ? (
              <IconPlayerPlay size={14} />
            ) : (
              <IconPlayerPause size={14} />
            )
          }
          onClick={() => {
            if (queuePaused) {
              handleSetPaused(false);
            } else {
              pauseConfirmation.open();
            }
          }}
          disabled={isLoading || queuePaused === undefined || isError}
          fullWidth
        >
          {queuePaused ? (
            <Trans>Resume Posting</Trans>
          ) : (
            <Trans>Pause Posting</Trans>
          )}
        </Button>
        {isError && (
          <Text size="xs" c="red" role="alert">
            <Trans>Unable to load posting status.</Trans>
          </Text>
        )}
        {updateFailed && (
          <Text size="xs" c="red" role="alert">
            <Trans>Unable to update posting status.</Trans>
          </Text>
        )}
      </Stack>
      <ConfirmActionModal
        opened={pauseConfirmationOpened}
        onClose={pauseConfirmation.close}
        onConfirm={() => {
          handleSetPaused(true);
        }}
        title={<Trans>Pause Posting?</Trans>}
        message={
          <Trans>
            Queued and scheduled posts will wait until you resume posting. Posts
            already in progress will continue.
          </Trans>
        }
        confirmLabel={<Trans>Pause Posting</Trans>}
        confirmColor="orange"
        loading={isLoading}
      />
    </Paper>
  );
}
