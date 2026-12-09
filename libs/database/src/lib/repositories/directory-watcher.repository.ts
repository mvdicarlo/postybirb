import type {
  DirectoryWatcherHistoryPage,
  EntityId,
  SubmissionId,
} from '@postybirb/types';
import { and, count, eq } from 'drizzle-orm';
import { getDatabase, type PostyBirbDatabaseType } from '../database';
import { DirectoryWatcher } from '../entities/directory-watcher.entity';
import type { Insert, PostyBirbTransaction } from '../helper-types';
import { DirectoryWatcherFileSchema, DirectoryWatcherSchema } from '../schemas';
import { EntityRepository } from './base/entity-repository';

const HISTORY_PAGE_SIZE = 25;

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

  listImportedFiles(
    watcherId: EntityId,
    requestedPage: number,
  ): DirectoryWatcherHistoryPage {
    const { id, fileName } = DirectoryWatcherFileSchema;
    const scope = eq(DirectoryWatcherFileSchema.watcherId, watcherId);
    const [{ total }] = this.db
      .select({ total: count() })
      .from(DirectoryWatcherFileSchema)
      .where(scope)
      .all();
    const totalPages = Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE));
    const page = Math.min(requestedPage, totalPages);
    const files = this.db
      .select({ id, fileName })
      .from(DirectoryWatcherFileSchema)
      .where(scope)
      .orderBy(fileName)
      .limit(HISTORY_PAGE_SIZE)
      .offset((page - 1) * HISTORY_PAGE_SIZE)
      .all();
    return { files, page, totalPages };
  }

  forgetImportedFile(watcherId: EntityId, fileId: EntityId): boolean {
    return (
      this.db
        .delete(DirectoryWatcherFileSchema)
        .where(
          and(
            eq(DirectoryWatcherFileSchema.watcherId, watcherId),
            eq(DirectoryWatcherFileSchema.id, fileId),
          ),
        )
        .run().changes > 0
    );
  }

  forgetAllImportedFiles(watcherId: EntityId): void {
    this.db
      .delete(DirectoryWatcherFileSchema)
      .where(eq(DirectoryWatcherFileSchema.watcherId, watcherId))
      .run();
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
