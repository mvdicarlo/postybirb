import { Logger } from '@postybirb/logger';
import {
  isLinux,
  isOSX,
  StartupOptions,
  StartupOptionsManager,
  toError,
} from '@postybirb/utils/common';
import { app } from 'electron';
import { mkdirSync, rmSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { dirname, join } from 'path';

const logger = Logger('AutoLaunch');

/** Added to the login entry on Windows and Linux to mark an automatic launch. */
export const AUTOSTART_ARG = '--autostart';

/** Must match `desktopName` in package.json (and so the snap's `autostart`). */
const DESKTOP_FILE_NAME = 'PostyBirb.desktop';

/** True when the OS started the app at login. */
function wasLaunchedAtLogin(): boolean {
  // macOS login items cannot carry arguments, so ask the OS instead.
  if (isOSX()) {
    return app.getLoginItemSettings().wasOpenedAtLogin;
  }
  return process.argv.includes(AUTOSTART_ARG);
}

/**
 * True when this launch should stay in the tray. Handled here rather than with
 * `openAsHidden`, which does not work on macOS 13+.
 */
export function shouldStartHidden(): boolean {
  return StartupOptionsManager.get().startAppHidden && wasLaunchedAtLogin();
}

/** Quote an `Exec=` argument as required by the Desktop Entry Specification. */
export function escapeExecArg(arg: string): string {
  // `%` introduces a field code, so a literal one is doubled.
  const value = arg.replace(/%/g, '%%');
  if (!/[\s"'\\><~|&;$*?#()`]/.test(value)) {
    return value;
  }
  const quoted = `"${value.replace(/["`$\\]/g, '\\$&')}"`;
  // Backslashes are escaped again by the file's general string rule.
  return quoted.replace(/\\/g, '\\\\');
}

function getAutostartFilePath(): string {
  // Snap confinement: snapd only looks inside the snap's own user data folder.
  // SNAP_NAME is checked because other snaps leak it to their child processes.
  const { SNAP_NAME, SNAP_USER_DATA, XDG_CONFIG_HOME } = process.env;
  const configHome =
    SNAP_NAME === 'postybirb' && SNAP_USER_DATA
      ? join(SNAP_USER_DATA, '.config')
      : XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(configHome, 'autostart', DESKTOP_FILE_NAME);
}

/** Create or remove the XDG Autostart entry (Electron has no Linux support). */
function syncLinuxAutostart(enabled: boolean): void {
  // A development build would write a broken entry, or remove the real one.
  if (!app.isPackaged) {
    return;
  }

  const file = getAutostartFilePath();
  if (!enabled) {
    rmSync(file, { force: true });
    return;
  }

  // An AppImage runs from a temporary mount, so point at the image itself.
  const executable = process.env.APPIMAGE || app.getPath('exe');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    [
      '[Desktop Entry]',
      'Type=Application',
      'Name=PostyBirb',
      `Exec=${escapeExecArg(executable)} ${AUTOSTART_ARG}`,
      'Icon=PostyBirb',
      'StartupWMClass=PostyBirb',
      'Terminal=false',
      'X-GNOME-Autostart-enabled=true',
      '',
    ].join('\n'),
  );
}

/** Keep the OS "launch on startup" entry in line with the startup options. */
export function syncAutoLaunch(opts: StartupOptions): void {
  try {
    if (isLinux()) {
      syncLinuxAutostart(opts.startAppOnSystemStartup);
      return;
    }

    app.setLoginItemSettings({
      openAtLogin: opts.startAppOnSystemStartup,
      // The portable Windows build runs from a temporary folder.
      path: process.env.PORTABLE_EXECUTABLE_FILE || app.getPath('exe'),
      args: [AUTOSTART_ARG],
    });
  } catch (error) {
    logger
      .withError(toError(error))
      .error('Failed to update the launch on startup setting.');
  }
}
