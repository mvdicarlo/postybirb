import { Trans } from '@lingui/react/macro';
import {
  Badge,
  Button,
  Popover,
  Stack,
  Text,
  UnstyledButton,
} from '@mantine/core';
import { useTimeout } from '@mantine/hooks';
import type { IPostingStatus } from '@postybirb/types';
import { IconPlayerPause, IconPlayerPlay } from '@tabler/icons-react';
import { useState } from 'react';
import { useQueryClient } from 'react-query';
import postingApi from '../../api/posting.api';

export function QueuePausedBadge({ size = 'xs' }: { size?: 'xs' | 'md' }) {
  const [opened, setOpened] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [updateFailed, setUpdateFailed] = useState(false);
  const queryClient = useQueryClient();
  const { start: scheduleClose, clear: cancelClose } = useTimeout(
    () => setOpened(false),
    150,
  );
  const open = () => {
    cancelClose();
    setOpened(true);
  };

  const resume = async () => {
    setIsLoading(true);
    setUpdateFailed(false);
    try {
      await queryClient.cancelQueries('posting-status');
      const response = await postingApi.unpause();
      queryClient.setQueryData<IPostingStatus>('posting-status', {
        paused: response.body.paused,
        startupPauseRemainingMs: null,
      });
      setOpened(false);
    } catch {
      setUpdateFailed(true);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      width={280}
      withinPortal
      shadow="md"
    >
      <Popover.Target>
        <UnstyledButton
          onMouseEnter={open}
          onMouseLeave={scheduleClose}
          onClick={(event) => {
            event.stopPropagation();
            open();
          }}
          onKeyDown={(event) => event.stopPropagation()}
          aria-expanded={opened}
        >
          <Badge
            size={size}
            variant="light"
            color="yellow"
            leftSection={<IconPlayerPause size={12} />}
          >
            <Trans>Queue paused</Trans>
          </Badge>
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown
        onMouseEnter={open}
        onMouseLeave={scheduleClose}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <Stack gap="xs">
          <Text size="xs">
            <Trans>
              The post queue is paused. Resuming allows all queued submissions
              to continue, not just this one. Uploads already running may still
              finish.
            </Trans>
          </Text>
          <Button
            size="xs"
            leftSection={<IconPlayerPlay size={14} />}
            loading={isLoading}
            onClick={resume}
          >
            <Trans>Resume Posting</Trans>
          </Button>
          {updateFailed && (
            <Text size="xs" c="red" role="alert">
              <Trans>Unable to update posting status.</Trans>
            </Text>
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
