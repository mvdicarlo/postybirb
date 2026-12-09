import {
  CheckPathResult,
  CreateDirectoryWatcherDto,
  DirectoryWatcherFilters,
  DirectoryWatcherImportAction,
  EntityId,
  SubmissionType,
  UpdateDirectoryWatcherDto,
} from '@postybirb/types';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  DirectoryWatcher,
  DirectoryWatcherRepository,
  EntityNotFoundError,
} from '@postybirb/database';
import { IsTestEnvironment, toError } from '@postybirb/utils/common';
import type { Stats } from 'fs';
import { lstat, stat } from 'fs/promises';
import { getType } from 'mime';
import { join } from 'path';
import { PostyBirbService } from '../common/service/postybirb-service';
import { NotificationsService } from '../notifications/notifications.service';
import { SubmissionService } from '../submission/services/submission.service';
import {
  hasFileSystemErrorCode,
  listDirectory,
  listImportableFiles,
  readFileSnapshot,
  regularFiles,
  sameFileVersion,
} from './directory-watcher-files';
import { DIRECTORY_WATCHER_EVENT_PREFIX } from './directory-watcher.events';

const MAX_CACHED_DUPLICATES = 4096;

@Injectable()
export class DirectoryWatchersService extends PostyBirbService<DirectoryWatcherRepository> {
  private readonly runningWatchers = new Map<EntityId, AbortController>();

  private readonly reportedErrors = new Map<EntityId, Map<string, string>>();

  private readonly skippedHashes = new Map<
    string,
    { stats: Stats; fileHash: string }
  >();

  constructor(
    private readonly submissionService: SubmissionService,
    private readonly notificationService: NotificationsService,
    eventEmitter: EventEmitter2,
  ) {
    super(new DirectoryWatcherRepository());
    this.configureCrudEvents(DIRECTORY_WATCHER_EVENT_PREFIX, eventEmitter);
  }

  @Cron(CronExpression.EVERY_30_SECONDS)
  private async run() {
    if (IsTestEnvironment()) return;

    const watchers = await this.repository.findAll();
    const activeIds = new Set(watchers.map(({ id }) => id));
    for (const id of this.reportedErrors.keys()) {
      if (!activeIds.has(id)) this.reportedErrors.delete(id);
    }
    await Promise.all(watchers.map(({ id }) => this.scanWatcher(id)));
  }

  private async scanWatcher(id: EntityId): Promise<void> {
    if (this.runningWatchers.has(id)) return;
    const controller = new AbortController();
    this.runningWatchers.set(id, controller);
    try {
      const watcher = await this.repository.findById(id);
      if (watcher?.path && !controller.signal.aborted) {
        await this.importFromPath(watcher, watcher.path, controller.signal);
      }
    } catch (error) {
      this.logger
        .withError(error)
        .error(`Directory watcher '${id}' scan failed`);
    } finally {
      this.runningWatchers.delete(id);
    }
  }

  private async importFromPath(
    watcher: DirectoryWatcher,
    path: string,
    signal: AbortSignal,
  ): Promise<void> {
    const { id } = watcher;
    const previousErrors = this.reportedErrors.get(id);
    const currentErrors = new Map<string, string>();
    const successes: string[] = [];
    const failures: { file: string; error: string }[] = [];
    const reportError = (file: string, error: unknown) => {
      if (signal.aborted) return;
      const { message } = toError(error);
      const key = join(path, file);
      currentErrors.set(key, message);
      this.logger
        .withError(error)
        .error(`Directory watcher '${id}' failed: ${file || path}`);
      if (previousErrors?.get(key) !== message) {
        failures.push({ file: file || path, error: message });
      }
    };

    try {
      const legacyPath = this.repository.getLegacyBackfillPath(id);
      if (legacyPath === undefined) return;
      if (legacyPath) {
        await this.backfillCompleted(id, legacyPath, signal);
        if (signal.aborted) return;
        if (this.repository.finishLegacyBackfill(id, legacyPath)) {
          const updated = await this.repository.findById(id);
          if (updated) this.publishUpdated(updated.toDTO());
        }
      }
      if (signal.aborted) return;

      for await (const file of listImportableFiles(
        path,
        watcher,
        (folder, error) => reportError(`${folder}/`, error),
        signal,
      )) {
        if (signal.aborted) break;
        try {
          if (this.repository.hasImportedFile(id, file.relativePath)) continue;
          const stats = await lstat(file.path);
          if (signal.aborted) break;
          const cached = watcher.importDuplicateFiles
            ? undefined
            : this.skippedHashes.get(file.path);
          if (cached) {
            if (!sameFileVersion(cached.stats, stats)) {
              this.skippedHashes.delete(file.path);
            } else if (this.repository.hasImportedHash(id, cached.fileHash)) {
              continue;
            }
          }
          const snapshot = await readFileSnapshot(file.path, stats);
          if (signal.aborted) break;
          if (!snapshot) continue;
          const { buffer, fileHash, fileLastModified } = snapshot;
          if (
            !watcher.importDuplicateFiles &&
            this.repository.hasImportedHash(id, fileHash)
          ) {
            this.rememberSkippedHash(file.path, stats, fileHash);
            continue;
          }

          if (
            watcher.importAction !== DirectoryWatcherImportAction.NEW_SUBMISSION
          ) {
            throw new Error(
              `Unsupported directory watcher action: ${watcher.importAction}`,
            );
          }
          const submission = await this.submissionService.create(
            { name: file.name, type: SubmissionType.FILE },
            {
              origin: 'directory-watcher',
              originalname: file.name,
              mimetype: getType(file.name) ?? '',
              size: buffer.length,
              filename: file.name,
              path: file.path,
              buffer,
              fieldname: '',
              encoding: '',
              destination: '',
            },
            {
              templateId: watcher.templateId,
              importDuplicateFiles: watcher.importDuplicateFiles,
              history: {
                watcherId: id,
                fileName: file.relativePath,
                fileHash,
                fileLastModified,
              },
            },
          );
          if (submission) successes.push(file.relativePath);
        } catch (error) {
          reportError(file.relativePath, error);
        }
      }
    } catch (error) {
      reportError('', error);
    }

    if (successes.length || failures.length) {
      await this.notificationService.create({
        title: 'Directory Watcher',
        message: `Imported ${successes.length} file(s); ${failures.length} new failure(s) in '${path}'`,
        type: failures.length ? 'warning' : 'info',
        tags: ['directory-watcher'],
        data: {
          successCount: successes.length,
          failedCount: failures.length,
          successFiles: successes,
          failedFiles: failures,
          watcherId: id,
        },
      });
    }
    if (currentErrors.size) this.reportedErrors.set(id, currentErrors);
    else this.reportedErrors.delete(id);
  }

  private rememberSkippedHash(path: string, stats: Stats, fileHash: string) {
    this.skippedHashes.set(path, { stats, fileHash });
    if (this.skippedHashes.size > MAX_CACHED_DUPLICATES) {
      const oldest = this.skippedHashes.keys().next();
      if (!oldest.done) this.skippedHashes.delete(oldest.value);
    }
  }

  private async backfillCompleted(
    id: EntityId,
    root: string,
    signal: AbortSignal,
  ): Promise<void> {
    const archive = join(root, 'completed');
    let entry: Stats;
    try {
      entry = await lstat(archive);
    } catch (error) {
      if (!hasFileSystemErrorCode(error, 'ENOENT')) throw error;
      // A missing archive is expected, but a missing watched root may be temporary.
      if (!signal.aborted) await listDirectory(root);
      return;
    }

    if (signal.aborted) return;
    // A broken legacy directory link is unavailable, not an absent archive.
    if (!(entry.isSymbolicLink() ? await stat(archive) : entry).isDirectory()) {
      throw new Error(`Legacy archive '${archive}' is not a directory`);
    }
    if (signal.aborted) return;
    for (const file of regularFiles(archive, await listDirectory(archive))) {
      if (signal.aborted) return;
      if (this.repository.hasImportedFile(id, file.name)) continue;
      const snapshot = await readFileSnapshot(file.path);
      if (signal.aborted) return;
      if (!snapshot) {
        throw new Error(
          `Legacy archive file '${file.path}' changed while being read`,
        );
      }
      const { fileHash, fileLastModified } = snapshot;
      this.repository.recordLegacyFile({
        watcherId: id,
        fileName: file.name,
        fileHash,
        fileLastModified,
      });
    }
  }

  private async validatePath(path: string): Promise<void> {
    try {
      await listDirectory(path);
    } catch (error) {
      throw new BadRequestException(
        `Path '${path}' does not exist or is not accessible`,
        {
          cause: error,
        },
      );
    }
  }

  async create(
    createDto: CreateDirectoryWatcherDto,
  ): Promise<DirectoryWatcher> {
    if (createDto.path) await this.validatePath(createDto.path);
    const entity = await this.repository.insert(createDto);
    this.publishCreated(entity.toDTO());
    return entity;
  }

  async update(id: EntityId, update: UpdateDirectoryWatcherDto) {
    this.logger.withMetadata(update).info(`Updating DirectoryWatcher '${id}'`);
    const entity = await this.repository.findByIdOrThrow(id);
    if (update.path && update.path !== entity.path)
      await this.validatePath(update.path);

    const template = update.templateId
      ? await this.submissionService.findByIdOrThrow(update.templateId)
      : null;
    if (template && !template.isTemplate) {
      throw new BadRequestException('Template Id provided is not a template.');
    }

    const updatedEntity = await this.repository.update(id, update);
    this.runningWatchers.get(id)?.abort();
    this.publishUpdated(updatedEntity.toDTO());
    return updatedEntity;
  }

  override async removeMany(ids: EntityId[]): Promise<void> {
    for (const id of ids) this.runningWatchers.get(id)?.abort();
    await super.removeMany(ids);
  }

  listImportedFiles(id: EntityId, page: number) {
    if (!Number.isSafeInteger(page) || page < 1) {
      throw new BadRequestException('Page must be a positive integer.');
    }
    this.getImportHistoryBackfillPath(id);
    return this.repository.listImportedFiles(id, page);
  }

  forgetImportedFile(id: EntityId, fileId: EntityId): void {
    this.assertCanForgetImportedFiles(id);
    if (!this.repository.forgetImportedFile(id, fileId)) {
      throw new NotFoundException(`Imported file '${fileId}' not found.`);
    }
  }

  forgetAllImportedFiles(id: EntityId): void {
    this.assertCanForgetImportedFiles(id);
    this.repository.forgetAllImportedFiles(id);
  }

  private getImportHistoryBackfillPath(id: EntityId): string | null {
    const path = this.repository.getLegacyBackfillPath(id);
    if (path === undefined) {
      throw new EntityNotFoundError('DirectoryWatcherSchema', id);
    }
    return path;
  }

  private assertCanForgetImportedFiles(id: EntityId): void {
    if (this.getImportHistoryBackfillPath(id) !== null) {
      throw new ConflictException(
        'The old completed folder is still being checked.',
      );
    }
  }

  async skipLegacyBackfill(id: EntityId): Promise<DirectoryWatcher> {
    const path = this.repository.getLegacyBackfillPath(id);
    const skipped = !!path && this.repository.finishLegacyBackfill(id, path);
    if (skipped) {
      this.runningWatchers.get(id)?.abort();
      this.logger.warn(
        `Skipped legacy archive '${path}' for directory watcher '${id}'`,
      );
    }
    const watcher = await this.repository.findByIdOrThrow(id);
    if (skipped) this.publishUpdated(watcher.toDTO());
    return watcher;
  }

  async checkPath(
    path: string,
    filters: Partial<DirectoryWatcherFilters> = {},
  ): Promise<CheckPathResult> {
    try {
      const files: string[] = [];
      const unreadableFolders: string[] = [];
      for await (const file of listImportableFiles(
        path,
        filters,
        (folder, error) => {
          unreadableFolders.push(folder);
          this.logger
            .withError(error)
            .warn(`Unable to preview subfolder '${folder}' under '${path}'`);
        },
      )) {
        files.push(file.relativePath);
      }
      return { valid: true, count: files.length, files, unreadableFolders };
    } catch (error) {
      this.logger
        .withError(error)
        .warn(`Unable to check directory watcher path '${path}'`);
      return {
        valid: false,
        count: 0,
        files: [],
        unreadableFolders: [],
        error: `Path '${path}' does not exist or is not accessible`,
      };
    }
  }
}
