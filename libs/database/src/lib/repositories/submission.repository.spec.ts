import type {
  ISubmissionMetadata,
  IWebsiteFormFields,
  SubmissionFileMetadata,
} from '@postybirb/types';
import {
  ScheduleType,
  SubmissionType,
  UnitOfWorkState,
} from '@postybirb/types';
import { Account } from '../entities/account.entity';
import { Post } from '../entities/post.entity';
import { SubmissionFile } from '../entities/submission-file.entity';
import { Submission } from '../entities/submission.entity';
import { UnitOfWork } from '../entities/unit-of-work.entity';
import { WebsiteOptions } from '../entities/website-options.entity';
import { AccountRepository } from './account.repository';
import { createTestRepositories } from './base/test-utils';
import { PostRepository } from './post.repository';
import { SubmissionFileRepository } from './submission-file.repository';
import { SubmissionRepository } from './submission.repository';
import { UnitOfWorkRepository } from './unit-of-work.repository';
import { WebsiteOptionsRepository } from './website-options.repository';

/**
 * Submission-specific integration spec covering the **entire expected
 * dependency tree**.
 *
 * The generic EntityRepository surface (findById/find/insert/update/
 * deleteById/subscribers/count/select/notify) is covered by
 * `base/entity-repository.spec.ts`, which uses SubmissionRepository as
 * its vehicle. This file complements that with assertions that only
 * make sense for Submission's full `defaultWith` graph:
 *
 *   Submission
 *     ├── files: SubmissionFile[]
 *     ├── options: WebsiteOptions[]
 *     │      └── account: Account
 *     └── post: Post
 *            └── unitsOfWork: UnitOfWork[]
 *
 * It also exercises cascade behaviour on delete across every dependent
 * schema and verifies the scalar override path.
 */
describe('SubmissionRepository (full dependency tree)', () => {
  const repos = createTestRepositories({
    account: AccountRepository,
    submission: SubmissionRepository,
    file: SubmissionFileRepository,
    options: WebsiteOptionsRepository,
    post: PostRepository,
    unitOfWork: UnitOfWorkRepository,
  });

  type Seed = {
    submissionId: string;
    accountAId: string;
    accountBId: string;
    fileIds: string[];
    optionsIds: { default: string; secondary: string };
    postId: string;
    unitIds: string[];
  };

  /**
   * Seeds a single Submission with the full dependency tree wired up:
   *   - 2 Accounts (so we can verify per-account hydration in nested rows)
   *   - 2 SubmissionFiles
   *   - 2 WebsiteOptions (one default → Account A, one secondary → Account B)
   *   - 1 Post with 2 UnitsOfWork (historical success + current pending work)
   */
  async function seedFullGraph(): Promise<Seed> {
    const accountA = await repos.account.insert({
      name: 'account-a',
      website: 'twitter',
      groups: ['primary'],
    });
    const accountB = await repos.account.insert({
      name: 'account-b',
      website: 'mastodon',
      groups: ['secondary'],
    });

    const submission = await repos.submission.insert({
      type: SubmissionType.FILE,
      isScheduled: false,
      isTemplate: false,
      isMultiSubmission: false,
      isArchived: false,
      isInitialized: true,
      schedule: { scheduleType: ScheduleType.NONE },
      metadata: {} as ISubmissionMetadata,
      order: 0,
    });

    const file1 = await repos.file.insert({
      submissionId: submission.id,
      fileName: 'first.png',
      hash: 'h1',
      mimeType: 'image/png',
      size: 100,
      width: 64,
      height: 64,
      hasThumbnail: false,
      metadata: {} as SubmissionFileMetadata,
    });
    const file2 = await repos.file.insert({
      submissionId: submission.id,
      fileName: 'second.png',
      hash: 'h2',
      mimeType: 'image/png',
      size: 200,
      width: 128,
      height: 128,
      hasThumbnail: false,
      metadata: {} as SubmissionFileMetadata,
    });

    const defaultOptions = await repos.options.insert({
      accountId: accountA.id,
      submissionId: submission.id,
      data: { title: 'Default Title' } as IWebsiteFormFields,
      isDefault: true,
    });
    const secondaryOptions = await repos.options.insert({
      accountId: accountB.id,
      submissionId: submission.id,
      data: { title: 'Secondary Title' } as IWebsiteFormFields,
      isDefault: false,
    });

    const postRun = await repos.post.insert({
      submissionId: submission.id,
    });
    const succeededUnit = await repos.unitOfWork.insert({
      postId: postRun.id,
      submissionId: submission.id,
      accountId: accountA.id,
      fileId: file1.id,
      state: UnitOfWorkState.SUCCEEDED,
      evicted: true,
      url: 'https://example.test/post/1',
    });
    const pendingUnit = await repos.unitOfWork.insert({
      postId: postRun.id,
      submissionId: submission.id,
      accountId: accountB.id,
      fileId: file2.id,
      state: UnitOfWorkState.PENDING,
    });

    return {
      submissionId: submission.id,
      accountAId: accountA.id,
      accountBId: accountB.id,
      fileIds: [file1.id, file2.id],
      optionsIds: {
        default: defaultOptions.id,
        secondary: secondaryOptions.id,
      },
      postId: postRun.id,
      unitIds: [succeededUnit.id, pendingUnit.id],
    };
  }

  // ---------------------------------------------------------------------
  // defaultWith graph
  // ---------------------------------------------------------------------

  describe('defaultWith hydration', () => {
    it('findById hydrates every level of the dependency tree', async () => {
      const seed = await seedFullGraph();
      const fetched = await repos.submission.findById(seed.submissionId);

      expect(fetched).toBeInstanceOf(Submission);

      // --- files ---
      expect(fetched?.files).toHaveLength(2);
      fetched?.files.forEach((f) => expect(f).toBeInstanceOf(SubmissionFile));
      expect(fetched?.files.map((f) => f.id).sort()).toEqual(
        [...seed.fileIds].sort(),
      );

      // --- options + nested account ---
      expect(fetched?.options).toHaveLength(2);
      fetched?.options.forEach((o) => {
        expect(o).toBeInstanceOf(WebsiteOptions);
        expect(o.account).toBeInstanceOf(Account);
      });
      const defaultOpt = fetched?.options.find((o) => o.isDefault);
      const secondaryOpt = fetched?.options.find((o) => !o.isDefault);
      expect(defaultOpt?.account?.id).toBe(seed.accountAId);
      expect(secondaryOpt?.account?.id).toBe(seed.accountBId);

      // --- post + units of work ---
      expect(fetched?.post).toBeInstanceOf(Post);
      expect(fetched?.post?.id).toBe(seed.postId);
      expect(fetched?.post?.unitsOfWork).toHaveLength(2);
      fetched?.post?.unitsOfWork.forEach((unit) =>
        expect(unit).toBeInstanceOf(UnitOfWork),
      );
      expect(fetched?.post?.unitsOfWork.map((unit) => unit.id).sort()).toEqual(
        [...seed.unitIds].sort(),
      );
      expect(fetched?.post?.unitsOfWork).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            accountId: seed.accountAId,
            state: UnitOfWorkState.SUCCEEDED,
            evicted: true,
            url: 'https://example.test/post/1',
          }),
          expect.objectContaining({
            accountId: seed.accountBId,
            state: UnitOfWorkState.PENDING,
            evicted: false,
          }),
        ]),
      );
    });

    it('findAll hydrates the same graph for every row', async () => {
      await seedFullGraph();
      const all = await repos.submission.findAll();
      expect(all).toHaveLength(1);
      expect(all[0].files).toHaveLength(2);
      expect(all[0].options).toHaveLength(2);
      expect(all[0].post?.id).toBeDefined();
      expect(all[0].post?.unitsOfWork).toHaveLength(2);
    });

    it('newly inserted submission with no children has empty arrays and no post', async () => {
      const empty = await repos.submission.insert({
        type: SubmissionType.MESSAGE,
        isScheduled: false,
        isTemplate: false,
        isMultiSubmission: false,
        isArchived: false,
        isInitialized: false,
        schedule: { scheduleType: ScheduleType.NONE },
        metadata: {} as ISubmissionMetadata,
        order: 0,
      });
      expect(empty.files).toEqual([]);
      expect(empty.options).toEqual([]);
      expect(empty.post).toBeUndefined();
    });

    it('getSubmissionName returns the default option title from the hydrated graph', async () => {
      const seed = await seedFullGraph();
      const fetched = await repos.submission.findById(seed.submissionId);
      expect(fetched?.getSubmissionName()).toBe('Default Title');
    });
  });

  // ---------------------------------------------------------------------
  // override path
  // ---------------------------------------------------------------------

  describe('relation overrides', () => {
    it('find({ with: {} }) returns scalar-only rows (no relations loaded)', async () => {
      await seedFullGraph();
      const [row] = await repos.submission.find({ with: {} });
      expect(row.files).toBeUndefined();
      expect(row.options).toBeUndefined();
      expect(row.post).toBeUndefined();
    });

    it('find({ with: { files: true } }) loads only the requested relation', async () => {
      const seed = await seedFullGraph();
      const [row] = await repos.submission.find({ with: { files: true } });
      expect(row.files).toHaveLength(2);
      expect(row.options).toBeUndefined();
      expect(row.post).toBeUndefined();
      expect(row.files.map((f) => f.id).sort()).toEqual(
        [...seed.fileIds].sort(),
      );
    });
  });

  // ---------------------------------------------------------------------
  // cascade deletes
  // ---------------------------------------------------------------------

  describe('cascade behaviour on delete', () => {
    it('deleting a submission cascades to files, options, post, and units of work', async () => {
      const seed = await seedFullGraph();

      await repos.submission.deleteById([seed.submissionId]);

      expect(await repos.submission.findById(seed.submissionId)).toBeNull();

      // files cascade directly off submission
      for (const id of seed.fileIds) {
        // eslint-disable-next-line no-await-in-loop
        expect(await repos.file.findById(id)).toBeNull();
      }

      // options cascade directly off submission
      expect(await repos.options.findById(seed.optionsIds.default)).toBeNull();
      expect(
        await repos.options.findById(seed.optionsIds.secondary),
      ).toBeNull();

      // current post cascades directly off submission
      expect(await repos.post.findById(seed.postId)).toBeNull();

      for (const id of seed.unitIds) {
        // eslint-disable-next-line no-await-in-loop
        expect(await repos.unitOfWork.findById(id)).toBeNull();
      }

      // accounts are NOT cascaded — they exist independently of submissions
      expect(await repos.account.findById(seed.accountAId)).not.toBeNull();
      expect(await repos.account.findById(seed.accountBId)).not.toBeNull();
    });
  });
});
