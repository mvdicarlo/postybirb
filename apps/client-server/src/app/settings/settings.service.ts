import { BadRequestException, Injectable, OnModuleInit } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Settings, SettingsRepository } from '@postybirb/database';
import { PlatformService } from '@postybirb/platform';
import {
  EntityId,
  SettingsConstants,
  UpdateSettingsDto,
} from '@postybirb/types';

import {
  isLinux,
  StartupOptions,
  StartupOptionsManager,
} from '@postybirb/utils/common';
import { eq } from 'drizzle-orm';
import fs from 'fs';
import path from 'path';
import { PostyBirbService } from '../common/service/postybirb-service';

import { SETTINGS_EVENT_PREFIX } from './settings.events';

@Injectable()
export class SettingsService
  extends PostyBirbService<SettingsRepository>
  implements OnModuleInit
{
  constructor(
    eventEmitter: EventEmitter2,
    private readonly platform: PlatformService,
  ) {
    super(new SettingsRepository());
    this.configureCrudEvents(SETTINGS_EVENT_PREFIX, eventEmitter);
  }

  /**
   * Initializes default settings if required.
   * Also updates existing settings with any new default fields that might be missing.
   * Heavy merge operations are deferred to avoid blocking application startup.
   */
  async onModuleInit() {
    const defaultSettingsCount = await this.repository.count(
      eq(this.table.profile, SettingsConstants.DEFAULT_PROFILE_NAME),
    );

    if (!defaultSettingsCount) {
      this.createDefaultSettings();
    } else {
      // Defer the settings merge check to avoid blocking startup
      setImmediate(async () => {
        // Get existing default settings
        const existingSettings = await this.getDefaultSettings();
        if (existingSettings) {
          // Check if there are any missing fields compared to the current default settings
          const currentDefaults = SettingsConstants.DEFAULT_SETTINGS;
          let hasChanges = false;
          const updatedSettings = { ...existingSettings.settings };

          // Recursively merge missing fields
          const mergeObjects = (
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            target: any,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            source: any,
            objectPath = '',
          ): boolean => {
            let changed = false;

            Object.keys(source).forEach((key) => {
              const fullPath = objectPath ? `${objectPath}.${key}` : key;

              // If key doesn't exist in target, add it
              if (!(key in target)) {
                // eslint-disable-next-line no-param-reassign
                target[key] = source[key];
                this.logger.debug(`Added missing setting: ${fullPath}`);
                changed = true;
              }
              // If both are objects, recursively merge
              else if (
                typeof source[key] === 'object' &&
                source[key] !== null &&
                typeof target[key] === 'object' &&
                target[key] !== null &&
                !Array.isArray(source[key]) &&
                !Array.isArray(target[key])
              ) {
                const nestedChanged = mergeObjects(
                  target[key],
                  source[key],
                  fullPath,
                );
                if (nestedChanged) changed = true;
              }
            });

            return changed;
          };

          hasChanges = mergeObjects(updatedSettings, currentDefaults);

          // Update database if there were changes
          if (hasChanges) {
            this.logger.debug('Updating default settings with missing fields');
            const updated = await this.repository.update(existingSettings.id, {
              settings: updatedSettings,
            });
            this.publishUpdated(updated.toDTO());
          }
        }
      });
    }
  }

  // Not sure if we'll ever need this
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  create(createDto: unknown): Promise<Settings> {
    throw new Error('Method not implemented.');
  }

  /**
   * Creates the default settings record.
   */
  private createDefaultSettings() {
    this.repository
      .insert({
        profile: SettingsConstants.DEFAULT_PROFILE_NAME,
        settings: SettingsConstants.DEFAULT_SETTINGS,
      })
      .then((entity) => {
        this.logger.withMetadata(entity).debug('Default settings created');
        this.publishCreated(entity.toDTO());
      })
      .catch((err: Error) => {
        this.logger.withError(err).error('Unable to create default settings');
      });
  }

  /**
   * Gets the startup settings.
   */
  public getStartupSettings() {
    return StartupOptionsManager.get();
  }

  /**
   * Gets the default settings.
   */
  public getDefaultSettings() {
    return this.repository.findOne({
      where: (setting, { eq: equals }) =>
        equals(setting.profile, SettingsConstants.DEFAULT_PROFILE_NAME),
    }) as Promise<Settings>;
  }

  /**
   * Updates app startup settings.
   */
  public updateStartupSettings(startUpOptions: Partial<StartupOptions>) {
    if (startUpOptions.appDataPath !== undefined) {
      // eslint-disable-next-line no-param-reassign
      startUpOptions.appDataPath = startUpOptions.appDataPath.trim();
      this.assertSafeAppDataPath(startUpOptions.appDataPath);
    }

    if (isLinux() && startUpOptions.startAppOnSystemStartup) {
      // eslint-disable-next-line no-param-reassign
      startUpOptions.startAppOnSystemStartup = false;
      this.logger.warn('Startup on system startup is not supported on Linux');
      throw new BadRequestException(
        'Startup on system startup is not supported on Linux',
      );
    }

    if (startUpOptions.port) {
      // eslint-disable-next-line no-param-reassign
      startUpOptions.port = startUpOptions.port.trim();
      const port = parseInt(startUpOptions.port, 10);
      if (Number.isNaN(port) || port < 1024 || port > 65535) {
        throw new BadRequestException('Invalid port');
      }
    }

    StartupOptionsManager.set({ ...startUpOptions });
    return StartupOptionsManager.get();
  }

  private isInside(parent: string, child: string): boolean {
    /** fs.realpathSync.native resolves links and Windows short names so that paths compare reliably. */
    const relative = path.relative(
      fs.realpathSync.native(parent),
      fs.realpathSync.native(child),
    );
    return !path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..';
  }

  private getInstallDirectory(): string {
    const exe = this.platform.app.getPath('exe');
    if (!exe) return '';
    const directory = path.dirname(exe);
    // macOS: Foo.app/Contents/MacOS -> Foo.app
    return process.platform === 'darwin'
      ? path.resolve(directory, '../..')
      : directory;
  }

  /**
   * Rejects data folders which would lose data or cannot be written to.
   * The install folder is removed on every update and uninstall.
   */
  private assertSafeAppDataPath(target: string): void {
    if (!path.isAbsolute(target) || !fs.existsSync(target)) {
      throw new BadRequestException('App folder does not exist');
    }

    const installDirectory = this.getInstallDirectory();
    if (installDirectory && this.isInside(installDirectory, target)) {
      throw new BadRequestException(
        'App folder cannot be inside the PostyBirb install folder becase updates delete it',
      );
    }

    const tempDirectory = this.platform.app.getPath('temp');
    if (tempDirectory && this.isInside(tempDirectory, target)) {
      throw new BadRequestException(
        'App folder cannot be inside the temporary folder becase the system empties it',
      );
    }

    try {
      fs.rmdirSync(fs.mkdtempSync(path.join(target, '.write-test-')));
    } catch {
      throw new BadRequestException('App folder is not writable');
    }
  }

  /**
   * Updates settings.
   *
   * @param {string} id
   * @param {UpdateSettingsDto} updateSettingsDto
   * @return {*}
   */
  async update(id: EntityId, updateSettingsDto: UpdateSettingsDto) {
    this.logger
      .withMetadata(updateSettingsDto)
      .info(`Updating Settings '${id}'`);

    const entity = await this.repository.update(id, updateSettingsDto);
    this.publishUpdated(entity.toDTO());
    return entity;
  }

  /**
   * Tests remote connection to a PostyBirb host.
   *
   * @param {string} hostUrl
   * @param {string} password
   * @return {Promise<{ success: boolean; message: string }>
   */
  async testRemoteConnection(
    hostUrl: string,
    password: string,
  ): Promise<{ success: boolean; message: string }> {
    try {
      if (!hostUrl || !password) {
        return {
          success: false,
          message: 'Host URL and password are required',
        };
      }

      // Clean up the URL
      const cleanUrl = hostUrl.trim().replace(/\/$/, '');
      const testUrl = `${cleanUrl}/api/remote/ping/${encodeURIComponent(password)}`;

      this.logger.debug(`Testing remote connection to: ${cleanUrl}`);

      const response = await fetch(testUrl, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
        // Set a reasonable timeout
        signal: AbortSignal.timeout(10000), // 10 seconds
      });

      if (response.ok) {
        const result = await response.json();
        if (result === true) {
          return {
            success: true,
            message:
              'Connection successful! Host is reachable and password is correct.',
          };
        }
      }

      // Handle different HTTP status codes
      switch (response.status) {
        case 401:
          return {
            success: false,
            message: 'Authentication failed. Please check your password.',
          };
        case 404:
          return {
            success: false,
            message: 'Host not found. Please check the URL.',
          };
        case 500:
          return {
            success: false,
            message:
              'Host server error. The remote host may not be configured properly.',
          };
        default:
          return {
            success: false,
            message: `Connection failed with status ${response.status}`,
          };
      }
    } catch (error) {
      this.logger.withError(error).error('Remote connection test failed');

      if (error instanceof TypeError && error.message.includes('fetch')) {
        return {
          success: false,
          message:
            'Network error. Please check the host URL and ensure the host is running.',
        };
      }

      if (error instanceof Error && error.name === 'AbortError') {
        return {
          success: false,
          message: 'Connection timeout. The host may be unreachable.',
        };
      }

      return {
        success: false,
        message: `Connection test failed: ${(error as Error).message}`,
      };
    }
  }
}
