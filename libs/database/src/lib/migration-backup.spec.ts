import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  backupBeforeDataMigration,
  prepareMigrationBackup,
} from './migration-backup';

const migrationsFolder = join(
  __dirname.split('libs')[0],
  'apps',
  'postybirb',
  'src',
  'migrations',
);
const databaseName = 'database-test.sqlite';
const backupName = (day: string) =>
  `${databaseName}.backup-2026-01-${day}T00-00-00-000Z.sqlite`;

describe('migration backups', () => {
  let directory: string;
  let databasePath: string;
  let backupDir: string;
  let sqlite: Database.Database;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'postybirb-migration-backup-'));
    databasePath = join(directory, databaseName);
    backupDir = join(directory, 'backups');
    sqlite = new Database(databasePath);
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    sqlite.close();
    rmSync(directory, { recursive: true, force: true });
  });

  function seedBackups(...filenames: string[]) {
    mkdirSync(backupDir);
    for (const filename of filenames) {
      writeFileSync(join(backupDir, filename), '');
    }
  }

  function listBackups() {
    return readdirSync(backupDir).sort();
  }

  it('shares one pre-migration snapshot across pending schema and data migrations', () => {
    sqlite.exec(
      "CREATE TABLE notes (value TEXT); INSERT INTO notes VALUES ('original')",
    );
    jest.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    prepareMigrationBackup(sqlite, databasePath, migrationsFolder, true);

    migrate(drizzle(sqlite), { migrationsFolder });
    sqlite.exec("UPDATE notes SET value = 'changed'");
    jest.setSystemTime(new Date('2026-01-02T00:00:00Z'));
    backupBeforeDataMigration(sqlite, databasePath);

    expect(listBackups()).toEqual([backupName('01')]);
    const snapshot = new Database(join(backupDir, backupName('01')), {
      readonly: true,
    });
    try {
      expect(snapshot.prepare('SELECT value FROM notes').get()).toEqual({
        value: 'original',
      });
      expect(
        snapshot
          .prepare(
            "SELECT name FROM sqlite_master WHERE name = '__drizzle_migrations'",
          )
          .get(),
      ).toBeUndefined();
    } finally {
      snapshot.close();
    }
  });

  it('prunes existing backups without creating one when migrations are up to date', () => {
    const otherDatabase =
      'database-other.sqlite.backup-2026-01-01T00-00-00-000Z.sqlite';
    const manualBackup = `${databaseName}.backup-manual.sqlite`;
    seedBackups(
      backupName('01'),
      backupName('02'),
      backupName('03'),
      backupName('04'),
      otherDatabase,
      manualBackup,
    );
    migrate(drizzle(sqlite), { migrationsFolder });
    jest.setSystemTime(new Date('2026-01-05T00:00:00Z'));

    prepareMigrationBackup(sqlite, databasePath, migrationsFolder, true);

    expect(listBackups()).toEqual(
      [
        backupName('02'),
        backupName('03'),
        backupName('04'),
        otherDatabase,
        manualBackup,
      ].sort(),
    );
  });

  it('prunes old snapshots without backing up a fresh database', () => {
    seedBackups(
      backupName('01'),
      backupName('02'),
      backupName('03'),
      backupName('04'),
    );
    jest.setSystemTime(new Date('2026-01-05T00:00:00Z'));

    prepareMigrationBackup(sqlite, databasePath, migrationsFolder, false);

    expect(listBackups()).toEqual([
      backupName('02'),
      backupName('03'),
      backupName('04'),
    ]);
  });

  it('keeps the newest three snapshots after a data-only migration requests a backup', () => {
    seedBackups(backupName('01'), backupName('02'), backupName('03'));
    migrate(drizzle(sqlite), { migrationsFolder });
    jest.setSystemTime(new Date('2026-01-04T00:00:00Z'));

    prepareMigrationBackup(sqlite, databasePath, migrationsFolder, true);
    backupBeforeDataMigration(sqlite, databasePath);

    expect(listBackups()).toEqual([
      backupName('02'),
      backupName('03'),
      backupName('04'),
    ]);
  });
});
