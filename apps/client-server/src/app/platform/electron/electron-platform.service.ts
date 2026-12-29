import { Injectable } from '@nestjs/common';
import { SettingsRepository } from '@postybirb/database';
import { PlatformService } from '@postybirb/platform';
import { SettingsConstants } from '@postybirb/types';
import { ElectronAppService } from './electron-app.service';
import { ElectronBrowserService } from './electron-browser.service';
import { ElectronHttpService } from './electron-http.service';
import { ElectronNetworkService } from './electron-network.service';
import { ElectronNotificationService } from './electron-notification.service';
import { ElectronProcessService } from './electron-process.service';
import { ElectronSessionService } from './electron-session.service';

/**
 * Aggregates the Electron-backed platform capability implementations into
 * the single {@link PlatformService} facade exposed via Nest DI.
 */
@Injectable()
export class ElectronPlatformService extends PlatformService {
  constructor() {
    super();
    // Read through the repository: depending on SettingsService here would be
    // circular, as SettingsService depends on PlatformService.
    // and ignoring circular by using forwardRef would require rewriting 
    // SharpInstanceManager and anything that uses plaftorm
    // in the constructor and not in the onModuleInit
    const settingsRepository = new SettingsRepository();
    this.http = new ElectronHttpService(async () => {
      const settings = await settingsRepository.findOne({
        where: (setting, { eq }) =>
          eq(setting.profile, SettingsConstants.DEFAULT_PROFILE_NAME),
      });
      return (
        settings?.settings.cloudflareChallenge?.openBrowserWindow ??
        SettingsConstants.DEFAULT_SETTINGS.cloudflareChallenge
          ?.openBrowserWindow ??
        false
      );
    });
  }

  readonly app = new ElectronAppService();

  readonly session = new ElectronSessionService();

  readonly browser = new ElectronBrowserService();

  readonly notification = new ElectronNotificationService();

  readonly network = new ElectronNetworkService();

  readonly http: ElectronHttpService;

  readonly process = new ElectronProcessService();
}
