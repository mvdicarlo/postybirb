/**
 * BrowserAccess - Asks for the remote password when a browser opens the page of a server.
 * The desktop app knows its password already, so there it only renders its children.
 */

import { Trans } from '@lingui/react/macro';
import {
  Button,
  Center,
  Loader,
  Paper,
  PasswordInput,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import {
  type FormEvent,
  type PropsWithChildren,
  useEffect,
  useState,
} from 'react';
import remoteApi from '../../api/remote.api';
import {
  HttpError,
  resetRemoteConfig,
  updateRemoteConfig,
} from '../../transports/http-client';
import { setServerVersion } from '../../utils/app-version';

type AccessState = 'checking' | 'locked' | 'unreachable' | 'open';

function isWrongPassword(error: unknown): boolean {
  return error instanceof HttpError && error.statusCode === 401;
}

function PasswordForm() {
  const [password, setPassword] = useState('');
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<React.ReactNode>(null);

  const connect = async (event: FormEvent) => {
    event.preventDefault();
    setIsConnecting(true);
    setError(null);
    updateRemoteConfig({ password });

    try {
      await remoteApi.getInfo();
      // The live connection reads the password only when the page loads.
      window.location.reload();
    } catch (e) {
      resetRemoteConfig();
      setIsConnecting(false);
      setError(
        isWrongPassword(e) ? (
          <Trans>This is not the password of this server</Trans>
        ) : (
          <Trans>Server unreachable</Trans>
        ),
      );
    }
  };

  return (
    <Paper shadow="md" p="xl" radius="md" withBorder maw={420} w="100%">
      <form onSubmit={connect}>
        <Stack gap="md">
          {/* eslint-disable-next-line lingui/no-unlocalized-strings */}
          <Title order={2}>PostyBirb</Title>
          <Text size="sm">
            <Trans>
              Enter the remote password of this server. The server prints it in
              its log when it starts.
            </Trans>
          </Text>
          {/* Lets password managers store the password. */}
          <input
            type="text"
            name="username"
            autoComplete="username"
            value="postybirb"
            readOnly
            hidden
          />
          <PasswordInput
            label={<Trans>Password</Trans>}
            name="password"
            autoComplete="current-password"
            value={password}
            error={error}
            onChange={(event) => setPassword(event.currentTarget.value)}
          />
          <Button
            type="submit"
            loading={isConnecting}
            disabled={!password.trim()}
          >
            <Trans>Connect</Trans>
          </Button>
        </Stack>
      </form>
    </Paper>
  );
}

export function BrowserAccess({ children }: PropsWithChildren) {
  const [state, setState] = useState<AccessState>(
    window.electron ? 'open' : 'checking',
  );

  useEffect(() => {
    if (state !== 'checking') return;

    remoteApi
      .getInfo()
      .then(({ body }) => {
        setServerVersion(body.version);
        setState('open');
      })
      .catch((error) => {
        setState(isWrongPassword(error) ? 'locked' : 'unreachable');
      });
  }, [state]);

  if (state === 'open') {
    return children;
  }

  return (
    <Center mih="100dvh" p="md">
      {state === 'checking' && <Loader />}
      {state === 'locked' && <PasswordForm />}
      {state === 'unreachable' && (
        <Stack align="center">
          <Text>
            <Trans>Server unreachable</Trans>
          </Text>
          <Button onClick={() => setState('checking')}>
            <Trans>Try again</Trans>
          </Button>
        </Stack>
      )}
    </Center>
  );
}
