import Database from 'better-sqlite3';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { join } from 'path';

/**
 * Migration integrity guard.
 *
 * These tests run the real drizzle migrations against a database seeded with
 * representative data and assert that applying migrations never destroys it.
 *
 * They exist because a table-rebuild migration (`DROP TABLE ... RENAME`) ran
 * with foreign keys enabled and cascade-deleted `website-options` and
 * `website-data` rows. The in-migration `PRAGMA foreign_keys=OFF` is a no-op
 * because drizzle wraps migrations in a transaction. The generic guard below
 * will fail for any future migration that reintroduces this class of bug.
 */

type MigrationFile = ReturnType<typeof readMigrationFiles>[number];

type ColumnInfo = {
  name: string;
  type: string;
  notnull: number;
  pk: number;
};

const migrationsFolder = join(
  __dirname.split('libs')[0],
  'apps',
  'postybirb',
  'src',
  'migrations',
);

function loadMigrations(): MigrationFile[] {
  return readMigrationFiles({ migrationsFolder }).sort(
    (a, b) => a.folderMillis - b.folderMillis,
  );
}

/**
 * Applies a set of migrations exactly as production does: inside a single
 * transaction with foreign keys enabled.
 */
function applyMigrations(
  sqlite: Database.Database,
  migrations: MigrationFile[],
): void {
  sqlite.exec('BEGIN');
  try {
    for (const migration of migrations) {
      for (const statement of migration.sql) {
        sqlite.exec(statement);
      }
    }
    sqlite.exec('COMMIT');
  } catch (err) {
    sqlite.exec('ROLLBACK');
    throw err;
  }
}

function defaultForType(type: string): string | number {
  const upper = type.toUpperCase();
  if (
    upper.includes('INT') ||
    upper.includes('REAL') ||
    upper.includes('FLOA') ||
    upper.includes('DOUB') ||
    upper.includes('NUM')
  ) {
    return 0;
  }
  return 'x';
}

function tableExists(sqlite: Database.Database, table: string): boolean {
  return (
    sqlite
      .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`)
      .get(table) !== undefined
  );
}

function countRows(sqlite: Database.Database, table: string): number {
  return (
    sqlite.prepare(`SELECT COUNT(*) AS c FROM "${table}"`).get() as {
      c: number;
    }
  ).c;
}

/**
 * Inserts a single row into `table`, auto-filling NOT NULL / primary key columns
 * with type-appropriate placeholders. `overrides` provides explicit values
 * (e.g. ids and foreign keys); pass `undefined` to skip an optional column.
 */
function seedRow(
  sqlite: Database.Database,
  table: string,
  overrides: Record<string, unknown> = {},
): void {
  const columns = sqlite
    .prepare(`PRAGMA table_info("${table}")`)
    .all() as ColumnInfo[];

  const values: Record<string, unknown> = {};
  for (const column of columns) {
    if (Object.prototype.hasOwnProperty.call(overrides, column.name)) {
      if (overrides[column.name] === undefined) {
        continue;
      }
      values[column.name] = overrides[column.name];
    } else if (column.pk || column.notnull) {
      values[column.name] = defaultForType(column.type);
    }
  }

  const names = Object.keys(values);
  const placeholders = names.map(() => '?').join(', ');
  sqlite
    .prepare(
      `INSERT INTO "${table}" (${names
        .map((n) => `"${n}"`)
        .join(', ')}) VALUES (${placeholders})`,
    )
    .run(...names.map((n) => values[n]));
}

/**
 * Seeds the account-rooted tables most affected by cascade deletes.
 * Requires that the corresponding tables already exist at the current schema.
 */
function seedAccountGraph(sqlite: Database.Database): void {
  seedRow(sqlite, 'account', { id: 'acc1' });
  seedRow(sqlite, 'submission', { id: 'sub1' });
  seedRow(sqlite, 'website-options', {
    id: 'wo1',
    accountId: 'acc1',
    submissionId: 'sub1',
  });
  if (tableExists(sqlite, 'website-data')) {
    seedRow(sqlite, 'website-data', { id: 'acc1' });
  }
}

function newDatabase(): Database.Database {
  const sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  return sqlite;
}

describe('migration integrity', () => {
  it('preserves existing watcher settings and starts with empty import history', () => {
    const sqlite = newDatabase();
    try {
      const migrations = loadMigrations();
      const upgrade = migrations.findIndex((m) =>
        m.sql.join('\n').includes('CREATE TABLE `directory-watcher-file`'),
      );
      expect(upgrade).toBeGreaterThan(0);
      applyMigrations(sqlite, migrations.slice(0, upgrade));
      seedRow(sqlite, 'directory-watcher', {
        id: 'old',
        path: '/original',
        templateId: null,
        importAction: 'NEW_SUBMISSION',
      });
      seedRow(sqlite, 'directory-watcher', {
        id: 'unconfigured',
        path: null,
        templateId: null,
        importAction: 'NEW_SUBMISSION',
      });
      applyMigrations(sqlite, migrations.slice(upgrade));
      sqlite
        .prepare(
          'INSERT INTO "directory-watcher" (id, createdAt, updatedAt, path) VALUES (?, ?, ?, ?)',
        )
        .run('new', 'now', 'now', '/new');

      const fields =
        'path, importAction, allowList, importDuplicateFiles, includeSubfolders, folderAllowList, folderExcludeList';
      const read = sqlite.prepare(
        `SELECT ${fields} FROM "directory-watcher" WHERE id = ?`,
      );
      const oldWatcher = {
        path: '/original',
        importAction: 'NEW_SUBMISSION',
        allowList: '["png","jpeg","jpg","gif"]',
        importDuplicateFiles: 0,
        includeSubfolders: 0,
        folderAllowList: '[]',
        folderExcludeList: '["processing","completed","failed"]',
      };
      expect(read.get('old')).toEqual(oldWatcher);
      expect(read.get('new')).toEqual({
        ...oldWatcher,
        path: '/new',
      });
      expect(read.get('unconfigured')).toEqual({
        ...oldWatcher,
        path: null,
      });
      expect(countRows(sqlite, 'directory-watcher-file')).toBe(0);
      expect(
        sqlite
          .prepare('SELECT * FROM "directory-watcher" WHERE id = ?')
          .get('old'),
      ).not.toHaveProperty('legacyBackfillPath');
    } finally {
      sqlite.close();
    }
  });

  it('preserves account-rooted data across the full migration chain', () => {
    const sqlite = newDatabase();
    const migrations = loadMigrations();

    // Find the account-template refactor migration (the one that introduced the
    // regression) and split the chain just before it to emulate an upgrade.
    const targetIndex = migrations.findIndex((m) =>
      m.sql.join('\n').includes('defaultFileTemplateId'),
    );
    expect(targetIndex).toBeGreaterThan(0);

    applyMigrations(sqlite, migrations.slice(0, targetIndex));
    seedAccountGraph(sqlite);

    expect(countRows(sqlite, 'account')).toBe(1);
    expect(countRows(sqlite, 'website-options')).toBe(1);
    expect(countRows(sqlite, 'website-data')).toBe(1);

    // Apply the remaining (pending) migrations as production would.
    applyMigrations(sqlite, migrations.slice(targetIndex));

    // Data must survive the upgrade.
    expect(countRows(sqlite, 'account')).toBe(1);
    expect(countRows(sqlite, 'website-options')).toBe(1);
    expect(countRows(sqlite, 'website-data')).toBe(1);

    // And the new columns must exist.
    const accountColumns = (
      sqlite.prepare(`PRAGMA table_info("account")`).all() as ColumnInfo[]
    ).map((c) => c.name);
    expect(accountColumns).toEqual(
      expect.arrayContaining([
        'defaultFileTemplateId',
        'defaultMessageTemplateId',
      ]),
    );
    const unitOfWorkColumns = (
      sqlite.prepare(`PRAGMA table_info("unit-of-work")`).all() as ColumnInfo[]
    ).map((column) => column.name);
    expect(unitOfWorkColumns).toContain('rateLimitedUntil');
    expect(
      sqlite
        .prepare('SELECT migrationVersion FROM "website-options" WHERE id = ?')
        .get('wo1'),
    ).toEqual({ migrationVersion: 0 });

    sqlite.close();
  });

  it('does not destroy seeded data when applying the latest migration', () => {
    const sqlite = newDatabase();
    const migrations = loadMigrations();
    expect(migrations.length).toBeGreaterThan(1);

    const allButLast = migrations.slice(0, -1);
    const last = migrations[migrations.length - 1];

    applyMigrations(sqlite, allButLast);
    seedAccountGraph(sqlite);

    const critical = [
      'account',
      'submission',
      'website-options',
      'website-data',
    ];
    const before = critical
      .filter((table) => tableExists(sqlite, table))
      .map((table) => [table, countRows(sqlite, table)] as const);

    applyMigrations(sqlite, [last]);

    for (const [table, count] of before) {
      // A table that still exists after the latest migration must keep its rows.
      if (tableExists(sqlite, table)) {
        expect(countRows(sqlite, table)).toBe(count);
      }
    }

    sqlite.close();
  });

  it('drops legacy posting tables without changing current data', () => {
    const sqlite = newDatabase();
    const migrations = loadMigrations();
    const legacyTables = ['post-event', 'post-queue', 'post-record'];
    const targetIndex = migrations.findIndex((migration) =>
      legacyTables.every((table) =>
        migration.sql.some(
          (statement) =>
            statement.trim().startsWith('DROP TABLE') &&
            statement.includes(`\`${table}\``),
        ),
      ),
    );
    expect(targetIndex).toBeGreaterThan(0);

    applyMigrations(sqlite, migrations.slice(0, targetIndex));
    seedAccountGraph(sqlite);
    seedRow(sqlite, 'submission-file', {
      id: 'file1',
      submissionId: 'sub1',
    });
    seedRow(sqlite, 'post', {
      id: 'post1',
      submissionId: 'sub1',
      completed: 1,
      cancelled: 0,
    });
    seedRow(sqlite, 'unit-of-work', {
      id: 'unit1',
      postId: 'post1',
      submissionId: 'sub1',
      accountId: 'acc1',
      fileId: 'file1',
      state: 'SUCCEEDED',
      attempt: 3,
      data: '{"existing":true}',
      response: '{"message":"posted"}',
      url: 'https://example.test/current',
    });
    seedRow(sqlite, 'post-record', {
      id: 'record1',
      submissionId: 'sub1',
      state: 'DONE',
      resumeMode: 'NEW',
    });
    seedRow(sqlite, 'post-record', {
      id: 'record2',
      submissionId: 'sub1',
      originPostRecordId: 'record1',
      state: 'RUNNING',
      resumeMode: 'CONTINUE',
    });
    seedRow(sqlite, 'post-event', {
      id: 'event1',
      postRecordId: 'record1',
      accountId: 'acc1',
      fileId: 'file1',
      eventType: 'FILE_POSTED',
      sourceUrl: 'https://example.test/legacy',
    });
    seedRow(sqlite, 'post-queue', {
      id: 'queue1',
      submissionId: 'sub1',
      postRecordId: 'record2',
    });

    const tableNames = () =>
      (
        sqlite
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
          )
          .all() as { name: string }[]
      ).map(({ name }) => name);
    const retainedTables = tableNames().filter(
      (table) => !legacyTables.includes(table),
    );
    const before = retainedTables.map((table) => ({
      table,
      rows: sqlite.prepare(`SELECT * FROM "${table}"`).all(),
    }));

    applyMigrations(sqlite, [migrations[targetIndex]]);

    expect(tableNames()).toEqual(retainedTables);
    for (const { table, rows } of before) {
      expect(sqlite.prepare(`SELECT * FROM "${table}"`).all()).toEqual(rows);
    }
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
    sqlite.close();
  });

  it('creates only the current posting tables on a fresh database', () => {
    const sqlite = newDatabase();
    applyMigrations(sqlite, loadMigrations());

    for (const table of ['post-record', 'post-event', 'post-queue']) {
      expect(tableExists(sqlite, table)).toBe(false);
    }
    expect(tableExists(sqlite, 'post')).toBe(true);
    expect(tableExists(sqlite, 'unit-of-work')).toBe(true);
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
    sqlite.close();
  });
});
