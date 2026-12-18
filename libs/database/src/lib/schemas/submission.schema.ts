import { relations } from 'drizzle-orm';
import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';
// eslint-disable-next-line @nx/enforce-module-boundaries
import {
  ISubmissionMetadata,
  ISubmissionScheduleInfo,
  SubmissionId,
} from '../../../../types/src/index';
import { CommonSchema, submissionType } from './common.schema';
import { PostSchema } from './post.schema';
import { SubmissionFileSchema } from './submission-file.schema';
import { WebsiteOptionsSchema } from './website-options.schema';

export const SubmissionSchema = sqliteTable('submission', {
  ...CommonSchema(),
  ...submissionType(),
  dependsOn: text({ mode: 'json' })
    .notNull()
    .$type<SubmissionId[]>()
    .default([]),
  isArchived: integer({ mode: 'boolean' }).default(false),
  isInitialized: integer({ mode: 'boolean' }).default(false),
  isMultiSubmission: integer({ mode: 'boolean' }).notNull(),
  isScheduled: integer({ mode: 'boolean' }).notNull(),
  isTemplate: integer({ mode: 'boolean' }).notNull(),
  metadata: text({ mode: 'json' }).notNull().$type<ISubmissionMetadata>(),
  order: real().notNull(),
  schedule: text({ mode: 'json' }).notNull().$type<ISubmissionScheduleInfo>(),
});

export const SubmissionRelations = relations(
  SubmissionSchema,
  ({ one, many }) => ({
    options: many(WebsiteOptionsSchema),
    post: one(PostSchema),
    files: many(SubmissionFileSchema),
  }),
);
