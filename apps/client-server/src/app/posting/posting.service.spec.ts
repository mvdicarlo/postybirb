import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  AccountRepository,
  clearDatabase,
  PostRepository,
  SubmissionFileRepository,
  SubmissionRepository,
  UnitOfWorkRepository,
  WebsiteOptionsRepository,
} from '@postybirb/database';
import type { PostyBirbLogger } from '@postybirb/logger';
import type {
  ISubmissionMetadata,
  IWebsiteFormFields,
  SubmissionId,
} from '@postybirb/types';
import {
  DefaultSubmissionFileMetadata,
  ScheduleType,
  SettingsConstants,
  SubmissionType,
  UnitOfWorkState,
} from '@postybirb/types';
import { SettingsService } from '../settings/settings.service';
import { SUBMISSION_PROJECTION_CHANGED } from '../submission/submission.events';
import { WebsiteRegistryService } from '../websites/website-registry.service';
import { PostingManager } from './posting-manager';
import { PostingRateLimiterService } from './posting-rate-limiter.service';
import { PostingService } from './posting.service';

describe('PostingService', () => {
  let service: PostingService;
  let accountRepository: AccountRepository;
  let postRepository: PostRepository;
  let fileRepository: SubmissionFileRepository;
  let submissionRepository: SubmissionRepository;
  let unitOfWorkRepository: UnitOfWorkRepository;
  let websiteOptionsRepository: WebsiteOptionsRepository;
  let postingManager: {
    submit: jest.Mock;
    cancel: jest.Mock;
    isAccepted: jest.Mock;
  };
  let websiteRegistry: {
    ensureInstance: jest.Mock;
    findInstance: jest.Mock;
  };
  let postingRateLimiter: {
    initialize: jest.Mock;
  };
  let settingsService: {
    getDefaultSettings: jest.Mock;
    update: jest.Mock;
  };
  let eventEmitter: {
    emit: jest.Mock;
  };

  beforeEach(async () => {
    clearDatabase();
    postingManager = {
      submit: jest.fn().mockResolvedValue(true),
      cancel: jest.fn().mockResolvedValue(true),
      isAccepted: jest.fn().mockReturnValue(false),
    };
    websiteRegistry = {
      ensureInstance: jest.fn().mockResolvedValue({
        decoratedProps: {
          fileOptions: { fileBatchSize: 1 },
        },
      }),
      findInstance: jest.fn().mockReturnValue({
        decoratedProps: {
          fileOptions: { acceptsExternalSourceUrls: false },
        },
      }),
    };
    postingRateLimiter = {
      initialize: jest.fn().mockResolvedValue(undefined),
    };
    const defaultSettings = {
      id: 'settings-1',
      settings: { ...SettingsConstants.DEFAULT_SETTINGS, queuePaused: false },
    };
    settingsService = {
      getDefaultSettings: jest.fn().mockResolvedValue(defaultSettings),
      update: jest.fn().mockImplementation(async (_settingsId, update) => {
        Object.assign(defaultSettings, update);
        return defaultSettings;
      }),
    };
    eventEmitter = {
      emit: jest.fn(),
    };
    service = new PostingService(
      postingManager as unknown as PostingManager,
      websiteRegistry as unknown as WebsiteRegistryService,
      postingRateLimiter as unknown as PostingRateLimiterService,
      settingsService as unknown as SettingsService,
      eventEmitter as unknown as EventEmitter2,
    );
    // A fresh service is paused by its startup lock.
    await service.unpausePosts();
    settingsService.update.mockClear();
    accountRepository = new AccountRepository();
    postRepository = new PostRepository();
    fileRepository = new SubmissionFileRepository();
    submissionRepository = new SubmissionRepository();
    unitOfWorkRepository = new UnitOfWorkRepository();
    websiteOptionsRepository = new WebsiteOptionsRepository();
  });

  afterEach(() => {
    clearDatabase();
  });

  async function seedSubmission(dependsOn: SubmissionId[] = []) {
    return submissionRepository.insert({
      type: SubmissionType.FILE,
      isScheduled: false,
      isTemplate: false,
      isMultiSubmission: false,
      isArchived: false,
      isInitialized: true,
      schedule: { scheduleType: ScheduleType.NONE },
      metadata: {} as ISubmissionMetadata,
      dependsOn,
      order: 0,
    });
  }

  async function seedAccount(name: string) {
    return accountRepository.insert({
      name,
      website: name,
      groups: [],
    });
  }

  async function seedScheduledSubmission(
    scheduleType: ScheduleType,
    scheduledFor = new Date(Date.now() - 1_000).toISOString(),
    cron?: string,
  ) {
    return submissionRepository.insert({
      type: SubmissionType.FILE,
      isScheduled: true,
      isTemplate: false,
      isMultiSubmission: false,
      isArchived: false,
      isInitialized: true,
      schedule: { scheduleType, scheduledFor, cron },
      metadata: {} as ISubmissionMetadata,
      dependsOn: [],
      order: 0,
    });
  }

  it('starts posting data cleanup without awaiting it during module initialization', async () => {
    let finishCleanup!: () => void;
    const cleanup = jest.spyOn(service, 'clearOldPostingData').mockReturnValue(
      new Promise<void>((resolve) => {
        finishCleanup = resolve;
      }),
    );

    expect(service.onModuleInit()).toBeUndefined();
    expect(cleanup).toHaveBeenCalledTimes(1);

    finishCleanup();
    await cleanup.mock.results[0].value;
  });

  it('cleans posting data using a cutoff exactly two weeks before now', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(
      new Date('2026-11-30T12:00:00.000Z').getTime(),
    );
    const cleanup = jest
      .spyOn(UnitOfWorkRepository.prototype, 'clearOldPostingData')
      .mockResolvedValue(0);
    try {
      await service.clearOldPostingData();
      expect(cleanup).toHaveBeenCalledWith('2026-11-16T12:00:00.000Z');
    } finally {
      cleanup.mockRestore();
      now.mockRestore();
    }
  });

  it('logs cleanup failures without rejecting the background startup task', async () => {
    const error = new Error('cleanup failed');
    const cleanup = jest
      .spyOn(UnitOfWorkRepository.prototype, 'clearOldPostingData')
      .mockRejectedValue(error);
    const logger = Reflect.get(service, 'logger') as PostyBirbLogger;
    const logError = jest.spyOn(logger, 'withError').mockReturnValue(logger);
    const logMessage = jest.spyOn(logger, 'error').mockImplementation(() => {});
    try {
      await expect(service.clearOldPostingData()).resolves.toBeUndefined();
      expect(logError).toHaveBeenCalledWith(error);
      expect(logMessage).toHaveBeenCalledWith('Failed to clear old posting data');
    } finally {
      cleanup.mockRestore();
      logError.mockRestore();
      logMessage.mockRestore();
    }
  });

  it('runs due schedules oldest first while skipping active and future posts', async () => {
    const now = Date.now();
    const completedRecurring = await seedScheduledSubmission(
      ScheduleType.RECURRING,
      new Date(now - 2_000).toISOString(),
      '* * * * * *',
    );
    const newSingle = await seedScheduledSubmission(
      ScheduleType.SINGLE,
      new Date(now - 1_000).toISOString(),
    );
    const activeSingle = await seedScheduledSubmission(
      ScheduleType.SINGLE,
      new Date(now - 3_000).toISOString(),
    );
    await seedScheduledSubmission(
      ScheduleType.SINGLE,
      new Date(now + 60_000).toISOString(),
    );
    await postRepository.insert({
      submissionId: completedRecurring.id,
      completed: true,
    });
    await postRepository.insert({ submissionId: activeSingle.id });
    const scheduled: string[] = [];
    jest
      .spyOn(service, 'scheduleRecurringTypeSubmission')
      .mockImplementation(async (submission) => {
        scheduled.push(submission.id);
      });
    jest
      .spyOn(service, 'scheduleSingleTypeSubmission')
      .mockImplementation(async (submission) => {
        scheduled.push(submission.id);
      });

    const nodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    try {
      await service.handleScheduledSubmissions();
    } finally {
      process.env.NODE_ENV = nodeEnv;
    }

    expect(scheduled).toEqual([completedRecurring.id, newSingle.id]);
  });

  it('schedules a single submission and waits for it to be unscheduled', async () => {
    const submission = await seedScheduledSubmission(ScheduleType.SINGLE);
    const post = await postRepository.insert({ submissionId: submission.id });
    const postSubmission = jest.spyOn(service, 'post').mockResolvedValue(post);
    const serviceSubmissionRepository = Reflect.get(
      service,
      'submissionRepository',
    ) as SubmissionRepository;
    let resolveUpdate!: (updated: typeof submission) => void;
    const updatePromise = new Promise<typeof submission>((resolve) => {
      resolveUpdate = resolve;
    });
    let markUpdateStarted!: () => void;
    const updateStarted = new Promise<void>((resolve) => {
      markUpdateStarted = resolve;
    });
    const update = jest
      .spyOn(serviceSubmissionRepository, 'update')
      .mockImplementation(() => {
        markUpdateStarted();
        return updatePromise;
      });
    let completed = false;

    const scheduling = service
      .scheduleSingleTypeSubmission(submission)
      .then(() => {
        completed = true;
      });
    await Promise.race([updateStarted, scheduling]);

    expect(update).toHaveBeenCalledWith(submission.id, {
      isScheduled: false,
    });
    expect(postSubmission).toHaveBeenCalledWith(submission.id);
    expect(completed).toBe(false);

    resolveUpdate(submission);
    await scheduling;
    expect(completed).toBe(true);
  });

  it('schedules a single submission and persists its post', async () => {
    const submission = await seedScheduledSubmission(ScheduleType.SINGLE);
    const account = await seedAccount('scheduled-single-account');
    await websiteOptionsRepository.insert({
      accountId: account.id,
      submissionId: submission.id,
      data: {} as IWebsiteFormFields,
      isDefault: false,
    });

    await service.scheduleSingleTypeSubmission(submission);

    await expect(
      submissionRepository.findByIdOrThrow(submission.id),
    ).resolves.toMatchObject({ isScheduled: false });
    const post = await service.getPost(submission.id);
    expect(post).toMatchObject({ completed: false, cancelled: false });
    expect(post?.unitsOfWork).toHaveLength(1);
    expect(post?.unitsOfWork[0]).toMatchObject({
      accountId: account.id,
      state: UnitOfWorkState.PENDING,
      evicted: false,
    });
  });

  it('advances a recurring submission with a fresh generation of work', async () => {
    const scheduledFor = new Date(Date.now() - 1_000).toISOString();
    const submission = await seedScheduledSubmission(
      ScheduleType.RECURRING,
      scheduledFor,
      '* * * * * *',
    );
    const account = await seedAccount('scheduled-recurring-account');
    const secondAccount = await seedAccount(
      'second-scheduled-recurring-account',
    );
    await websiteOptionsRepository.insert({
      accountId: account.id,
      submissionId: submission.id,
      data: {} as IWebsiteFormFields,
      isDefault: false,
    });
    await websiteOptionsRepository.insert({
      accountId: secondAccount.id,
      submissionId: submission.id,
      data: {} as IWebsiteFormFields,
      isDefault: false,
    });
    const post = await postRepository.insert({
      submissionId: submission.id,
      completed: true,
    });
    const previousWork = await unitOfWorkRepository.insert({
      postId: post.id,
      submissionId: submission.id,
      accountId: account.id,
      state: UnitOfWorkState.SUCCEEDED,
    });
    const secondPreviousWork = await unitOfWorkRepository.insert({
      postId: post.id,
      submissionId: submission.id,
      accountId: secondAccount.id,
      state: UnitOfWorkState.SUCCEEDED,
    });
    await submissionRepository.update(submission.id, { isScheduled: true });

    const schedulingStartedAt = Date.now();
    await service.scheduleRecurringTypeSubmission(submission);

    const updatedSubmission = await submissionRepository.findByIdOrThrow(
      submission.id,
    );
    expect(updatedSubmission.isScheduled).toBe(true);
    expect(updatedSubmission.schedule.scheduledFor).not.toBe(scheduledFor);
    expect(
      new Date(updatedSubmission.schedule.scheduledFor as string).getTime(),
    ).toBeGreaterThan(schedulingStartedAt);
    const updatedPost = await postRepository.findByIdOrThrow(post.id);
    expect(updatedPost).toMatchObject({ completed: false, cancelled: false });
    expect(updatedPost.unitsOfWork).toHaveLength(4);
    for (const previous of [previousWork, secondPreviousWork]) {
      expect(
        updatedPost.unitsOfWork.find((unit) => unit.id === previous.id),
      ).toMatchObject({
        state: UnitOfWorkState.SUCCEEDED,
        evicted: true,
      });
    }
    for (const accountId of [account.id, secondAccount.id]) {
      expect(
        updatedPost.unitsOfWork.find(
          (unit) =>
            unit.id !== previousWork.id &&
            unit.id !== secondPreviousWork.id &&
            unit.accountId === accountId,
        ),
      ).toMatchObject({
        state: UnitOfWorkState.PENDING,
        evicted: false,
      });
    }
  });

  it('unschedules a recurring submission that has no cron expression', async () => {
    const submission = await seedScheduledSubmission(ScheduleType.RECURRING);

    await service.scheduleRecurringTypeSubmission(submission);

    await expect(
      submissionRepository.findByIdOrThrow(submission.id),
    ).resolves.toMatchObject({ isScheduled: false });
  });

  it('gets the post by its submission relationship', async () => {
    const submission = await seedSubmission();
    const post = await postRepository.insert({ submissionId: submission.id });

    const result = await service.getPost(submission.id);

    expect(result?.id).toBe(post.id);
  });

  it('holds posting until the startup lock is released', async () => {
    const pausedService = new PostingService(
      postingManager as unknown as PostingManager,
      websiteRegistry as unknown as WebsiteRegistryService,
      postingRateLimiter as unknown as PostingRateLimiterService,
      settingsService as unknown as SettingsService,
    );
    const submission = await seedSubmission();
    const account = await seedAccount('startup-lock-account');
    const post = await postRepository.insert({ submissionId: submission.id });
    await unitOfWorkRepository.insert({
      postId: post.id,
      submissionId: submission.id,
      accountId: account.id,
      batch: 'ready-batch',
      state: UnitOfWorkState.NEW,
    });

    await expect(pausedService.arePostsPaused()).resolves.toBe(true);
    await pausedService.handlePendingWork();
    expect(postingManager.submit).not.toHaveBeenCalled();

    await pausedService.unpausePosts();

    await expect(pausedService.arePostsPaused()).resolves.toBe(false);
    await pausedService.handlePendingWork();
    expect(postingManager.submit).toHaveBeenCalledWith(post.id);
  });

  it('keeps manually staged posts paused until posting is resumed', async () => {
    const submission = await seedSubmission();
    const account = await seedAccount('paused-account');
    await websiteOptionsRepository.insert({
      accountId: account.id,
      submissionId: submission.id,
      data: {} as IWebsiteFormFields,
      isDefault: false,
    });

    await service.pausePosts();
    const post = await service.post(submission.id);
    await expect(service.arePostsPaused()).resolves.toBe(true);
    await expect(settingsService.getDefaultSettings()).resolves.toMatchObject({
      settings: { queuePaused: true },
    });
    await service.handlePendingWork();
    expect(postingManager.submit).not.toHaveBeenCalled();

    await service.unpausePosts();
    await expect(service.arePostsPaused()).resolves.toBe(false);
    await service.handlePendingWork();
    expect(postingManager.submit).toHaveBeenCalledWith(post.id);
  });

  it('honors the saved pause setting after a new service startup lock expires', async () => {
    await service.pausePosts();
    const restartedService = new PostingService(
      postingManager as unknown as PostingManager,
      websiteRegistry as unknown as WebsiteRegistryService,
      postingRateLimiter as unknown as PostingRateLimiterService,
      settingsService as unknown as SettingsService,
    );
    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 180_000);

    try {
      await expect(restartedService.arePostsPaused()).resolves.toBe(true);
    } finally {
      clock.mockRestore();
    }
  });

  it('stops dispatching later posts when paused during a pending-work scan', async () => {
    for (const name of ['first-paused-account', 'second-paused-account']) {
      const submission = await seedSubmission();
      const account = await seedAccount(name);
      const post = await postRepository.insert({ submissionId: submission.id });
      await unitOfWorkRepository.insert({
        postId: post.id,
        submissionId: submission.id,
        accountId: account.id,
        state: UnitOfWorkState.PENDING,
      });
    }
    postingManager.submit.mockImplementationOnce(async () => {
      await service.pausePosts();
      return true;
    });

    await service.handlePendingWork();

    expect(postingManager.submit).toHaveBeenCalledTimes(1);
  });

  it('dry runs the work that would run without persisting it', async () => {
    const submission = await seedSubmission();
    const account = await seedAccount('dry-run-account');
    await websiteOptionsRepository.insert({
      accountId: account.id,
      submissionId: submission.id,
      data: {} as IWebsiteFormFields,
      isDefault: false,
    });

    const result = await service.dryRun(submission.id);

    expect(result.paused).toBe(false);
    expect(result.pauseReason).toBeNull();
    expect(result.dependenciesCompleted).toBe(true);
    expect(result.executableWork.map((unit) => unit.compositeKey)).toEqual([
      `${submission.id}:${account.id}:`,
    ]);
    expect(result.deferredWork).toEqual([]);
    expect(result.remainingWork).toHaveLength(1);
    await expect(service.getPost(submission.id)).resolves.toBeNull();
    await expect(unitOfWorkRepository.findAll()).resolves.toEqual([]);
  });

  it('reports startup grace until the two-minute period expires without ending it during preview', async () => {
    const submission = await seedSubmission();
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);

    try {
      const restartedService = new PostingService(
        postingManager as unknown as PostingManager,
        websiteRegistry as unknown as WebsiteRegistryService,
        postingRateLimiter as unknown as PostingRateLimiterService,
        settingsService as unknown as SettingsService,
      );

      await expect(restartedService.dryRun(submission.id)).resolves.toMatchObject({
        paused: true,
        pauseReason: 'startup',
      });
      await expect(restartedService.arePostsPaused()).resolves.toBe(true);
      await expect(restartedService.getPost(submission.id)).resolves.toBeNull();

      clock.mockReturnValue(now + 120_000);
      await expect(restartedService.dryRun(submission.id)).resolves.toMatchObject({
        paused: false,
        pauseReason: null,
      });
    } finally {
      clock.mockRestore();
    }
  });

  it.each([false, true])(
    'ends startup grace on posting while preserving manual pause=%s',
    async (manuallyPaused) => {
      const submission = await seedSubmission();
      const restartedService = new PostingService(
        postingManager as unknown as PostingManager,
        websiteRegistry as unknown as WebsiteRegistryService,
        postingRateLimiter as unknown as PostingRateLimiterService,
        settingsService as unknown as SettingsService,
      );
      if (manuallyPaused) await restartedService.pausePosts();

      await expect(restartedService.dryRun(submission.id)).resolves.toMatchObject({
        paused: true,
        pauseReason: manuallyPaused ? 'manual' : 'startup',
      });

      await restartedService.post(submission.id);

      await expect(restartedService.dryRun(submission.id)).resolves.toMatchObject({
        paused: manuallyPaused,
        pauseReason: manuallyPaused ? 'manual' : null,
      });
      await expect(restartedService.arePostsPaused()).resolves.toBe(manuallyPaused);
    },
  );

  it('dry runs rate limited work as deferred', async () => {
    const submission = await seedSubmission();
    const account = await seedAccount('dry-run-deferred-account');
    await websiteOptionsRepository.insert({
      accountId: account.id,
      submissionId: submission.id,
      data: {} as IWebsiteFormFields,
      isDefault: false,
    });
    const post = await postRepository.insert({ submissionId: submission.id });
    await unitOfWorkRepository.insert({
      postId: post.id,
      submissionId: submission.id,
      accountId: account.id,
      batch: 'deferred-batch',
      state: UnitOfWorkState.RATE_LIMITED,
      rateLimitedUntil: new Date(Date.now() + 60_000).toISOString(),
    });

    const result = await service.dryRun(submission.id);

    expect(result.executableWork).toEqual([]);
    expect(result.deferredWork).toHaveLength(1);
  });

  it('dry runs nothing as executable while a dependency is incomplete', async () => {
    const dependency = await seedSubmission();
    const submission = await seedSubmission([dependency.id]);
    const account = await seedAccount('dry-run-dependency-account');
    await websiteOptionsRepository.insert({
      accountId: account.id,
      submissionId: submission.id,
      data: {} as IWebsiteFormFields,
      isDefault: false,
    });

    const result = await service.dryRun(submission.id);

    expect(result.dependenciesCompleted).toBe(false);
    expect(result.executableWork).toEqual([]);
    expect(result.deferredWork).toHaveLength(1);
  });

  it('returns all potential work as remaining when no post exists', async () => {
    const submission = await seedSubmission();
    const account = await seedAccount('new-account');
    const file = await fileRepository.insert({
      submissionId: submission.id,
      fileName: 'image.png',
      hash: 'hash-1',
      mimeType: 'image/png',
      size: 1,
      width: 1,
      height: 1,
      hasThumbnail: false,
      metadata: DefaultSubmissionFileMetadata(),
    });
    await websiteOptionsRepository.insert({
      accountId: account.id,
      submissionId: submission.id,
      data: {} as IWebsiteFormFields,
      isDefault: false,
    });

    const result = await service.getIncompleteWork(submission.id);

    expect(result.remainingWork.map((unit) => unit.compositeKey)).toEqual([
      `${submission.id}:${account.id}:${file.id}`,
    ]);
    expect(result.removedWork).toEqual([]);
    expect(result.evicted).toEqual([]);
  });

  it('assigns ordered file work to shared website-sized batches', async () => {
    const submission = await seedSubmission();
    const account = await seedAccount('batched-account');
    const files = await fileRepository.insert(
      [3, 0, 4, 1, 2].map((order) => ({
        submissionId: submission.id,
        fileName: `image-${order}.png`,
        hash: `hash-${order}`,
        mimeType: 'image/png',
        size: 1,
        width: 1,
        height: 1,
        hasThumbnail: false,
        order,
        metadata: {
          ...DefaultSubmissionFileMetadata(),
          ignoredWebsites: order === 1 ? [account.id] : [],
        },
      })),
    );
    await websiteOptionsRepository.insert({
      accountId: account.id,
      submissionId: submission.id,
      data: {} as IWebsiteFormFields,
      isDefault: false,
    });
    websiteRegistry.ensureInstance.mockResolvedValue({
      decoratedProps: {
        fileOptions: { fileBatchSize: 2 },
      },
    });

    const result = await service.getIncompleteWork(submission.id);

    const filesByOrder = new Map(files.map((file) => [file.order, file]));
    expect(result.remainingWork.map((unit) => unit.fileId)).toEqual([
      filesByOrder.get(0)?.id,
      filesByOrder.get(2)?.id,
      filesByOrder.get(3)?.id,
      filesByOrder.get(4)?.id,
    ]);
    const batches = result.remainingWork.map((unit) => unit.batch);
    const uuidV4 =
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    expect(batches[0]).toMatch(uuidV4);
    expect(batches[0]).toBe(batches[1]);
    expect(batches[2]).toMatch(uuidV4);
    expect(batches[2]).toBe(batches[3]);
    expect(batches[2]).not.toBe(batches[0]);
  });

  it('returns unfinished existing and new work by composite key', async () => {
    const submission = await seedSubmission();
    const sharedAccount = await seedAccount('shared-account');
    const removedAccount = await seedAccount('removed-account');
    const addedAccount = await seedAccount('added-account');
    const file = await fileRepository.insert({
      submissionId: submission.id,
      fileName: 'image.png',
      hash: 'hash-1',
      mimeType: 'image/png',
      size: 1,
      width: 1,
      height: 1,
      hasThumbnail: false,
      metadata: {
        ...DefaultSubmissionFileMetadata(),
        ignoredWebsites: [removedAccount.id],
      },
    });
    await websiteOptionsRepository.insert(
      [sharedAccount, removedAccount, addedAccount].map((account) => ({
        accountId: account.id,
        submissionId: submission.id,
        data: {} as IWebsiteFormFields,
        isDefault: false,
      })),
    );
    const post = await postRepository.insert({
      submissionId: submission.id,
      cancelled: true,
    });
    const [sharedWork, removedWork] = await unitOfWorkRepository.insert([
      {
        postId: post.id,
        submissionId: submission.id,
        accountId: sharedAccount.id,
        fileId: file.id,
        fileHash: file.hash,
      },
      {
        postId: post.id,
        submissionId: submission.id,
        accountId: removedAccount.id,
        fileId: file.id,
        fileHash: file.hash,
      },
    ]);

    const result = await service.getIncompleteWork(submission.id);

    expect(result.remainingWork.map((unit) => unit.compositeKey)).toEqual([
      `${submission.id}:${sharedAccount.id}:${file.id}`,
      `${submission.id}:${addedAccount.id}:${file.id}`,
    ]);
    expect(result.removedWork).toHaveLength(1);
    expect(result.removedWork[0].id).toBe(removedWork.id);
    expect(result.removedWork[0].compositeKey).toBe(
      `${submission.id}:${removedAccount.id}:${file.id}`,
    );
    expect(result.remainingWork.map((unit) => unit.id)).toContain(
      sharedWork.id,
    );
    expect(result.removedWork.map((unit) => unit.id)).not.toContain(
      sharedWork.id,
    );
    expect(result.evicted).toEqual([]);
  });

  it('targets a succeeded file without scheduling other incomplete work', async () => {
    const submission = await seedSubmission();
    const selectedAccount = await seedAccount('selected-account');
    const otherAccount = await seedAccount('other-account');
    const files = await fileRepository.insert([0, 1].map((order) => ({
      submissionId: submission.id, fileName: `image-${order}.png`,
      hash: `hash-${order}`, mimeType: 'image/png', size: 1, width: 1, height: 1,
      hasThumbnail: false, order, metadata: DefaultSubmissionFileMetadata(),
    })));
    await websiteOptionsRepository.insert([selectedAccount, otherAccount].map((account) => ({
      submissionId: submission.id, accountId: account.id,
      data: {} as IWebsiteFormFields, isDefault: false,
    })));
    const post = await postRepository.insert({ submissionId: submission.id, completed: true });
    const [succeeded, unfinished, otherSucceeded, otherPending] = await unitOfWorkRepository.insert([
      { accountId: selectedAccount.id, fileId: files[0].id, state: UnitOfWorkState.SUCCEEDED },
      { accountId: selectedAccount.id, fileId: files[1].id, state: UnitOfWorkState.FAILED },
      { accountId: otherAccount.id, fileId: files[0].id, state: UnitOfWorkState.SUCCEEDED },
      { accountId: otherAccount.id, fileId: files[1].id, state: UnitOfWorkState.PENDING },
    ].map((unit) => ({ ...unit, postId: post.id, submissionId: submission.id })));
    const targets = { [selectedAccount.id]: [files[0].id] };

    const preview = await service.dryRun(submission.id, {}, targets);
    expect(preview.remainingWork).toHaveLength(1);
    expect(preview.remainingWork[0]).toMatchObject({ accountId: selectedAccount.id, fileId: files[0].id });
    expect((await postRepository.findByIdOrThrow(post.id)).completed).toBe(true);

    const staged = await service.post(submission.id, {}, targets);
    const activePending = staged.unitsOfWork.filter((unit) => !unit.evicted && unit.state === UnitOfWorkState.PENDING);
    expect(activePending).toHaveLength(1);
    expect(activePending[0]).toMatchObject({ accountId: selectedAccount.id, fileId: files[0].id });
    expect(activePending[0].id).not.toBe(succeeded.id);
    for (const previous of [succeeded, unfinished, otherPending]) {
      expect(staged.unitsOfWork.find((unit) => unit.id === previous.id)).toMatchObject({ evicted: true, state: previous.state });
    }
    expect(staged.unitsOfWork.find((unit) => unit.id === otherSucceeded.id)).toMatchObject({ evicted: false, state: UnitOfWorkState.SUCCEEDED });
  });

  it.each(Object.values(UnitOfWorkState))('allows explicit account targeting after %s while retaining history', async (state) => {
    const submission = await seedSubmission();
    const account = await seedAccount('target-account');
    const excluded = await seedAccount('excluded-account');
    await websiteOptionsRepository.insert([account, excluded].map((entry) => ({
      accountId: entry.id, submissionId: submission.id, isDefault: false, data: {} as IWebsiteFormFields,
    })));
    const post = await postRepository.insert({ submissionId: submission.id, completed: true });
    const previous = await unitOfWorkRepository.insert({
      postId: post.id, submissionId: submission.id, accountId: account.id, state,
      response: { message: 'Previous result' },
    });
    const staged = await service.post(submission.id, {}, { [account.id]: [] });
    expect(staged.unitsOfWork.filter((unit) => !unit.evicted)).toEqual([
      expect.objectContaining({ accountId: account.id, state: UnitOfWorkState.PENDING }),
    ]);
    expect(staged.unitsOfWork.find((unit) => unit.id === previous.id)).toMatchObject({
      evicted: true, state, response: { message: 'Previous result' },
    });
  });

  it.each([{}, { unknown: [] }, { unknown: ['foreign-file'] }, { unknown: 'not-an-array' }, null])(
    'rejects invalid target selections without opening a post (%j)', async (targets) => {
      const submission = await seedSubmission();
      await expect(service.post(submission.id, {}, targets as never)).rejects.toThrow();
      expect(await service.getPost(submission.id)).toBeNull();
    },
  );

  it('keeps account-wide targets within eligible files and rejects ignored files', async () => {
    const submission = await seedSubmission();
    const account = await seedAccount('target-account');
    await websiteOptionsRepository.insert({
      accountId: account.id, submissionId: submission.id, isDefault: false, data: {} as IWebsiteFormFields,
    });
    const files = await fileRepository.insert([false, true].map((ignored) => ({
      submissionId: submission.id, fileName: `${ignored}.png`, hash: `${ignored}`, mimeType: 'image/png',
      size: 1, width: 1, height: 1, hasThumbnail: false,
      metadata: { ...DefaultSubmissionFileMetadata(), ignoredWebsites: ignored ? [account.id] : [] },
    })));
    const preview = await service.dryRun(submission.id, {}, { [account.id]: [] });
    expect(preview.remainingWork.map((unit) => unit.fileId)).toEqual([files[0].id]);
    await expect(service.post(submission.id, {}, { [account.id]: [files[1].id] })).rejects.toThrow();
    expect(await service.getPost(submission.id)).toBeNull();
  });

  it('rejects an unavailable file on a configured account without changing history', async () => {
    const submission = await seedSubmission();
    const account = await seedAccount('target-account');
    await websiteOptionsRepository.insert({ accountId: account.id, submissionId: submission.id, isDefault: false, data: {} as IWebsiteFormFields });
    const post = await postRepository.insert({ submissionId: submission.id, completed: true });
    await expect(service.post(submission.id, {}, { [account.id]: ['foreign-file'] })).rejects.toThrow();
    expect((await postRepository.findByIdOrThrow(post.id)).completed).toBe(true);
    postingManager.isAccepted.mockReturnValue(true);
    await expect(service.post(submission.id, {}, { [account.id]: [] })).rejects.toThrow('currently active');
  });

  it('skips succeeded work unless it is explicitly evicted', async () => {
    const submission = await seedSubmission();
    const account = await seedAccount('succeeded-account');
    const file = await fileRepository.insert({
      submissionId: submission.id,
      fileName: 'image.png',
      hash: 'hash-1',
      mimeType: 'image/png',
      size: 1,
      width: 1,
      height: 1,
      hasThumbnail: false,
      metadata: DefaultSubmissionFileMetadata(),
    });
    await websiteOptionsRepository.insert({
      accountId: account.id,
      submissionId: submission.id,
      data: {} as IWebsiteFormFields,
      isDefault: false,
    });
    const post = await postRepository.insert({ submissionId: submission.id });
    const succeeded = await unitOfWorkRepository.insert({
      postId: post.id,
      submissionId: submission.id,
      accountId: account.id,
      fileId: file.id,
      fileHash: file.hash,
      state: UnitOfWorkState.SUCCEEDED,
    });
    await postRepository.update(post.id, { completed: true });

    const unchanged = await service.getIncompleteWork(submission.id);

    expect(unchanged.remainingWork).toEqual([]);
    expect(unchanged.evicted).toEqual([]);

    const repost = await service.getIncompleteWork(submission.id, {
      [account.id]: [file.id],
    });

    expect(repost.evicted.map((unit) => unit.id)).toEqual([succeeded.id]);
    expect(repost.remainingWork).toHaveLength(1);
    expect(repost.remainingWork[0]).toMatchObject({
      postId: '',
      submissionId: submission.id,
      accountId: account.id,
      fileId: file.id,
      state: UnitOfWorkState.NEW,
    });
    expect(repost.remainingWork[0].id).not.toBe(succeeded.id);

    const persisted = await service.post(submission.id, {
      [account.id]: [file.id],
    });
    const historical = persisted.unitsOfWork.find(
      (unit) => unit.id === succeeded.id,
    );
    const replacement = persisted.unitsOfWork.find(
      (unit) => unit.id !== succeeded.id,
    );
    expect(historical).toMatchObject({
      state: UnitOfWorkState.SUCCEEDED,
      evicted: true,
    });
    expect(replacement).toMatchObject({
      postId: post.id,
      state: UnitOfWorkState.PENDING,
      evicted: false,
    });
  });

  it.each([UnitOfWorkState.FAILED, UnitOfWorkState.CANCELLED])(
    'reuses %s work as pending when a user starts the post again',
    async (state) => {
      const submission = await seedSubmission();
      const account = await seedAccount(
        `${state.toLowerCase()}-repost-account`,
      );
      await websiteOptionsRepository.insert({
        accountId: account.id,
        submissionId: submission.id,
        data: {} as IWebsiteFormFields,
        isDefault: false,
      });
      const post = await postRepository.insert({
        submissionId: submission.id,
        completed: true,
      });
      const previous = await unitOfWorkRepository.insert({
        postId: post.id,
        submissionId: submission.id,
        accountId: account.id,
        state,
      });

      const repost = await service.post(submission.id);

      expect(repost.completed).toBe(false);
      expect(repost.unitsOfWork).toHaveLength(1);
      expect(repost.unitsOfWork[0]).toMatchObject({
        id: previous.id,
        postId: post.id,
        submissionId: submission.id,
        accountId: account.id,
        state: UnitOfWorkState.PENDING,
        evicted: false,
      });
    },
  );

  it('evicts selected files or every unit for an account', async () => {
    const submission = await seedSubmission();
    const selectedFileAccount = await seedAccount('selected-file-account');
    const wholeAccount = await seedAccount('whole-account');
    const untouchedAccount = await seedAccount('untouched-account');
    const [firstFile, secondFile] = await fileRepository.insert([
      {
        submissionId: submission.id,
        fileName: 'first.png',
        hash: 'hash-1',
        mimeType: 'image/png',
        size: 1,
        width: 1,
        height: 1,
        hasThumbnail: false,
        metadata: DefaultSubmissionFileMetadata(),
      },
      {
        submissionId: submission.id,
        fileName: 'second.png',
        hash: 'hash-2',
        mimeType: 'image/png',
        size: 1,
        width: 1,
        height: 1,
        hasThumbnail: false,
        metadata: DefaultSubmissionFileMetadata(),
      },
    ]);
    const accounts = [selectedFileAccount, wholeAccount, untouchedAccount];
    await websiteOptionsRepository.insert(
      accounts.map((account) => ({
        accountId: account.id,
        submissionId: submission.id,
        data: {} as IWebsiteFormFields,
        isDefault: false,
      })),
    );
    const post = await postRepository.insert({ submissionId: submission.id });
    await unitOfWorkRepository.insert(
      accounts.flatMap((account) =>
        [firstFile, secondFile].map((file) => ({
          postId: post.id,
          submissionId: submission.id,
          accountId: account.id,
          fileId: file.id,
          fileHash: file.hash,
        })),
      ),
    );

    const result = await service.getIncompleteWork(submission.id, {
      [selectedFileAccount.id]: [firstFile.id],
      [wholeAccount.id]: [],
    });

    expect(result.remainingWork).toHaveLength(6);
    expect(result.removedWork).toEqual([]);
    expect(result.evicted.map((unit) => unit.compositeKey).sort()).toEqual(
      [
        `${submission.id}:${selectedFileAccount.id}:${firstFile.id}`,
        `${submission.id}:${wholeAccount.id}:${firstFile.id}`,
        `${submission.id}:${wholeAccount.id}:${secondFile.id}`,
      ].sort(),
    );
  });

  it('creates a post and its missing units of work', async () => {
    const submission = await seedSubmission();
    const account = await seedAccount('new-post-account');
    const file = await fileRepository.insert({
      submissionId: submission.id,
      fileName: 'image.png',
      hash: 'hash-1',
      mimeType: 'image/png',
      size: 1,
      width: 1,
      height: 1,
      hasThumbnail: false,
      metadata: DefaultSubmissionFileMetadata(),
    });
    await websiteOptionsRepository.insert({
      accountId: account.id,
      submissionId: submission.id,
      data: {} as IWebsiteFormFields,
      isDefault: false,
    });

    const result = await service.post(submission.id);

    expect(result.submissionId).toBe(submission.id);
    expect(result.completed).toBe(false);
    expect(result.cancelled).toBe(false);
    expect(result.unitsOfWork).toHaveLength(1);
    expect(result.unitsOfWork[0]).toMatchObject({
      postId: result.id,
      submissionId: submission.id,
      accountId: account.id,
      fileId: file.id,
      fileHash: file.hash,
      state: UnitOfWorkState.PENDING,
      evicted: false,
    });
    expect(result.unitsOfWork[0].batch).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(
      await postRepository.find({
        where: (post, { eq }) => eq(post.submissionId, submission.id),
      }),
    ).toHaveLength(1);
  });

  it('reuses and resets a post while applying incomplete work', async () => {
    const submission = await seedSubmission();
    const explicitlyEvictedAccount = await seedAccount('evicted-account');
    const removedAccount = await seedAccount('removed-account');
    const addedAccount = await seedAccount('added-account');
    const file = await fileRepository.insert({
      submissionId: submission.id,
      fileName: 'image.png',
      hash: 'hash-1',
      mimeType: 'image/png',
      size: 1,
      width: 1,
      height: 1,
      hasThumbnail: false,
      metadata: {
        ...DefaultSubmissionFileMetadata(),
        ignoredWebsites: [removedAccount.id],
      },
    });
    await websiteOptionsRepository.insert(
      [explicitlyEvictedAccount, removedAccount, addedAccount].map(
        (account) => ({
          accountId: account.id,
          submissionId: submission.id,
          data: {} as IWebsiteFormFields,
          isDefault: false,
        }),
      ),
    );
    const existingPost = await postRepository.insert({
      submissionId: submission.id,
      completed: true,
      cancelled: true,
    });
    const [explicitlyEvictedWork, removedWork] =
      await unitOfWorkRepository.insert([
        {
          postId: existingPost.id,
          submissionId: submission.id,
          accountId: explicitlyEvictedAccount.id,
          fileId: file.id,
          fileHash: file.hash,
        },
        {
          postId: existingPost.id,
          submissionId: submission.id,
          accountId: removedAccount.id,
          fileId: file.id,
          fileHash: file.hash,
        },
      ]);

    const result = await service.post(submission.id, {
      [explicitlyEvictedAccount.id]: [file.id],
    });

    expect(result.id).toBe(existingPost.id);
    expect(result.completed).toBe(false);
    expect(result.cancelled).toBe(false);
    expect(result.unitsOfWork).toHaveLength(4);
    expect(
      result.unitsOfWork.find((unit) => unit.id === explicitlyEvictedWork.id)
        ?.evicted,
    ).toBe(true);
    expect(
      result.unitsOfWork.find((unit) => unit.id === removedWork.id)?.evicted,
    ).toBe(true);
    expect(
      result.unitsOfWork.find((unit) => unit.accountId === addedAccount.id),
    ).toMatchObject({
      postId: existingPost.id,
      submissionId: submission.id,
      fileId: file.id,
      fileHash: file.hash,
      state: UnitOfWorkState.PENDING,
      evicted: false,
    });
    expect(
      result.unitsOfWork.find(
        (unit) =>
          unit.accountId === explicitlyEvictedAccount.id && !unit.evicted,
      ),
    ).toMatchObject({
      postId: existingPost.id,
      submissionId: submission.id,
      fileId: file.id,
      fileHash: file.hash,
      state: UnitOfWorkState.PENDING,
      evicted: false,
    });
    expect(
      await postRepository.find({
        where: (post, { eq }) => eq(post.submissionId, submission.id),
      }),
    ).toHaveLength(1);
  });

  it('rejects posting while the persisted post is open', async () => {
    const submission = await seedSubmission();
    const post = await postRepository.insert({
      submissionId: submission.id,
      completed: false,
      cancelled: false,
    });

    await expect(service.post(submission.id)).rejects.toThrow(
      `Post '${post.id}' is currently active`,
    );
  });

  it('rejects reopening a cancelled post while its worker is still accepted', async () => {
    const submission = await seedSubmission();
    const post = await postRepository.insert({
      submissionId: submission.id,
      completed: true,
      cancelled: true,
    });
    postingManager.isAccepted.mockReturnValue(true);

    await expect(service.post(submission.id)).rejects.toThrow(
      `Post '${post.id}' is currently active`,
    );
    await expect(postRepository.findByIdOrThrow(post.id)).resolves.toMatchObject({
      completed: true,
      cancelled: true,
    });
  });

  it('rechecks worker ownership before committing a retry', async () => {
    const submission = await seedSubmission();
    const account = await seedAccount('retry-race-account');
    const post = await postRepository.insert({
      submissionId: submission.id,
      completed: true,
      cancelled: true,
    });
    const unit = await unitOfWorkRepository.insert({
      postId: post.id,
      submissionId: submission.id,
      accountId: account.id,
      state: UnitOfWorkState.CANCELLED,
    });
    postingManager.isAccepted
      .mockReturnValueOnce(false)
      .mockReturnValue(true);

    await expect(service.post(submission.id)).rejects.toThrow(
      `Post '${post.id}' is currently active`,
    );
    expect(postingManager.isAccepted).toHaveBeenCalledTimes(2);
    await expect(postRepository.findByIdOrThrow(post.id)).resolves.toMatchObject({
      completed: true,
      cancelled: true,
    });
    await expect(unitOfWorkRepository.findByIdOrThrow(unit.id)).resolves.toMatchObject({
      state: UnitOfWorkState.CANCELLED,
      evicted: false,
    });
  });

  it('submits active posts but skips cancelled posts', async () => {
    const activeSubmission = await seedSubmission();
    const cancelledSubmission = await seedSubmission();
    const account = await seedAccount('cron-account');
    const activePost = await postRepository.insert({
      submissionId: activeSubmission.id,
    });
    const cancelledPost = await postRepository.insert({
      submissionId: cancelledSubmission.id,
      cancelled: true,
    });
    await unitOfWorkRepository.insert([
      {
        postId: activePost.id,
        submissionId: activeSubmission.id,
        accountId: account.id,
      },
      {
        postId: cancelledPost.id,
        submissionId: cancelledSubmission.id,
        accountId: account.id,
      },
    ]);

    await service.handlePendingWork();

    expect(postingManager.submit).toHaveBeenCalledTimes(1);
    expect(postingManager.submit).toHaveBeenCalledWith(activePost.id);
  });

  it('completes a post with no remaining work', async () => {
    const submission = await seedSubmission();
    const post = await postRepository.insert({ submissionId: submission.id });

    await service.handlePendingWork();

    await expect(
      postRepository.findByIdOrThrow(post.id),
    ).resolves.toMatchObject({
      completed: true,
      cancelled: false,
    });
    expect(postingManager.submit).not.toHaveBeenCalled();
  });

  it('treats failed and cancelled work as settled', async () => {
    const submission = await seedSubmission();
    const account = await seedAccount('terminal-work-account');
    const post = await postRepository.insert({ submissionId: submission.id });
    await unitOfWorkRepository.insert([
      {
        postId: post.id,
        submissionId: submission.id,
        accountId: account.id,
        state: UnitOfWorkState.FAILED,
      },
      {
        postId: post.id,
        submissionId: submission.id,
        accountId: account.id,
        state: UnitOfWorkState.CANCELLED,
      },
    ]);

    await service.handlePendingWork();

    await expect(
      postRepository.findByIdOrThrow(post.id),
    ).resolves.toMatchObject({
      completed: true,
    });
    expect(postingManager.submit).not.toHaveBeenCalled();
  });

  it('completes a post when all active work has succeeded or failed', async () => {
    const submission = await seedSubmission();
    const account = await seedAccount('settled-work-account');
    const post = await postRepository.insert({ submissionId: submission.id });
    await unitOfWorkRepository.insert([
      {
        postId: post.id,
        submissionId: submission.id,
        accountId: account.id,
        state: UnitOfWorkState.SUCCEEDED,
      },
      {
        postId: post.id,
        submissionId: submission.id,
        accountId: account.id,
        state: UnitOfWorkState.FAILED,
      },
    ]);

    await service.handlePendingWork();

    await expect(
      postRepository.findByIdOrThrow(post.id),
    ).resolves.toMatchObject({ completed: true });
    expect(postingManager.submit).not.toHaveBeenCalled();
  });

  it('completes failed work even when its reservation has not expired', async () => {
    const submission = await seedSubmission();
    const account = await seedAccount('reserved-failure-account');
    const post = await postRepository.insert({ submissionId: submission.id });
    await unitOfWorkRepository.insert({
      postId: post.id,
      submissionId: submission.id,
      accountId: account.id,
      state: UnitOfWorkState.FAILED,
      rateLimitedUntil: new Date(Date.now() + 60_000).toISOString(),
    });

    await service.handlePendingWork();

    await expect(
      postRepository.findByIdOrThrow(post.id),
    ).resolves.toMatchObject({ completed: true });
    expect(postingManager.submit).not.toHaveBeenCalled();
  });

  it('does not submit external-source work while a source producer is deferred', async () => {
    const submission = await seedSubmission();
    const sourceAccount = await seedAccount('source-account');
    const externalAccount = await seedAccount('external-account');
    const post = await postRepository.insert({ submissionId: submission.id });
    await unitOfWorkRepository.insert([
      {
        postId: post.id,
        submissionId: submission.id,
        accountId: sourceAccount.id,
        batch: 'source-batch',
        state: UnitOfWorkState.RATE_LIMITED,
        rateLimitedUntil: new Date(Date.now() + 60_000).toISOString(),
      },
      {
        postId: post.id,
        submissionId: submission.id,
        accountId: externalAccount.id,
        batch: 'external-batch',
        state: UnitOfWorkState.NEW,
      },
    ]);
    websiteRegistry.findInstance.mockImplementation(
      (account: { id: string }) => ({
        decoratedProps: {
          fileOptions: {
            acceptsExternalSourceUrls: account.id === externalAccount.id,
          },
        },
      }),
    );

    await service.handlePendingWork();

    expect(postingManager.submit).not.toHaveBeenCalled();
  });

  it('does not submit a post when every outstanding batch is deferred', async () => {
    const submission = await seedSubmission();
    const account = await seedAccount('deferred-account');
    const post = await postRepository.insert({ submissionId: submission.id });
    await unitOfWorkRepository.insert({
      postId: post.id,
      submissionId: submission.id,
      accountId: account.id,
      batch: 'deferred-batch',
      state: UnitOfWorkState.RATE_LIMITED,
      rateLimitedUntil: new Date(Date.now() + 60_000).toISOString(),
    });

    await service.handlePendingWork();

    expect(postingManager.submit).not.toHaveBeenCalled();
    await expect(
      postRepository.findByIdOrThrow(post.id),
    ).resolves.toMatchObject({
      completed: false,
      cancelled: false,
    });
  });

  it('continues to later posts when an earlier post is fully deferred', async () => {
    const deferredSubmission = await seedSubmission();
    const readySubmission = await seedSubmission();
    const account = await seedAccount('deferred-order-account');
    const deferredPost = await postRepository.insert({
      submissionId: deferredSubmission.id,
      updatedAt: '2026-08-05T00:00:00.000Z',
    });
    const readyPost = await postRepository.insert({
      submissionId: readySubmission.id,
      updatedAt: '2026-08-05T00:00:01.000Z',
    });
    await unitOfWorkRepository.insert([
      {
        postId: deferredPost.id,
        submissionId: deferredSubmission.id,
        accountId: account.id,
        batch: 'deferred-batch',
        state: UnitOfWorkState.RATE_LIMITED,
        rateLimitedUntil: new Date(Date.now() + 60_000).toISOString(),
      },
      {
        postId: readyPost.id,
        submissionId: readySubmission.id,
        accountId: account.id,
        batch: 'ready-batch',
        state: UnitOfWorkState.NEW,
      },
    ]);

    await service.handlePendingWork();

    expect(postingManager.submit).toHaveBeenCalledTimes(1);
    expect(postingManager.submit).toHaveBeenCalledWith(readyPost.id);
  });

  it('continues to later posts when an earlier post throws', async () => {
    const failingSubmission = await seedSubmission();
    const readySubmission = await seedSubmission();
    const account = await seedAccount('isolated-failure-account');
    const failingPost = await postRepository.insert({
      submissionId: failingSubmission.id,
      updatedAt: '2026-08-05T00:00:00.000Z',
    });
    const readyPost = await postRepository.insert({
      submissionId: readySubmission.id,
      updatedAt: '2026-08-05T00:00:01.000Z',
    });
    await unitOfWorkRepository.insert([
      {
        postId: failingPost.id,
        submissionId: failingSubmission.id,
        accountId: account.id,
        batch: 'failing-batch',
        state: UnitOfWorkState.NEW,
      },
      {
        postId: readyPost.id,
        submissionId: readySubmission.id,
        accountId: account.id,
        batch: 'ready-batch',
        state: UnitOfWorkState.NEW,
      },
    ]);
    jest
      .spyOn(service, 'areDependenciesCompleted')
      .mockImplementation(async (submissionId) => {
        if (submissionId === failingSubmission.id) {
          throw new Error('dependency lookup failed');
        }
        return true;
      });

    await expect(service.handlePendingWork()).resolves.toBeUndefined();

    expect(postingManager.submit).toHaveBeenCalledTimes(1);
    expect(postingManager.submit).toHaveBeenCalledWith(readyPost.id);
  });

  it('skips the cycle when rate limit hydration fails', async () => {
    const submission = await seedSubmission();
    const account = await seedAccount('hydration-failure-account');
    const post = await postRepository.insert({ submissionId: submission.id });
    await unitOfWorkRepository.insert({
      postId: post.id,
      submissionId: submission.id,
      accountId: account.id,
      batch: 'ready-batch',
      state: UnitOfWorkState.NEW,
    });
    postingRateLimiter.initialize.mockRejectedValue(new Error('hydration'));

    await expect(service.handlePendingWork()).resolves.toBeUndefined();

    expect(postingManager.submit).not.toHaveBeenCalled();
  });

  it('submits a mixed post when at least one whole batch is ready', async () => {
    const submission = await seedSubmission();
    const account = await seedAccount('mixed-rate-limit-account');
    const post = await postRepository.insert({ submissionId: submission.id });
    await unitOfWorkRepository.insert([
      {
        postId: post.id,
        submissionId: submission.id,
        accountId: account.id,
        batch: 'deferred-batch',
        state: UnitOfWorkState.RATE_LIMITED,
        rateLimitedUntil: new Date(Date.now() + 60_000).toISOString(),
      },
      {
        postId: post.id,
        submissionId: submission.id,
        accountId: account.id,
        batch: 'ready-batch',
        state: UnitOfWorkState.NEW,
      },
    ]);

    await service.handlePendingWork();

    expect(postingManager.submit).toHaveBeenCalledWith(post.id);
  });

  it('submits work when its rate limit has expired', async () => {
    const submission = await seedSubmission();
    const account = await seedAccount('expired-rate-limit-account');
    const post = await postRepository.insert({ submissionId: submission.id });
    await unitOfWorkRepository.insert({
      postId: post.id,
      submissionId: submission.id,
      accountId: account.id,
      batch: 'expired-batch',
      state: UnitOfWorkState.RATE_LIMITED,
      rateLimitedUntil: new Date(Date.now() - 1).toISOString(),
    });

    await service.handlePendingWork();

    expect(postingManager.submit).toHaveBeenCalledWith(post.id);
  });

  it('skips a post until every dependency post is completed', async () => {
    const completedDependency = await seedSubmission();
    const incompleteDependency = await seedSubmission();
    const submission = await seedSubmission([
      completedDependency.id,
      incompleteDependency.id,
    ]);
    const account = await seedAccount('dependency-account');
    const completedDependencyPost = await postRepository.insert({
      submissionId: completedDependency.id,
      completed: true,
    });
    const incompleteDependencyPost = await postRepository.insert({
      submissionId: incompleteDependency.id,
    });
    const post = await postRepository.insert({ submissionId: submission.id });
    const [, incompleteDependencyUnit] = await unitOfWorkRepository.insert([
      {
        postId: completedDependencyPost.id,
        submissionId: completedDependency.id,
        accountId: account.id,
        state: UnitOfWorkState.SUCCEEDED,
      },
      {
        postId: incompleteDependencyPost.id,
        submissionId: incompleteDependency.id,
        accountId: account.id,
      },
      {
        postId: post.id,
        submissionId: submission.id,
        accountId: account.id,
      },
    ]);

    await expect(service.areDependenciesCompleted(submission.id)).resolves.toBe(
      false,
    );
    await service.handlePendingWork();

    expect(postingManager.submit).toHaveBeenCalledTimes(1);
    expect(postingManager.submit).toHaveBeenCalledWith(
      incompleteDependencyPost.id,
    );

    await unitOfWorkRepository.update(incompleteDependencyUnit.id, {
      state: UnitOfWorkState.SUCCEEDED,
    });
    await postRepository.update(incompleteDependencyPost.id, {
      completed: true,
    });
    postingManager.submit.mockClear();

    await expect(service.areDependenciesCompleted(submission.id)).resolves.toBe(
      true,
    );
    await service.handlePendingWork();

    expect(postingManager.submit).toHaveBeenCalledTimes(1);
    expect(postingManager.submit).toHaveBeenCalledWith(post.id);
  });

  it('does not satisfy dependencies with a cancelled completed post', async () => {
    const dependency = await seedSubmission();
    const submission = await seedSubmission([dependency.id]);
    await postRepository.insert({
      submissionId: dependency.id,
      completed: true,
      cancelled: true,
    });

    await expect(service.areDependenciesCompleted(submission.id)).resolves.toBe(
      false,
    );
  });

  it('does not satisfy dependencies when a completed post has unsuccessful work', async () => {
    const dependency = await seedSubmission();
    const submission = await seedSubmission([dependency.id]);
    const account = await seedAccount('failed-dependency-account');
    const dependencyPost = await postRepository.insert({
      submissionId: dependency.id,
      completed: true,
    });
    await unitOfWorkRepository.insert([
      {
        postId: dependencyPost.id,
        submissionId: dependency.id,
        accountId: account.id,
        state: UnitOfWorkState.SUCCEEDED,
      },
      {
        postId: dependencyPost.id,
        submissionId: dependency.id,
        accountId: account.id,
        state: UnitOfWorkState.FAILED,
      },
    ]);

    await expect(service.areDependenciesCompleted(submission.id)).resolves.toBe(
      false,
    );
  });

  it('ignores evicted work when resolving dependency success', async () => {
    const dependency = await seedSubmission();
    const submission = await seedSubmission([dependency.id]);
    const account = await seedAccount('evicted-dependency-account');
    const dependencyPost = await postRepository.insert({
      submissionId: dependency.id,
      completed: true,
    });
    await unitOfWorkRepository.insert([
      {
        postId: dependencyPost.id,
        submissionId: dependency.id,
        accountId: account.id,
        state: UnitOfWorkState.FAILED,
        evicted: true,
      },
      {
        postId: dependencyPost.id,
        submissionId: dependency.id,
        accountId: account.id,
        state: UnitOfWorkState.SUCCEEDED,
      },
    ]);

    await expect(service.areDependenciesCompleted(submission.id)).resolves.toBe(
      true,
    );
  });

  it('does not satisfy dependencies when a completed post has no work', async () => {
    const dependency = await seedSubmission();
    const submission = await seedSubmission([dependency.id]);
    await postRepository.insert({
      submissionId: dependency.id,
      completed: true,
    });

    await expect(service.areDependenciesCompleted(submission.id)).resolves.toBe(
      false,
    );
  });

  it('persists cancellation and forwards it to the manager', async () => {
    const submission = await seedSubmission();
    const post = await postRepository.insert({ submissionId: submission.id });

    await service.cancelPost(post.id, 'User requested cancellation');

    expect(postingManager.cancel).toHaveBeenCalledWith(
      post.id,
      'User requested cancellation',
    );
    await expect(
      postRepository.findByIdOrThrow(post.id),
    ).resolves.toMatchObject({
      completed: true,
      cancelled: true,
    });
    expect(eventEmitter.emit).toHaveBeenCalledWith(
      SUBMISSION_PROJECTION_CHANGED,
      [expect.objectContaining({ submissionIds: [submission.id] })],
    );
  });

  it('evicts a unit of work by id and publishes the submission update', async () => {
    const submission = await seedSubmission();
    const account = await seedAccount('eviction-target');
    const post = await postRepository.insert({ submissionId: submission.id });
    const unit = await unitOfWorkRepository.insert({
      postId: post.id,
      submissionId: submission.id,
      accountId: account.id,
      attempt: 0,
      evicted: false,
      state: UnitOfWorkState.PENDING,
    });

    await expect(service.evictUnitOfWork(unit.id)).resolves.toMatchObject({
      id: unit.id,
      evicted: true,
    });
    await expect(unitOfWorkRepository.findByIdOrThrow(unit.id)).resolves.toMatchObject({
      evicted: true,
    });
    expect(eventEmitter.emit).toHaveBeenCalledWith(
      SUBMISSION_PROJECTION_CHANGED,
      [expect.objectContaining({ submissionIds: [submission.id] })],
    );
  });
});
