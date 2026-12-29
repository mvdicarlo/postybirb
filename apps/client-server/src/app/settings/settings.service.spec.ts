import { UpdateSettingsDto } from '@postybirb/types';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { clearDatabase } from '@postybirb/database';
import { StartupOptionsManager } from '@postybirb/utils/common';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  EntityUpdatedEvent,
  getEntityCrudEventNames,
} from '../common/events/entity-crud.events';
import { createNoopPlatformContext } from '../platform/testing/noop-platform-context';
import { noopPlatformProvider } from '../platform/testing/noop-platform-providers';

import { SETTINGS_EVENT_PREFIX } from './settings.events';
import { SettingsService } from './settings.service';

describe('SettingsService', () => {
  let service: SettingsService;
  let module: TestingModule;
  const emit = jest.fn();
  const eventNames = getEntityCrudEventNames(SETTINGS_EVENT_PREFIX);

  beforeEach(async () => {
    clearDatabase();
    emit.mockClear();
    module = await Test.createTestingModule({
      providers: [
        SettingsService,
        noopPlatformProvider,
        { provide: EventEmitter2, useValue: { emit } },
      ],
    }).compile();

    service = module.get<SettingsService>(SettingsService);
    await service.onModuleInit();
  });

  afterAll(async () => {
    await module.close();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should update entities and emit an updated event', async () => {
    const groups = await service.findAll();
    expect(groups).toHaveLength(1);

    const record = groups[0];

    const updateDto = new UpdateSettingsDto();
    updateDto.settings = {
      desktopNotifications: {
        enabled: true,
        showOnDirectoryWatcherError: true,
        showOnDirectoryWatcherSuccess: true,
        showOnPostError: true,
        showOnPostSuccess: true,
      },
      tagSearchProvider: {
        id: undefined,
        showWikiInHelpOnHover: false,
      },
      hiddenWebsites: ['test'],
      allowAd: true,
      queuePaused: false,
    };
    const updated = await service.update(record.id, updateDto);
    const updatedRec = await service.findByIdOrThrow(record.id);
    expect(updatedRec.settings).toEqual(updateDto.settings);
    expect(emit).toHaveBeenCalledWith(eventNames.updated, [
      new EntityUpdatedEvent(updated.toDTO()),
    ]);
  });
});

describe('SettingsService app folder validation', () => {
  let root: string;
  let service: SettingsService;

  const dir = (name: string) => {
    const full = path.join(root, name);
    fs.mkdirSync(full, { recursive: true });
    return full;
  };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'app-data-'));
    const install = dir('programs/PostyBirb/bin/a/b');
    const temp = dir('temp');
    const platform = createNoopPlatformContext();
    jest
      .spyOn(platform.app, 'getPath')
      .mockImplementation((name) =>
        name === 'exe' ? path.join(install, 'PostyBirb') : temp,
      );
    service = new SettingsService(new EventEmitter2(), platform);
    jest.spyOn(StartupOptionsManager, 'set').mockImplementation(jest.fn());
    jest.spyOn(StartupOptionsManager, 'get').mockImplementation(jest.fn());
  });

  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const save = (appDataPath: string) =>
    service.updateStartupSettings({ appDataPath });

  const installDir = () =>
    process.platform === 'darwin'
      ? 'programs/PostyBirb/bin'
      : 'programs/PostyBirb/bin/a/b';

  it('accepts a regular folder and a parent of the install folder', () => {
    expect(() => save(dir('data'))).not.toThrow();
    expect(() => save(dir('programs'))).not.toThrow();
  });

  it('rejects the install folder and its subfolders', () => {
    for (const target of [installDir(), `${installDir()}/data`]) {
      expect(() => save(dir(target))).toThrow(/install/);
    }
  });

  it('rejects temp, relative and missing folders', () => {
    expect(() => save(dir('temp/x'))).toThrow(/temporary/);
    for (const target of ['', 'data', path.join(root, 'missing')]) {
      expect(() => save(target)).toThrow(/exist/);
    }
  });
});
