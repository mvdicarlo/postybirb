/**
 * App Settings Section - Startup and system settings.
 */

import { Trans } from '@lingui/react/macro';
import {
  Alert,
  Box,
  Button,
  Group,
  Loader,
  Stack,
  Switch,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { IconFolder, IconRouter } from '@tabler/icons-react';
import { useQuery } from 'react-query';
import settingsApi from '../../../../api/settings.api';
import { useSettings } from '../../../../stores';
import { HttpError } from '../../../../transports/http-client';
import { showErrorNotification } from '../../../../utils';

export function AppSettingsSection() {
  const settings = useSettings();
  const {
    data: startupSettings,
    isLoading,
    refetch,
  } = useQuery(
    // eslint-disable-next-line lingui/no-unlocalized-strings
    'startup-settings',
    () => settingsApi.getStartupOptions().then((res) => res.body),
    { cacheTime: 0 },
  );

  const { data: accelerationActive } = useQuery(
    // eslint-disable-next-line lingui/no-unlocalized-strings
    'acceleration-active',
    async () => window.electron?.getAccelerationStatus(),
    { cacheTime: 0 },
  );

  if (isLoading) return <Loader />;

  return (
    <Stack gap="lg">
      <Box>
        <Title order={4} mb="md">
          <Trans>Startup Settings</Trans>
        </Title>

        <Stack gap="md">
          <Switch
            label={<Trans>Open PostyBirb on computer startup</Trans>}
            checked={startupSettings?.startAppOnSystemStartup ?? false}
            onChange={(event) => {
              settingsApi
                .updateSystemStartupSettings({
                  startAppOnSystemStartup: event.currentTarget.checked,
                })
                .finally(refetch);
            }}
          />

          {window.electron?.platform === 'linux' && (
            <Text size="xs" c="dimmed">
              <Trans>
                On Linux, launching on startup depends on your distribution and
                desktop environment. Some need extra setup to run autostart
                entries or to show the tray icon.
              </Trans>
            </Text>
          )}

          <Switch
            label={<Trans>Start hidden in the tray on computer startup</Trans>}
            checked={startupSettings?.startAppHidden ?? false}
            disabled={!startupSettings?.startAppOnSystemStartup}
            onChange={(event) => {
              settingsApi
                .updateSystemStartupSettings({
                  startAppHidden: event.currentTarget.checked,
                })
                .finally(refetch);
            }}
          />

          <TextInput
            label={<Trans>App Server Port</Trans>}
            leftSection={<IconRouter size={18} />}
            value={startupSettings?.port ?? '9487'}
            type="number"
            min={1025}
            max={65535}
            onChange={(event) => {
              const newPortStr = event.currentTarget.value;
              const newPort = parseInt(newPortStr, 10);

              if (Number.isNaN(newPort) || newPort < 1025 || newPort > 65535) {
                return;
              }

              settingsApi
                .updateSystemStartupSettings({ port: newPort.toString() })
                .finally(refetch);
            }}
          />

          <Stack gap="xs">
            <Switch
              label={<Trans>Hardware Acceleration</Trans>}
              checked={startupSettings?.hardwareAcceleration ?? true}
              onChange={(event) => {
                settingsApi
                  .updateSystemStartupSettings({
                    hardwareAcceleration: event.currentTarget.checked,
                  })
                  .finally(refetch);
              }}
            />
            <Text size="xs" c="dimmed">
              <Trans>
                Use your GPU to render the app for better performance. Disable
                this if you experience rendering issues such as flickering,
                blurry fonts or other visual glitches.
              </Trans>
            </Text>

            {typeof accelerationActive === 'boolean' && (
              <Stack gap={2}>
                <Text size="xs" c="dimmed">
                  <Trans>Acceleration:</Trans>{' '}
                  {!startupSettings?.hardwareAcceleration ? (
                    <Trans>Disabled in settings</Trans>
                  ) : accelerationActive ? (
                    <Trans>Active</Trans>
                  ) : (
                    <Trans>Unsupported</Trans>
                  )}
                </Text>
              </Stack>
            )}
          </Stack>

          <Box>
            <Text size="sm" fw={500} mb="xs">
              <Trans>App Folder</Trans>
            </Text>
            <Group align="flex-end" gap="xs">
              <TextInput
                style={{ flex: 1 }}
                leftSection={<IconFolder size={18} />}
                value={startupSettings?.appDataPath ?? ''}
                readOnly
              />
              <Button
                onClick={() => {
                  if (window?.electron?.pickDirectory) {
                    window.electron
                      .pickDirectory(startupSettings?.appDataPath)
                      .then((appDataPath) => {
                        if (appDataPath) {
                          settingsApi
                            .updateSystemStartupSettings({ appDataPath })
                            .catch((error: HttpError) => {
                              showErrorNotification(
                                error.response?.error?.message ?? error.message,
                              );
                            })
                            .finally(refetch);
                        }
                      });
                  }
                }}
              >
                <Trans>Browse</Trans>
              </Button>
            </Group>
            <Alert color="yellow" mt="xs">
              <Stack gap="xs">
                <Trans>
                  Changing storage folder does not automatically move app data.
                  You need to change location, quit using button below and then
                  manually move files.
                </Trans>
              </Stack>
            </Alert>
          </Box>

          <Alert color="yellow">
            <Stack gap="xs">
              <Trans>
                If you change these settings you will need to restart the app
                using the Quit button to apply them.
              </Trans>
              <Button color="yellow" onClick={() => window.electron.quit()}>
                <Trans>Quit</Trans>
              </Button>
            </Stack>
          </Alert>
        </Stack>
      </Box>

      {settings && (
        <Box>
          <Title order={4} mb="md">
            <Trans>Cloudflare Challenges</Trans>
          </Title>

          <Stack gap="xs">
            <Switch
              label={
                <Trans>
                  Open a browser window when Cloudflare requires attention
                </Trans>
              }
              checked={
                settings.settings.cloudflareChallenge?.openBrowserWindow ??
                false
              }
              onChange={(event) => {
                settingsApi.update(settings.id, {
                  settings: {
                    ...settings.settings,
                    cloudflareChallenge: {
                      openBrowserWindow: event.currentTarget.checked,
                    },
                  },
                });
              }}
            />
            <Text size="xs" c="dimmed">
              <Trans>
                When a request is challenged, PostyBirb will open an
                account-specific browser window for you to complete the
                challenge manually. The post waits for up to five minutes and
                uses the resulting session cookies.
              </Trans>
            </Text>
          </Stack>
        </Box>
      )}
    </Stack>
  );
}
