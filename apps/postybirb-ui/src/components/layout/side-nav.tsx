/**
 * SideNav - Collapsible side navigation panel using Mantine NavLink.
 * Supports expanded and collapsed states with smooth transitions.
 * Handles view, drawer, and custom navigation items.
 */

import { Trans, useLingui } from '@lingui/react/macro';
import {
  Box,
  Divider,
  Image,
  Kbd,
  NavLink as MantineNavLink,
  ScrollArea,
  Text,
  Title,
  Tooltip,
  VisuallyHidden,
} from '@mantine/core';
import {
  IconChevronLeft,
  IconChevronRight,
  IconHelp,
} from '@tabler/icons-react';
import { formatKeybindingDisplay } from '../../shared/platform-utils';
import {
  useActiveDrawer,
  useDrawerActions,
} from '../../stores/ui/drawer-store';
import {
  useViewState,
  useViewStateActions,
} from '../../stores/ui/navigation-store';
import { useTourActions } from '../../stores/ui/tour-store';
import '../../styles/layout.css';
import type { NavigationItem, SideNavProps } from '../../types/navigation';
import { getAppVersion } from '../../utils/app-version';
import { cn } from '../../utils/class-names';
import { LanguagePicker } from '../language-picker';
import { LAYOUT_TOUR_ID } from '../onboarding-tour/tours/layout-tour';
import { ThemePicker } from '../theme-picker';
import { UpdateButton } from '../update-button';

function TourButton({ collapsed }: { collapsed: boolean }) {
  const { startTour } = useTourActions();

  const navLink = (
    <MantineNavLink
      component="button"
      leftSection={<IconHelp size={20} />}
      label={
        collapsed ? (
          <VisuallyHidden>
            <Trans>Take the Tour</Trans>
          </VisuallyHidden>
        ) : (
          <Trans>Take the Tour</Trans>
        )
      }
      onClick={() => startTour(LAYOUT_TOUR_ID)}
    />
  );

  if (collapsed) {
    return (
      <Tooltip label={<Trans>Take the Tour</Trans>} position="right" withArrow>
        <Box data-tour-id="tour-button">{navLink}</Box>
      </Tooltip>
    );
  }

  return <Box data-tour-id="tour-button">{navLink}</Box>;
}

/**
 * Render a single navigation item based on its type.
 */
function NavItemRenderer({
  item,
  collapsed,
  isActive,
}: {
  item: Exclude<NavigationItem, { type: 'divider' }>;
  collapsed: boolean;
  isActive: boolean;
}) {
  const { toggleDrawer } = useDrawerActions();
  const { setViewState } = useViewStateActions();

  // Handle theme item separately using the ThemePicker component
  if (item.type === 'theme') {
    return (
      <Box key={item.id} data-tour-id={item.id}>
        <ThemePicker collapsed={collapsed} kbd={item.kbd} />
      </Box>
    );
  }

  // Handle language item separately using the LanguagePicker component
  if (item.type === 'language') {
    return (
      <Box key={item.id} data-tour-id={item.id}>
        <LanguagePicker collapsed={collapsed} kbd={item.kbd} />
      </Box>
    );
  }

  // Build the label with optional keyboard shortcut (only for non-theme items)
  const labelContent = collapsed ? (
    <VisuallyHidden>{item.label}</VisuallyHidden>
  ) : (
    <Box className="postybirb__nav_item_label">
      <span>{item.label}</span>
      {item.kbd && <Kbd size="xs">{formatKeybindingDisplay(item.kbd)}</Kbd>}
    </Box>
  );

  // Common NavLink props
  const commonProps = {
    label: labelContent,
    leftSection: item.icon,
    disabled: item.disabled,
  };

  let navLinkContent: React.ReactNode;

  if (item.type === 'view') {
    navLinkContent = (
      <MantineNavLink
        component="button"
        onClick={() => setViewState(item.viewState)}
        active={isActive}
        aria-current={isActive ? 'page' : undefined}
        {...commonProps}
      />
    );
  } else if (item.type === 'link') {
    // Legacy link type - kept for backwards compatibility
    navLinkContent = (
      <MantineNavLink
        component="a"
        href={item.path}
        active={isActive}
        {...commonProps}
      />
    );
  } else if (item.type === 'drawer') {
    navLinkContent = (
      <MantineNavLink
        component="button"
        onClick={() => toggleDrawer(item.drawerKey)}
        active={isActive}
        aria-expanded={isActive}
        {...commonProps}
      />
    );
  } else if (item.type === 'custom') {
    navLinkContent = (
      <MantineNavLink
        component="button"
        onClick={item.onClick}
        {...commonProps}
      />
    );
  }

  if (collapsed) {
    return (
      <Tooltip
        key={item.id}
        label={
          <Box className="postybirb__tooltip_content">
            <span>{item.label}</span>
            {item.kbd && (
              <Kbd size="xs" className="postybirb__kbd_aligned">
                {formatKeybindingDisplay(item.kbd)}
              </Kbd>
            )}
          </Box>
        }
        position="right"
        withArrow
      >
        <Box data-tour-id={item.id}>{navLinkContent}</Box>
      </Tooltip>
    );
  }

  return (
    <Box key={item.id} data-tour-id={item.id}>
      {navLinkContent}
    </Box>
  );
}

/**
 * Collapsible side navigation component.
 * Shows icons + labels when expanded, icons only when collapsed.
 */
export function SideNav({ items, collapsed, onCollapsedChange }: SideNavProps) {
  const { t } = useLingui();
  const viewState = useViewState();
  const activeDrawer = useActiveDrawer();

  return (
    <Box
      component="nav"
      aria-label={t`Main navigation`}
      className={cn(['postybirb__sidenav'], {
        'postybirb__sidenav--collapsed': collapsed,
      })}
    >
      {/* Header with app icon */}
      <Box className="postybirb__sidenav_header">
        {/* eslint-disable-next-line lingui/no-unlocalized-strings */}
        <Image src="/app-icon.png" alt="PostyBirb" w={32} h={32} />
        {!collapsed && (
          // eslint-disable-next-line lingui/no-unlocalized-strings
          <Title order={4} className="postybirb__sidenav_title" ml="xs">
            PostyBirb
            <Text size="xs" c="dimmed" span pl={4}>
              {getAppVersion() ?? '4.x.x'}
            </Text>
          </Title>
        )}
      </Box>

      {/* Navigation Items */}
      <ScrollArea
        className="postybirb__sidenav_scroll"
        type="hover"
        scrollbarSize={6}
      >
        <Box className="postybirb__sidenav_nav">
          {/* Collapse/Expand toggle as first nav item */}

          <Tooltip
            label={collapsed ? t`Expand navigation` : t`Collapse navigation`}
            position="right"
            withArrow
          >
            <MantineNavLink
              component="button"
              leftSection={
                collapsed ? (
                  <IconChevronRight size={20} />
                ) : (
                  <IconChevronLeft size={20} />
                )
              }
              onClick={() => onCollapsedChange(!collapsed)}
              aria-label={
                collapsed ? t`Expand navigation` : t`Collapse navigation`
              }
              aria-expanded={!collapsed}
            />
          </Tooltip>

          {/* Update button - shows when update is available */}
          <UpdateButton collapsed={collapsed} />

          {items.map((item) => {
            // Handle divider
            if (item.type === 'divider') {
              return <Divider key={item.id} my="xs" />;
            }

            // Determine if item is active based on current viewState or active drawer
            const isActive =
              (item.type === 'view' &&
                item.viewState.type === viewState.type) ||
              (item.type === 'drawer' && item.drawerKey === activeDrawer);

            return (
              <NavItemRenderer
                key={item.id}
                item={item}
                collapsed={collapsed}
                isActive={isActive}
              />
            );
          })}
          <Divider my="xs" />
          <TourButton collapsed={collapsed} />
        </Box>
      </ScrollArea>
    </Box>
  );
}
