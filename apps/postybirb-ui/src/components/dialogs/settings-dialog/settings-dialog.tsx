/**
 * Settings Dialog - Modal dialog for application settings.
 * Uses a sidebar navigation pattern similar to Discord/Slack settings.
 */

import { Trans, useLingui } from '@lingui/react/macro';
import {
  Box,
  CloseButton,
  Group,
  Modal,
  NavLink,
  ScrollArea,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import {
  IconBell,
  IconDatabase,
  IconDeviceDesktop,
  IconFileDescription,
  IconFileImport,
  IconLanguage,
  IconPalette,
  IconRouter,
  IconTags,
} from '@tabler/icons-react';
import { useCallback, useState } from 'react';
import { useActiveDrawer, useDrawerActions } from '../../../stores';
import {
  AppearanceSettingsSection,
  AppSettingsSection,
  DataSettingsSection,
  DescriptionSettingsSection,
  ImportSettingsSection,
  NotificationsSettingsSection,
  RemoteSettingsSection,
  TagsSettingsSection,
} from './sections';
import { SpellcheckerSettings } from './sections/spellchecker-settings-section';
import classes from './settings-dialog.module.css';

// ============================================================================
// Types
// ============================================================================

type SettingsSection =
  | 'appearance'
  | 'app'
  | 'data'
  | 'description'
  | 'notifications'
  | 'remote'
  | 'tags'
  | 'spellchecker'
  | 'import';

interface NavItem {
  id: SettingsSection;
  label: React.ReactNode;
  icon: React.ReactNode;
  /** Settings of the desktop app itself, meaningless in a browser */
  desktopOnly?: boolean;
}

// ============================================================================
// Navigation Items
// ============================================================================

const NAV_ITEMS: NavItem[] = [
  {
    id: 'appearance',
    label: <Trans>Appearance</Trans>,
    icon: <IconPalette size={18} />,
  },
  {
    id: 'app',
    label: <Trans>App</Trans>,
    icon: <IconDeviceDesktop size={18} />,
  },
  {
    id: 'description',
    label: <Trans>Description</Trans>,
    icon: <IconFileDescription size={18} />,
  },
  {
    id: 'notifications',
    label: <Trans>Notifications</Trans>,
    icon: <IconBell size={18} />,
  },
  {
    id: 'remote',
    label: <Trans>Remote</Trans>,
    icon: <IconRouter size={18} />,
  },
  {
    id: 'tags',
    label: <Trans>Tags</Trans>,
    icon: <IconTags size={18} />,
  },
  {
    id: 'spellchecker',
    label: <Trans>Spellchecker</Trans>,
    icon: <IconLanguage size={18} />,
    desktopOnly: true,
  },
  {
    id: 'import',
    label: <Trans>Import</Trans>,
    icon: <IconFileImport size={18} />,
  },
  {
    id: 'data',
    label: <Trans>Data</Trans>,
    icon: <IconDatabase size={18} />,
  },
];

// ============================================================================
// Main Settings Dialog Component
// ============================================================================

export function SettingsDialog() {
  const { t } = useLingui();
  const activeDrawer = useActiveDrawer();
  const { closeDrawer } = useDrawerActions();
  const [activeSection, setActiveSection] =
    useState<SettingsSection>('appearance');

  const opened = activeDrawer === 'settings';

  const renderSection = useCallback(() => {
    switch (activeSection) {
      case 'appearance':
        return <AppearanceSettingsSection />;
      case 'app':
        return <AppSettingsSection />;
      case 'description':
        return <DescriptionSettingsSection />;
      case 'notifications':
        return <NotificationsSettingsSection />;
      case 'remote':
        return <RemoteSettingsSection />;
      case 'tags':
        return <TagsSettingsSection />;
      case 'spellchecker':
        return <SpellcheckerSettings />;
      case 'import':
        return <ImportSettingsSection />;
      case 'data':
        return <DataSettingsSection />;
      default:
        return null;
    }
  }, [activeSection]);

  // Skip rendering entirely when not open
  if (!opened) {
    return null;
  }

  return (
    <Modal
      title={<Trans>Settings</Trans>}
      styles={{ header: { display: 'none' } }}
      opened={opened}
      onClose={closeDrawer}
      size="xl"
      padding={0}
      withCloseButton={false}
      classNames={{
        content: classes.modalContent,
        body: classes.modalBody,
      }}
      zIndex="var(--z-modal-nested)"
    >
      <div className={classes.container}>
        {/* Sidebar Navigation */}
        <nav className={classes.sidebar} aria-label={t`Settings categories`}>
          <div className={classes.sidebarHeader}>
            <Title order={4}>
              <Trans>Settings</Trans>
            </Title>
          </div>
          <ScrollArea className={classes.sidebarNav}>
            <Stack gap={2}>
              {NAV_ITEMS.filter(
                (item) => window.electron || !item.desktopOnly,
              ).map((item) => (
                <NavLink
                  component="button"
                  key={item.id}
                  label={item.label}
                  leftSection={item.icon}
                  active={activeSection === item.id}
                  aria-current={activeSection === item.id ? 'page' : undefined}
                  onClick={() => setActiveSection(item.id)}
                  className={classes.navLink}
                />
              ))}
            </Stack>
          </ScrollArea>
        </nav>

        {/* Content Area */}
        <div className={classes.content}>
          {/* Header */}
          <header className={classes.contentHeader}>
            <Group justify="space-between" align="center">
              <Group gap="xs">
                <Text c="dimmed">
                  <Trans>Settings</Trans>
                </Text>
                <Text c="dimmed">&gt;</Text>
                <Text fw={500}>
                  {NAV_ITEMS.find((item) => item.id === activeSection)?.label}
                </Text>
              </Group>
              <CloseButton
                onClick={closeDrawer}
                size="lg"
                aria-label={t`Close settings`}
              />
            </Group>
          </header>

          {/* Scrollable Content */}
          <ScrollArea className={classes.contentBody}>
            <Box p="lg">{renderSection()}</Box>
          </ScrollArea>
        </div>
      </div>
    </Modal>
  );
}
