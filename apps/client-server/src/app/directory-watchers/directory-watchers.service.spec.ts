import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import {
  clearDatabase,
  DirectoryWatcher,
  DirectoryWatcherFileSchema,
  DirectoryWatcherSchema,
  EntityNotFoundError,
  getDatabase,
  SubmissionSchema,
} from '@postybirb/database';
import {
  CreateDirectoryWatcherDto,
  DirectoryWatcherImportAction,
  SubmissionType,
} from '@postybirb/types';
import { createHash } from 'crypto';
import { eq } from 'drizzle-orm';
import { readFileSync } from 'fs';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { AccountService } from '../account/account.service';
import { getEntityCrudEventNames } from '../common/events/entity-crud.events';
import { NotificationsModule } from '../notifications/notifications.module';
import { NotificationsService } from '../notifications/notifications.service';
import { TestPlatformModule } from '../platform/testing/test-platform.module';
import { SubmissionService } from '../submission/services/submission.service';
import { SubmissionModule } from '../submission/submission.module';
import { DIRECTORY_WATCHER_EVENT_PREFIX } from './directory-watcher.events';
import { DirectoryWatchersService } from './directory-watchers.service';

describe('DirectoryWatchersService', () => {
  let service: DirectoryWatchersService;
  let submissionService: SubmissionService;
  let notificationService: NotificationsService;
  let module: TestingModule;
  let root: string;

  const image = readFileSync(
    join(__dirname, '../../test-files/png_no_alpha.png'),
  );
  const otherImage = readFileSync(
    join(__dirname, '../../test-files/png_with_alpha.png'),
  );
  const hash = (bytes: Buffer) =>
    createHash('sha256').update(bytes).digest('hex');
  const notify = jest.fn();
  const emit = jest.fn();
  const fs = jest.requireActual<typeof import('fs/promises')>('fs/promises');

  beforeEach(async () => {
    clearDatabase();
    notify.mockReset();
    emit.mockClear();
    root = await mkdtemp(join(tmpdir(), 'postybirb-watcher-'));
    module = await Test.createTestingModule({
      imports: [
        EventEmitterModule.forRoot(),
        TestPlatformModule,
        SubmissionModule,
        NotificationsModule,
      ],
      providers: [
        DirectoryWatchersService,
        { provide: EventEmitter2, useValue: { emit } },
      ],
    }).compile();
    service = module.get(DirectoryWatchersService);
    submissionService = module.get(SubmissionService);
    notificationService = module.get(NotificationsService);
    jest.spyOn(notificationService, 'create').mockImplementation(notify);
    await module.get(AccountService).onModuleInit();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await module.close();
    await rm(root, { recursive: true, force: true });
  });

  const createWatcher = (settings: Partial<CreateDirectoryWatcherDto> = {}) =>
    service.create({
      path: root,
      importAction: DirectoryWatcherImportAction.NEW_SUBMISSION,
      ...settings,
    });
  const scan = (watcher: DirectoryWatcher) =>
    service['scanWatcher'](watcher.id);
  const markBackfillPending = (watcher: DirectoryWatcher, path: string) =>
    getDatabase()
      .update(DirectoryWatcherSchema)
      .set({ legacyBackfillPath: path })
      .where(eq(DirectoryWatcherSchema.id, watcher.id))
      .run();
  const history = (watcher: DirectoryWatcher) =>
    getDatabase()
      .query.DirectoryWatcherFileSchema.findMany({
        where: (file, operators) => operators.eq(file.watcherId, watcher.id),
        orderBy: (file, operators) => operators.asc(file.fileName),
      })
      .sync();
  const submissionRows = () =>
    getDatabase().select().from(SubmissionSchema).all();

  it('saves settings and publishes them without creating folders', async () => {
    const watcher = await createWatcher({ path: undefined });
    expect(watcher.toDTO()).toMatchObject({
      path: null,
      allowList: ['png', 'jpeg', 'jpg', 'gif'],
      folderExcludeList: ['processing', 'completed', 'failed'],
      importDuplicateFiles: false,
      includeSubfolders: false,
    });
    const updated = await service.update(watcher.id, {
      path: root,
      allowList: [],
      importDuplicateFiles: true,
      includeSubfolders: true,
      folderAllowList: ['exports'],
      folderExcludeList: ['exports/drafts'],
    });
    expect(emit).toHaveBeenCalledWith(
      getEntityCrudEventNames(DIRECTORY_WATCHER_EVENT_PREFIX).updated,
      [expect.objectContaining({ entity: updated.toDTO() })],
    );
    const reloaded = await service.findByIdOrThrow(watcher.id);
    expect(reloaded.toDTO()).toEqual(updated.toDTO());
    expect(await readdir(root)).toEqual([]);

    await writeFile(join(root, 'ignored.png'), image);
    await scan(reloaded);
    expect(history(watcher)).toEqual([]);
    expect(notify).not.toHaveBeenCalled();
    await expect(
      service.update(watcher.id, { path: join(root, 'missing') }),
    ).rejects.toThrow('does not exist');
  });

  it('imports in place and remembers exact paths and hashes across service instances and path edits', async () => {
    const originalPath = join(root, 'image.PNG');
    await writeFile(originalPath, image);
    await writeFile(join(root, 'ignore.txt'), 'not an allowed extension');
    const watcher = await createWatcher();
    await scan(watcher);
    expect(history(watcher)).toMatchObject([
      {
        fileName: 'image.PNG',
        fileHash: hash(image),
        fileLastModified: (await stat(originalPath)).mtimeMs,
      },
    ]);
    expect(await readFile(originalPath)).toEqual(image);
    expect((await readdir(root)).sort()).toEqual(['ignore.txt', 'image.PNG']);

    await writeFile(join(root, 'image (1).png'), image);
    await writeFile(originalPath, otherImage);
    const restarted = new DirectoryWatchersService(
      submissionService,
      notificationService,
      module.get(EventEmitter2),
    );
    await restarted['scanWatcher'](watcher.id);
    expect(submissionRows()).toHaveLength(1);
    expect(notify).toHaveBeenCalledTimes(1);

    const movedRoot = join(root, 'new-root');
    await mkdir(movedRoot);
    await writeFile(join(movedRoot, 'image.PNG'), otherImage);
    await writeFile(join(movedRoot, 'image (1).png'), image);
    const updated = await service.update(watcher.id, {
      path: movedRoot,
      importDuplicateFiles: true,
    });
    await scan(updated);
    await scan(updated);
    expect(history(updated).map(({ fileName }) => fileName)).toEqual([
      'image (1).png',
      'image.PNG',
    ]);
    expect(submissionRows()).toHaveLength(2);

    const second = await createWatcher({ path: movedRoot });
    await scan(second);
    expect(history(second)).toHaveLength(2);
  });

  it('keeps the imported submission ID in history after the submission is deleted', async () => {
    await writeFile(join(root, 'import.png'), image);
    const watcher = await createWatcher();
    await scan(watcher);

    const [submission] = submissionRows();
    expect(submission).toBeDefined();
    expect(history(watcher)).toMatchObject([{ submissionId: submission.id }]);

    await submissionService.remove(submission.id);
    await scan(watcher);
    expect(submissionRows()).toEqual([]);
    expect(history(watcher)).toMatchObject([{ submissionId: submission.id }]);
  });

  it('forgets one or all files only for the chosen watcher without deleting the files or submissions', async () => {
    await writeFile(join(root, 'first.png'), image);
    await writeFile(join(root, 'second.png'), otherImage);
    const watcher = await createWatcher();
    const otherWatcher = await createWatcher();
    await scan(watcher);
    await scan(otherWatcher);

    const [first, second] = history(watcher);
    const otherHistory = history(otherWatcher);
    const submissions = submissionRows();
    expect(() =>
      service.forgetImportedFile(watcher.id, otherHistory[0].id),
    ).toThrow(NotFoundException);
    expect(history(watcher)).toEqual([first, second]);

    service.forgetImportedFile(watcher.id, first.id);
    expect(history(watcher)).toEqual([second]);
    expect(submissionRows()).toEqual(submissions);
    expect(await readFile(join(root, first.fileName))).toEqual(image);

    await scan(watcher);
    expect(history(watcher)).toEqual([
      expect.objectContaining({ fileName: first.fileName }),
      second,
    ]);
    expect(submissionRows()).toHaveLength(submissions.length + 1);

    const beforeClear = submissionRows();
    service.forgetAllImportedFiles(watcher.id);
    expect(service.listImportedFiles(watcher.id, 1)).toEqual({
      files: [],
      page: 1,
      totalPages: 1,
    });
    expect(history(otherWatcher)).toEqual(otherHistory);
    expect(submissionRows()).toEqual(beforeClear);
    expect((await readdir(root)).sort()).toEqual(['first.png', 'second.png']);
  });

  it('allows viewing history but not forgetting it while the old archive check is pending', async () => {
    const watcher = await createWatcher();
    markBackfillPending(watcher, root);
    getDatabase()
      .insert(DirectoryWatcherFileSchema)
      .values({
        watcherId: watcher.id,
        fileName: 'old.png',
        fileLastModified: 0,
        fileHash: hash(image),
      })
      .run();

    const { files } = service.listImportedFiles(watcher.id, 1);
    expect(files).toEqual([{ id: expect.any(String), fileName: 'old.png' }]);
    expect(() => service.forgetImportedFile(watcher.id, files[0].id)).toThrow(
      ConflictException,
    );
    expect(() => service.forgetAllImportedFiles(watcher.id)).toThrow(
      ConflictException,
    );
    expect(service.listImportedFiles(watcher.id, 1).files).toEqual(files);
    expect(() => service.listImportedFiles(watcher.id, 0)).toThrow(
      BadRequestException,
    );
    expect(() => service.listImportedFiles('unknown', 1)).toThrow(
      EntityNotFoundError,
    );

    await service.skipLegacyBackfill(watcher.id);
    service.forgetImportedFile(watcher.id, files[0].id);
    expect(history(watcher)).toEqual([]);
  });

  it('does not reopen unchanged duplicate files but imports them when changed or allowed', async () => {
    const watcher = await createWatcher();
    await writeFile(join(root, 'original.png'), image);
    await scan(watcher);

    const changedCopy = join(root, 'changed.png');
    const unchangedCopy = join(root, 'unchanged.png');
    await writeFile(changedCopy, image);
    await writeFile(unchangedCopy, image);
    const opens = jest.spyOn(fs, 'open');
    await scan(watcher);
    expect(opens).toHaveBeenCalledTimes(2);
    opens.mockClear();

    await scan(watcher);
    expect(opens).not.toHaveBeenCalled();
    expect(history(watcher).map(({ fileName }) => fileName)).toEqual([
      'original.png',
    ]);
    expect(notify).toHaveBeenCalledTimes(1);

    await writeFile(changedCopy, otherImage);
    await scan(watcher);
    expect(opens.mock.calls.map(([path]) => path)).toEqual([changedCopy]);
    expect(history(watcher).map(({ fileName }) => fileName)).toEqual([
      'changed.png',
      'original.png',
    ]);
    await rm(join(root, 'original.png'));
    const otherWatcher = await createWatcher();
    await scan(otherWatcher);
    expect(history(otherWatcher).map(({ fileName }) => fileName)).toEqual([
      'changed.png',
      'unchanged.png',
    ]);
    opens.mockClear();

    await service.update(watcher.id, { importDuplicateFiles: true });
    await scan(watcher);
    expect(opens.mock.calls.map(([path]) => path)).toEqual([unchangedCopy]);
    expect(history(watcher).map(({ fileName }) => fileName)).toEqual([
      'changed.png',
      'original.png',
      'unchanged.png',
    ]);
  });

  it('stops starting imports with old rules when watcher settings are saved mid-scan', async () => {
    await writeFile(join(root, 'first.png'), image);
    await writeFile(join(root, 'second.png'), otherImage);
    const watcher = await createWatcher();
    const create = submissionService.create.bind(submissionService);
    const imports = jest
      .spyOn(submissionService, 'create')
      .mockImplementationOnce(async (dto, file, context) => {
        const submission = await create(dto, file, context);
        await service.update(watcher.id, { allowList: [] });
        return submission;
      });

    await scan(watcher);
    await scan(watcher);
    expect(imports).toHaveBeenCalledTimes(1);
    expect(history(watcher)).toHaveLength(1);
    expect(submissionRows()).toHaveLength(1);
  });

  it('does not start an import if the rules change while reading its file', async () => {
    await writeFile(join(root, 'pending.png'), image);
    const watcher = await createWatcher();
    const openFile = fs.open;
    jest.spyOn(fs, 'open').mockImplementationOnce(async (path, flags, mode) => {
      await service.update(watcher.id, { allowList: [] });
      return openFile(path, flags, mode);
    });

    await scan(watcher);

    expect(history(watcher)).toEqual([]);
    expect(submissionRows()).toEqual([]);
  });

  it('stops an active scan when its watcher is deleted during a file read', async () => {
    await writeFile(join(root, 'first.png'), image);
    await writeFile(join(root, 'second.png'), otherImage);
    const watcher = await createWatcher();
    const openFile = fs.open;
    const opens = jest
      .spyOn(fs, 'open')
      .mockImplementationOnce(async (path, flags, mode) => {
        await service.remove(watcher.id);
        return openFile(path, flags, mode);
      });
    const imports = jest.spyOn(submissionService, 'create');

    await scan(watcher);

    expect(opens).toHaveBeenCalledTimes(1);
    expect(imports).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(await service.findById(watcher.id)).toBeNull();
  });

  it('previews and imports only root files and in-scope subtrees without following symlinks', async () => {
    const names = [
      'root.png',
      'exports/not-allowed.png',
      'exports/art/same.png',
      'exports/art/deep/same.png',
      'exports/art/drafts/skipped.png',
      'exports/artwork/not-allowed.png',
      'completed/old.png',
    ];
    for (const name of names) {
      const file = join(root, name);
      await mkdir(join(file, '..'), { recursive: true });
      await writeFile(file, image);
    }
    if (process.platform !== 'win32') {
      await symlink(join(root, 'completed'), join(root, 'linked-directory'));
      await symlink(join(root, 'root.png'), join(root, 'linked-file.png'));
    }

    expect(await service.checkPath(root)).toEqual({
      valid: true,
      count: 1,
      files: ['root.png'],
      unreadableFolders: [],
    });
    expect(
      (await service.checkPath(root, { includeSubfolders: true })).files.sort(),
    ).toEqual(names.filter((name) => name !== 'completed/old.png').sort());

    const settings = {
      includeSubfolders: true,
      importDuplicateFiles: true,
      folderAllowList: ['exports/art', 'exports/art/drafts'],
      folderExcludeList: ['exports/art/drafts'],
    };
    const expected = [
      'exports/art/deep/same.png',
      'exports/art/same.png',
      'root.png',
    ];
    const preview = await service.checkPath(root, settings);
    expect(preview).toMatchObject({ valid: true, count: 3 });
    expect(preview.files.sort()).toEqual(expected);
    const watcher = await createWatcher(settings);
    await scan(watcher);
    expect(history(watcher).map(({ fileName }) => fileName)).toEqual(expected);
    expect(submissionRows()).toHaveLength(3);
  });

  it('previews readable files even when one eligible descendant cannot be listed', async () => {
    const unavailable = join(root, 'unavailable');
    const readable = join(root, 'readable');
    await mkdir(unavailable);
    await mkdir(readable);
    await writeFile(join(readable, 'example.png'), image);
    const readDirectory = fs.readdir;
    jest
      .spyOn(fs, 'readdir')
      .mockImplementation((path, options) =>
        path === unavailable
          ? Promise.reject(
              Object.assign(new Error('Permission denied'), { code: 'EACCES' }),
            )
          : readDirectory(path, options),
      );

    expect(await service.checkPath(root, { includeSubfolders: true })).toEqual({
      valid: true,
      count: 1,
      files: ['readable/example.png'],
      unreadableFolders: ['unavailable'],
    });
    expect(
      await service.checkPath(unavailable, { includeSubfolders: true }),
    ).toMatchObject({
      valid: false,
      count: 0,
      unreadableFolders: [],
    });
  });

  it('ignores an overlong exclusion without dropping readable siblings or other exclusions', async () => {
    await mkdir(join(root, 'art'));
    await mkdir(join(root, 'drafts'));
    await writeFile(join(root, 'art', 'keep.png'), image);
    await writeFile(join(root, 'drafts', 'skip.png'), otherImage);
    const overlong = 'a'.repeat(256);
    const invalidAlias = join(root, overlong);
    const invalidName = Object.assign(new Error('Name too long'), {
      code: 'ENAMETOOLONG',
    });
    const getStats = fs.lstat;
    jest
      .spyOn(fs, 'lstat')
      .mockImplementation((path, options) =>
        path === invalidAlias
          ? Promise.reject(invalidName)
          : getStats(path, options),
      );
    const settings = {
      includeSubfolders: true,
      folderExcludeList: [overlong, 'drafts'],
    };

    expect(await service.checkPath(root, settings)).toEqual({
      valid: true,
      count: 1,
      files: ['art/keep.png'],
      unreadableFolders: [],
    });
    const watcher = await createWatcher(settings);
    await scan(watcher);
    expect(history(watcher).map(({ fileName }) => fileName)).toEqual([
      'art/keep.png',
    ]);
  });

  it.each([false, true])(
    'resolves folder rules with case sensitivity set to %s',
    async (caseSensitive) => {
      // Some case-insensitive volumes equate uppercase sigma and final sigma.
      const storedName = '\u03a3';
      const ruleName = '\u03c2';
      await mkdir(join(root, 'Exports', storedName, 'Drafts'), {
        recursive: true,
      });
      await mkdir(join(root, 'Failed'));
      await writeFile(join(root, 'Exports', storedName, 'keep.png'), image);
      await writeFile(
        join(root, 'Exports', storedName, 'Drafts', 'draft.png'),
        image,
      );
      await writeFile(join(root, 'Failed', 'archive.png'), image);
      const caseAliases = new Map([
        [join(root, 'exports'), join(root, 'Exports')],
        [join(root, 'Exports', ruleName), join(root, 'Exports', storedName)],
        [
          join(root, 'Exports', storedName, 'drafts'),
          join(root, 'Exports', storedName, 'Drafts'),
        ],
        [join(root, 'failed'), join(root, 'Failed')],
      ]);
      const getStats = fs.lstat;
      jest.spyOn(fs, 'lstat').mockImplementation((path, options) => {
        const canonical = caseAliases.get(String(path));
        if (canonical && caseSensitive) {
          return Promise.reject(
            Object.assign(new Error('No such folder'), { code: 'ENOENT' }),
          );
        }
        return getStats(canonical ?? path, options);
      });

      const preview = await service.checkPath(root, {
        includeSubfolders: true,
        folderAllowList: [`exports/${ruleName}`],
        folderExcludeList: [`exports/${ruleName}/drafts`],
      });
      expect(preview.files).toEqual(
        caseSensitive ? [] : [`Exports/${storedName}/keep.png`],
      );
      const defaultPreview = await service.checkPath(root, {
        includeSubfolders: true,
      });
      expect(defaultPreview.files.includes('Failed/archive.png')).toBe(
        caseSensitive,
      );
    },
  );

  it('retries legacy backfill before new imports, retaining all completed names and not modifying the archive', async () => {
    const legacyRoot = join(root, 'original');
    const completed = join(legacyRoot, 'completed');
    await writeFile(join(root, 'archived-copy.png'), image);
    const watcher = await createWatcher();
    markBackfillPending(watcher, legacyRoot);
    await scan(watcher);
    await scan(watcher);
    expect(history(watcher)).toEqual([]);
    expect(submissionRows()).toEqual([]);
    expect(notify).toHaveBeenCalledTimes(1);

    await mkdir(completed, { recursive: true });
    await writeFile(join(completed, 'archive.psd'), image);
    await writeFile(join(completed, 'other-name.png'), image);
    await mkdir(join(legacyRoot, 'failed'));
    await writeFile(join(legacyRoot, 'failed', 'not-imported.png'), otherImage);
    await scan(watcher);
    await scan(watcher);
    expect(history(watcher)).toMatchObject([
      {
        fileName: 'archive.psd',
        fileLastModified: (await stat(join(completed, 'archive.psd'))).mtimeMs,
        fileHash: hash(image),
        submissionId: null,
      },
      { fileName: 'other-name.png', fileHash: hash(image), submissionId: null },
    ]);
    expect(submissionRows()).toEqual([]);
    expect((await readdir(completed)).sort()).toEqual([
      'archive.psd',
      'other-name.png',
    ]);
    expect(await readFile(join(root, 'archived-copy.png'))).toEqual(image);
    expect(
      (await service.findByIdOrThrow(watcher.id)).toDTO()
        .hasPendingLegacyBackfill,
    ).toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('resumes a repointed watcher after skipping an unavailable archive without deleting history', async () => {
    const legacyRoot = join(root, 'old-root');
    const newRoot = join(root, 'new-root');
    await mkdir(legacyRoot);
    await mkdir(newRoot);
    await writeFile(join(newRoot, 'new.png'), image);
    const watcher = await createWatcher({ path: legacyRoot });
    markBackfillPending(watcher, legacyRoot);
    getDatabase()
      .insert(DirectoryWatcherFileSchema)
      .values({
        watcherId: watcher.id,
        fileName: 'already-recorded.png',
        fileLastModified: 0,
        fileHash: hash(otherImage),
      })
      .run();
    await rm(legacyRoot, { recursive: true });
    const repointed = await service.update(watcher.id, { path: newRoot });
    expect(repointed.toDTO().hasPendingLegacyBackfill).toBe(true);
    await scan(repointed);
    expect(submissionRows()).toEqual([]);

    const skipped = await service.skipLegacyBackfill(watcher.id);
    expect(skipped.toDTO().hasPendingLegacyBackfill).toBe(false);
    expect(emit).toHaveBeenCalledWith(
      getEntityCrudEventNames(DIRECTORY_WATCHER_EVENT_PREFIX).updated,
      [expect.objectContaining({ entity: skipped.toDTO() })],
    );
    await scan(skipped);
    expect(history(watcher).map(({ fileName }) => fileName)).toEqual([
      'already-recorded.png',
      'new.png',
    ]);
    expect(submissionRows()).toHaveLength(1);
  });

  it('retries a broken legacy archive link and backfills the target once it is readable', async () => {
    const watched = join(root, 'drop');
    const target = join(root, 'archive');
    const completed = join(watched, 'completed');
    await mkdir(watched);
    await mkdir(target);
    await symlink(
      target,
      completed,
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    await rm(target, { recursive: true });
    await writeFile(join(watched, 'new.png'), otherImage);
    const watcher = await createWatcher({
      path: watched,
      includeSubfolders: true,
      folderExcludeList: [],
      importDuplicateFiles: true,
    });
    markBackfillPending(watcher, watched);

    await scan(watcher);
    expect(
      (await service.findByIdOrThrow(watcher.id)).toDTO()
        .hasPendingLegacyBackfill,
    ).toBe(true);
    expect(submissionRows()).toEqual([]);

    await mkdir(target);
    await writeFile(join(target, 'legacy.png'), image);
    await scan(watcher);

    expect(
      (await service.findByIdOrThrow(watcher.id)).toDTO()
        .hasPendingLegacyBackfill,
    ).toBe(false);
    expect(history(watcher)).toMatchObject([
      { fileName: 'legacy.png', fileHash: hash(image), submissionId: null },
      { fileName: 'new.png', submissionId: expect.any(String) },
    ]);
    expect(submissionRows()).toHaveLength(1);
    expect(await readFile(join(target, 'legacy.png'))).toEqual(image);
  });

  it('rolls back both history and the submission when initialization fails and retries successfully with the template', async () => {
    await writeFile(join(root, 'retry.png'), image);
    const template = await submissionService.create({
      name: 'Example',
      type: SubmissionType.FILE,
      isTemplate: true,
    });
    const applyTemplate = jest.spyOn(
      submissionService,
      'applyOverridingTemplate',
    );
    const watcher = await createWatcher();
    const configured = await service.update(watcher.id, {
      templateId: template.id,
    });
    const sqlite = getDatabase().$client;
    sqlite.exec(`
      CREATE TRIGGER force_failed_import BEFORE UPDATE OF isInitialized ON submission
      WHEN NEW.isInitialized = 1
      BEGIN SELECT RAISE(ABORT, 'test initialization failure'); END
    `);
    await scan(configured);
    await scan(configured);
    expect(history(watcher)).toEqual([]);
    expect(submissionRows().map(({ id }) => id)).toEqual([template.id]);
    expect(notify).toHaveBeenCalledTimes(1);
    expect((await readFile(join(root, 'retry.png'))).equals(image)).toBe(true);

    sqlite.exec('DROP TRIGGER force_failed_import');
    await scan(configured);
    const imported = submissionRows().find(({ id }) => id !== template.id);
    expect(imported).toMatchObject({ isInitialized: true });
    expect(history(watcher)).toMatchObject([
      { fileName: 'retry.png', submissionId: imported?.id },
    ]);
    expect(applyTemplate).toHaveBeenLastCalledWith(imported?.id, template.id);
  });
});
