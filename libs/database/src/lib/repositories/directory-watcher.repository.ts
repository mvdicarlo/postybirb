import type { EntityId, SubmissionId } from '@postybirb/types';
import { and, eq } from 'drizzle-orm';
import { getDatabase, type PostyBirbDatabaseType } from '../database';
import { DirectoryWatcher } from '../entities/directory-watcher.entity';
import type { Insert, PostyBirbTransaction } from '../helper-types';
import { DirectoryWatcherFileSchema, DirectoryWatcherSchema } from '../schemas';
import { EntityRepository } from './base/entity-repository';

export type DirectoryWatcherFile = Pick<
  Insert<'DirectoryWatcherFileSchema'>,
  'watcherId' | 'fileName' | 'fileLastModified' | 'fileHash'
>;

export class DirectoryWatcherRepository extends EntityRepository<
  'DirectoryWatcherSchema',
  DirectoryWatcher
> {
  constructor() {
    super({
      schemaKey: 'DirectoryWatcherSchema',
      table: DirectoryWatcherSchema,
      query: getDatabase().query.DirectoryWatcherSchema,
      EntityClass: DirectoryWatcher,
    });
  }

  getLegacyBackfillPath(watcherId: EntityId): string | null | undefined {
    return this.db
      .select({ path: DirectoryWatcherSchema.legacyBackfillPath })
      .from(DirectoryWatcherSchema)
      .where(eq(DirectoryWatcherSchema.id, watcherId))
      .get()?.path;
  }

  recordLegacyFile(file: DirectoryWatcherFile): void {
    this.db
      .insert(DirectoryWatcherFileSchema)
      .values(file)
      .onConflictDoNothing({
        target: [
          DirectoryWatcherFileSchema.watcherId,
          DirectoryWatcherFileSchema.fileName,
        ],
      })
      .run();
  }

  finishLegacyBackfill(watcherId: EntityId, path: string): boolean {
    const result = this.db
      .update(DirectoryWatcherSchema)
      .set({ legacyBackfillPath: null })
      .where(
        and(
          eq(DirectoryWatcherSchema.id, watcherId),
          eq(DirectoryWatcherSchema.legacyBackfillPath, path),
        ),
      )
      .run();
    return result.changes > 0;
  }

  hasImportedFile(watcherId: EntityId, fileName: string): boolean {
    return DirectoryWatcherRepository.hasHistory(
      this.db,
      watcherId,
      eq(DirectoryWatcherFileSchema.fileName, fileName),
    );
  }

  hasImportedHash(watcherId: EntityId, fileHash: string): boolean {
    return DirectoryWatcherRepository.hasHistory(
      this.db,
      watcherId,
      eq(DirectoryWatcherFileSchema.fileHash, fileHash),
    );
  }

  static recordImport(
    tx: PostyBirbTransaction,
    file: DirectoryWatcherFile & { submissionId: SubmissionId },
    importDuplicateFiles: boolean,
  ): boolean {
    if (
      DirectoryWatcherRepository.hasHistory(
        tx,
        file.watcherId,
        eq(DirectoryWatcherFileSchema.fileName, file.fileName),
      ) ||
      (!importDuplicateFiles &&
        DirectoryWatcherRepository.hasHistory(
          tx,
          file.watcherId,
          eq(DirectoryWatcherFileSchema.fileHash, file.fileHash),
        ))
    ) {
      return false;
    }
    tx.insert(DirectoryWatcherFileSchema).values(file).run();
    return true;
  }

  private static hasHistory(
    db: Pick<PostyBirbDatabaseType, 'select'>,
    watcherId: EntityId,
    condition: ReturnType<typeof eq>,
  ): boolean {
    return !!db
      .select({ watcherId: DirectoryWatcherFileSchema.watcherId })
      .from(DirectoryWatcherFileSchema)
      .where(
        and(eq(DirectoryWatcherFileSchema.watcherId, watcherId), condition),
      )
      .get();
  }
}
