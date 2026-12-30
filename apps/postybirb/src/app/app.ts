import { app } from 'electron';
import { AUTOSTART_ARG } from './main-process/auto-launch';
import { installAppSecurity } from './main-process/security';
import { TrayManager } from './main-process/tray';
import { WindowManager } from './main-process/window-manager';

/**
 * Top-level orchestrator for the desktop application. Wires together the window
 * manager, system tray, security policies, and application lifecycle events.
 * Constructed once the embedded client-server has finished bootstrapping.
 */
export default class PostyBirbApp {
  private readonly windowManager = new WindowManager();

  private tray: TrayManager | null = null;

  /**
   * Install security policies, create  tray, and register
   * lifecycle handlers. Must be called after the app `ready` event has fired.
   */
  start(): void {
    installAppSecurity();

    this.tray = new TrayManager(
      this.windowManager.getAppImage(),
      () => this.windowManager.show(),
      () => app.quit(),
    );
    this.tray.init();

    this.registerLifecycleEvents();
  }

  showWindow() {
    this.windowManager.showOrCreate();
  }

  private registerLifecycleEvents(): void {
    // The `window-all-closed` override is registered globally in main.ts so it
    // applies in both GUI and headless modes (see the crash-loop note there).

    // macOS: re-show the window when the dock icon is clicked.
    app.on('activate', () => {
      this.windowManager.show();
    });

    // A second launch should focus the existing window, not spawn a new one.
    app.on('second-instance', (_event, argv) => {
      // An automatic launch of an already running app must stay unobtrusive.
      if (app.isReady() && !argv.includes(AUTOSTART_ARG)) {
        this.windowManager.show();
      }
    });
  }
}
