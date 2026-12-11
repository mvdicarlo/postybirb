/**
 * File Watchers drawer tour step definitions.
 * Walks the user through the file watcher management drawer.
 */

import { Trans } from '@lingui/react/macro';
import { Text } from '@mantine/core';
import type { Step } from 'react-joyride';

export const FILE_WATCHERS_TOUR_ID = 'file-watchers';

/**
 * Returns the file watchers tour steps with translated content.
 */
export function useFileWatchersTourSteps(): Step[] {
  return [
    {
      target: 'body',
      placement: 'center',
      skipBeacon: true,
      title: <Trans>How file watchers work</Trans>,
      content: (
        <Text size="sm" c="dimmed">
          <Trans>
            Drop a file into a watched folder and PostyBirb can turn it into a
            submission. The original file stays where it is.
          </Trans>
        </Text>
      ),
    },
    {
      target: '[data-tour-id="file-watchers-create"]',
      placement: 'bottom',
      skipBeacon: true,
      title: <Trans>Add a file watcher</Trans>,
      content: (
        <Text size="sm" c="dimmed">
          <Trans>
            Click the plus button, then choose the folder you want PostyBirb to
            watch.
          </Trans>
        </Text>
      ),
    },
    {
      target: '[data-tour-id="file-watchers-card"]',
      placement: 'right',
      skipBeacon: true,
      title: <Trans>Choose what to import</Trans>,
      content: (
        <Text size="sm" c="dimmed">
          <Trans>
            Choose which file extensions to import. You can also read
            subfolders, ignore duplicates, or use a template for new
            submissions.
          </Trans>
        </Text>
      ),
    },
  ];
}
