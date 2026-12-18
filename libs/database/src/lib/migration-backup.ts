import { Logger } from '@postybirb/logger';
import type Database from 'better-sqlite3';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { mkdirSync, readdirSync, rmSync, statSync } from 'fs';
import { basename, dirname, join } from 'path';

const logger = Logger('DatabaseBackup');

/**
 * Number of timestamped pre-migration backups to retain per database.
 */
const MAX_BACKUPS = 3;

/**
 * Name of the subfolder (alongside the database file) that holds pre-migration
 * backups.
 */
const BACKUP_DIR_NAME = 'backups';

/**
 * Drizzle's migration bookkeeping table. Mirrors the default used by
 * `drizzle-orm/better-sqlite3/migrator`.
 */
const MIGRATIONS_TABLE = '__drizzle_migrations';

// Schema and data migrations on the same connection share the original snapshot.
const backedUpDatabases = new WeakSet<Database.Database>();

/**
 * Prunes older snapshots on startup, creating a new snapshot first if an
 * existing database has pending schema migrations.
 *
 * This is a safety net against migrations that unexpectedly destroy data (for
 * example a table rebuild that triggers `ON DELETE CASCADE`). The backup is
 * taken before the migrator runs, so a damaged migration can be
 * recovered from the most recent snapshot.
 *
 * Backup failures never block startup — the migration remains the source of
 * truth — but they are logged loudly so they can be investigated.
 *
 * @param sqlite - The opened better-sqlite3 connection.
 * @param databasePath - Absolute path to the database file being backed up.
 * @param migrationsFolder - Folder containing the drizzle migrations.
 * @param databaseExistedBefore - Whether the database existed before opening it.
 */
export function prepareMigrationBackup(
  sqlite: Database.Database,
  databasePath: string,
  migrationsFolder: string,
  databaseExistedBefore: boolean,
): void {
  try {
    if (
      databaseExistedBefore &&
      hasPendingMigrations(sqlite, migrationsFolder)
    ) {
      backupBeforeDataMigration(sqlite, databasePath);
    } else {
      pruneOldBackups(databasePath);
    }
  } catch (err) {
    logger
      .withError(err)
      .error('Failed to check for pending database migrations');
  }
}

export function backupBeforeDataMigration(
  sqlite: Database.Database,
  databasePath: string,
): void {
  if (backedUpDatabases.has(sqlite)) {
    return;
  }

  try {
    const backupPath = createBackup(sqlite, databasePath);
    backedUpDatabases.add(sqlite);
    logger
      .withMetadata({ backupPath })
      .info('Created pre-migration database backup');
  } catch (err) {
    logger
      .withError(err)
      .error('Failed to create pre-migration database backup');
    return;
  }

  pruneOldBackups(databasePath);
}

/**
 * Determines whether any migration newer than the last-applied one exists.
 */
function hasPendingMigrations(
  sqlite: Database.Database,
  migrationsFolder: string,
): boolean {
  const migrations = readMigrationFiles({ migrationsFolder });
  if (migrations.length === 0) {
    return false;
  }

  const maxFolderMillis = migrations.reduce(
    (max, migration) => Math.max(max, migration.folderMillis),
    0,
  );

  return maxFolderMillis > getLastAppliedFolderMillis(sqlite);
}

/**
 * Reads the `folderMillis` of the most recently applied migration, or 0 when no
 * migrations have been applied (the bookkeeping table may not exist yet).
 */
function getLastAppliedFolderMillis(sqlite: Database.Database): number {
  try {
    const row = sqlite
      .prepare(
        `SELECT created_at FROM "${MIGRATIONS_TABLE}" ORDER BY created_at DESC LIMIT 1`,
      )
      .get() as { created_at: number } | undefined;
    return Number(row?.created_at ?? 0);
  } catch {
    // Table does not exist yet => nothing has been applied.
    return 0;
  }
}

function getBackupDir(databasePath: string): string {
  return join(dirname(databasePath), BACKUP_DIR_NAME);
}

/**
 * Writes a consistent standalone copy of the database using `VACUUM INTO`,
 * which is safe regardless of journal mode and does not require the connection
 * to be idle. Returns the backup file path.
 */
function createBackup(sqlite: Database.Database, databasePath: string): string {
  const backupDir = getBackupDir(databasePath);
  mkdirSync(backupDir, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = join(
    backupDir,
    `${basename(databasePath)}.backup-${timestamp}.sqlite`,
  );
  // Escape single quotes for the SQL string literal (paths are app-controlled,
  // but this keeps it robust).
  const escapedPath = backupPath.replace(/'/g, "''");
  sqlite.exec(`VACUUM INTO '${escapedPath}'`);
  return backupPath;
}

/**
 * Deletes the oldest pre-migration backups, keeping the {@link MAX_BACKUPS}
 * most recent.
 */
function pruneOldBackups(databasePath: string): void {
  const backupDir = getBackupDir(databasePath);
  const prefix = `${basename(databasePath)}.backup-`;
  const timestampedBackup =
    /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.sqlite$/;

  try {
    if (!statSync(backupDir, { throwIfNoEntry: false })) {
      return;
    }

    const backups = readdirSync(backupDir, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isFile() &&
          entry.name.startsWith(prefix) &&
          timestampedBackup.test(entry.name.slice(prefix.length)),
      )
      .map(({ name }) => name)
      .sort()
      .reverse();

    for (const stale of backups.slice(MAX_BACKUPS)) {
      rmSync(join(backupDir, stale), { force: true });
    }
  } catch (err) {
    logger
      .withError(err)
      .error('Failed to prune old pre-migration database backups');
  }
}
