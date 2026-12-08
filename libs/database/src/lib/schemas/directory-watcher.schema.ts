import { relations } from 'drizzle-orm';
import {
  AnySQLiteColumn,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
// eslint-disable-next-line @nx/enforce-module-boundaries
import {
  DEFAULT_DIRECTORY_WATCHER_EXCLUDED_FOLDERS,
  DEFAULT_DIRECTORY_WATCHER_EXTENSIONS,
  DirectoryWatcherImportAction,
} from '../../../../types/src/index';
import { CommonSchema, id } from './common.schema';
import { SubmissionSchema } from './submission.schema';

export const DirectoryWatcherSchema = sqliteTable('directory-watcher', {
  ...CommonSchema(),
  templateId: id().references((): AnySQLiteColumn => SubmissionSchema.id, {
    onDelete: 'set null',
  }),
  importAction: text({
    enum: [DirectoryWatcherImportAction.NEW_SUBMISSION],
  })
    .notNull()
    .default(DirectoryWatcherImportAction.NEW_SUBMISSION),
  path: text(),
  allowList: text({ mode: 'json' })
    .$type<string[]>()
    .notNull()
    .default([...DEFAULT_DIRECTORY_WATCHER_EXTENSIONS]),
  importDuplicateFiles: integer({ mode: 'boolean' }).notNull().default(false),
  includeSubfolders: integer({ mode: 'boolean' }).notNull().default(false),
  folderAllowList: text({ mode: 'json' })
    .$type<string[]>()
    .notNull()
    .default([]),
  folderExcludeList: text({ mode: 'json' })
    .$type<string[]>()
    .notNull()
    .default([...DEFAULT_DIRECTORY_WATCHER_EXCLUDED_FOLDERS]),
  legacyBackfillPath: text(),
});

export const DirectoryWatcherFileSchema = sqliteTable(
  'directory-watcher-file',
  {
    ...CommonSchema(),
    watcherId: id()
      .notNull()
      .references(() => DirectoryWatcherSchema.id, { onDelete: 'cascade' }),
    fileName: text().notNull(),
    fileLastModified: real().notNull(),
    fileHash: text().notNull(),
    // Keep the original ID even if the submission is deleted.
    submissionId: id(),
  },
  (table) => [
    uniqueIndex('directory_watcher_file_name_idx').on(
      table.watcherId,
      table.fileName,
    ),
    index('directory_watcher_file_hash_idx').on(
      table.watcherId,
      table.fileHash,
    ),
  ],
);

export const DirectoryWatcherRelations = relations(
  DirectoryWatcherSchema,
  ({ one, many }) => ({
    template: one(SubmissionSchema, {
      fields: [DirectoryWatcherSchema.templateId],
      references: [SubmissionSchema.id],
    }),
    files: many(DirectoryWatcherFileSchema),
  }),
);

export const DirectoryWatcherFileRelations = relations(
  DirectoryWatcherFileSchema,
  ({ one }) => ({
    watcher: one(DirectoryWatcherSchema, {
      fields: [DirectoryWatcherFileSchema.watcherId],
      references: [DirectoryWatcherSchema.id],
    }),
  }),
);
