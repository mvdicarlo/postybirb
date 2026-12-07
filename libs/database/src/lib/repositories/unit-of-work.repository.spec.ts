import type { ISubmissionMetadata } from '@postybirb/types';
import {
    ScheduleType,
    SubmissionType,
    UnitOfWorkState,
} from '@postybirb/types';
import { AccountRepository } from './account.repository';
import { createTestRepositories } from './base/test-utils';
import { PostRepository } from './post.repository';
import { SubmissionRepository } from './submission.repository';
import { UnitOfWorkRepository } from './unit-of-work.repository';

describe('UnitOfWorkRepository', () => {
  const repos = createTestRepositories({
    account: AccountRepository,
    post: PostRepository,
    submission: SubmissionRepository,
    unitOfWork: UnitOfWorkRepository,
  });

  async function seedDependencies() {
    const account = await repos.account.insert({
      name: 'account',
      website: 'website',
      groups: [],
    });
    const submission = await repos.submission.insert({
      type: SubmissionType.FILE,
      isScheduled: false,
      isTemplate: false,
      isMultiSubmission: false,
      isArchived: false,
      isInitialized: false,
      schedule: { scheduleType: ScheduleType.NONE },
      metadata: {} as ISubmissionMetadata,
      order: 0,
    });
    const post = await repos.post.insert({ submissionId: submission.id });
    return { account, post, submission };
  }

  it('persists defaults and JSON data', async () => {
    const { account, post, submission } = await seedDependencies();
    const unitOfWork = await repos.unitOfWork.insert({
      postId: post.id,
      submissionId: submission.id,
      accountId: account.id,
      data: { request: true },
      response: { status: 201 },
    });

    const fetched = await repos.unitOfWork.findById(unitOfWork.id);
    expect(fetched?.attempt).toBe(0);
    expect(fetched?.evicted).toBe(false);
    expect(fetched?.state).toBe(UnitOfWorkState.NEW);
    expect(fetched?.data).toEqual({ request: true });
    expect(fetched?.response).toEqual({ status: 201 });
  });

  it('deleting an account cascades to its units of work', async () => {
    const { account, post, submission } = await seedDependencies();
    const unitOfWork = await repos.unitOfWork.insert({
      postId: post.id,
      submissionId: submission.id,
      accountId: account.id,
    });

    await repos.account.deleteById([account.id]);
    expect(await repos.unitOfWork.findById(unitOfWork.id)).toBeNull();
  });

  describe('clearOldPostingData', () => {
    const cutoff = '2026-11-16T12:00:00.000Z';

    it.each([
      {
        state: UnitOfWorkState.SUCCEEDED,
        evicted: false,
        data: { request: 'large request' },
        response: {
          sourceUrl: 'https://example.com/post',
          sourceUrls: ['https://example.com/other'],
          additionalInfo: { body: 'large response' },
          instanceId: 'website',
        },
        retained: {
          sourceUrl: 'https://example.com/post',
          sourceUrls: ['https://example.com/other'],
        },
      },
      {
        state: UnitOfWorkState.FAILED,
        evicted: false,
        data: null,
        response: {
          error: 'failed',
          exception: { message: 'failed', stack: 'large stack' },
          message: 'failure message',
          stage: 'upload',
        },
        retained: undefined,
      },
      {
        state: UnitOfWorkState.CANCELLED,
        evicted: true,
        data: { request: 'large request' },
        response: null,
        retained: undefined,
      },
    ])(
      'clears old $state payloads without changing status, URLs, or timestamps',
      async ({ state, evicted, data, response, retained }) => {
        const { account, post, submission } = await seedDependencies();
        const updatedAt = '2026-11-16T11:59:59.999Z';
        const unit = await repos.unitOfWork.insert({
          postId: post.id,
          submissionId: submission.id,
          accountId: account.id,
          createdAt: '2026-10-01T00:00:00.000Z',
          updatedAt,
          state,
          evicted,
          url: 'https://example.com/post',
          data,
          response,
        });

        expect(await repos.unitOfWork.clearOldPostingData(cutoff)).toBe(1);
        const fetched = await repos.unitOfWork.findByIdOrThrow(unit.id);
        expect(fetched.data).toBeUndefined();
        expect(fetched.response).toEqual(retained);
        expect(fetched.state).toBe(state);
        expect(fetched.evicted).toBe(evicted);
        expect(fetched.url).toBe(unit.url);
        expect(fetched.createdAt).toBe(unit.createdAt);
        expect(fetched.updatedAt).toBe(updatedAt);
        expect(await repos.unitOfWork.clearOldPostingData(cutoff)).toBe(0);
      },
    );

    it('keeps payloads updated at or after the cutoff, even for old records', async () => {
      const { account, post, submission } = await seedDependencies();
      const units = await repos.unitOfWork.insert(
        [cutoff, '2026-11-30T12:00:00.000Z'].map((updatedAt) => ({
          postId: post.id,
          submissionId: submission.id,
          accountId: account.id,
          createdAt: '2026-10-01T00:00:00.000Z',
          updatedAt,
          state: UnitOfWorkState.FAILED,
          data: { request: 'keep' },
          response: { error: 'keep' },
        })),
      );

      expect(await repos.unitOfWork.clearOldPostingData(cutoff)).toBe(0);
      for (const unit of units) {
        expect(
          (await repos.unitOfWork.findByIdOrThrow(unit.id)).toObject(),
        ).toEqual(unit.toObject());
      }
    });

    it('does not rewrite old responses that already contain only source URLs', async () => {
      const { account, post, submission } = await seedDependencies();
      const unit = await repos.unitOfWork.insert({
        postId: post.id,
        submissionId: submission.id,
        accountId: account.id,
        updatedAt: '2026-10-01T00:00:00.000Z',
        response: { sourceUrl: 'https://example.com/post' },
      });

      expect(await repos.unitOfWork.clearOldPostingData(cutoff)).toBe(0);
      expect(
        (await repos.unitOfWork.findByIdOrThrow(unit.id)).toObject(),
      ).toEqual(unit.toObject());
    });
  });
});