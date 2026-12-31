/**
 * LoginToolbar - Buttons, URL and login status above the login page of a website.
 */

import { Trans } from '@lingui/react/macro';
import {
  ActionIcon,
  Badge,
  Group,
  Loader,
  Paper,
  Text,
  Tooltip,
} from '@mantine/core';
import {
  IconArrowLeft,
  IconArrowRight,
  IconRefresh,
  IconUserCheck,
} from '@tabler/icons-react';
import type { AccountRecord } from '../../../stores/records/account-record';

interface LoginToolbarProps {
  account?: AccountRecord;
  /** The URL of the page that is open */
  url: string;
  isLoading: boolean;
  onGoBack: () => void;
  onGoForward: () => void;
  onRefresh: () => void;
  onCheckLogin: () => void;
}

export function LoginToolbar({
  account,
  url,
  isLoading,
  onGoBack,
  onGoForward,
  onRefresh,
  onCheckLogin,
}: LoginToolbarProps) {
  const isPending = account?.isPending ?? false;
  const isLoggedIn = account?.isLoggedIn ?? false;
  const username = account?.username;

  return (
    <Paper p="xs" withBorder radius={0} style={{ flexShrink: 0 }}>
      <Group gap="sm">
        <Tooltip label={<Trans>Go back</Trans>}>
          <ActionIcon variant="subtle" size="sm" onClick={onGoBack}>
            <IconArrowLeft size={16} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label={<Trans>Go forward</Trans>}>
          <ActionIcon variant="subtle" size="sm" onClick={onGoForward}>
            <IconArrowRight size={16} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label={<Trans>Refresh page</Trans>}>
          <ActionIcon variant="subtle" size="sm" onClick={onRefresh}>
            {isLoading ? <Loader size={16} /> : <IconRefresh size={16} />}
          </ActionIcon>
        </Tooltip>

        <Tooltip
          label={
            isPending ? (
              <Trans>Login check in progress...</Trans>
            ) : (
              <Trans>Check login status</Trans>
            )
          }
        >
          <ActionIcon
            variant="subtle"
            size="sm"
            onClick={onCheckLogin}
            color="blue"
            loading={isPending}
          >
            <IconUserCheck size={16} />
          </ActionIcon>
        </Tooltip>
        <Text size="xs" c="dimmed" truncate style={{ flex: 1, minWidth: 0 }}>
          {/** THIS IS CRITICAL, without the slice webview will turn blank on accounts.google.com. This is really strange bug in electron or maybe security defense mechanism but its just better to keep it like this */}
          {url.slice(0, 100)}
        </Text>
        {/* Login status badge */}
        {isPending ? (
          <Badge size="xs" color="yellow" variant="light">
            <Trans>Checking...</Trans>
          </Badge>
        ) : isLoggedIn ? (
          <Badge size="xs" color="green" variant="light">
            {username ? (
              <Trans>Logged in as {username}</Trans>
            ) : (
              <Trans>Logged in</Trans>
            )}
          </Badge>
        ) : (
          <Badge size="xs" color="gray" variant="light">
            <Trans>Not logged in</Trans>
          </Badge>
        )}
      </Group>
    </Paper>
  );
}
