import {
  ApplyMultiSubmissionDto,
  ApplyTemplateOptionsDto,
  CreateSubmissionDto,
  FileSubmission,
  FileSubmissionMetadata,
  ISubmissionDto,
  ISubmissionMetadata,
  MessageSubmission,
  NULL_ACCOUNT_ID,
  ScheduleType,
  SubmissionId,
  SubmissionMetadataType,
  SubmissionType,
  UpdateSubmissionDto,
  UpdateSubmissionTemplateNameDto,
} from '@postybirb/types';
/* eslint-disable no-param-reassign */
import {
  BadRequestException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import {
  DirectoryWatcherFile,
  DirectoryWatcherRepository,
  FileBufferSchema,
  Insert,
  Submission,
  SubmissionFileSchema,
  SubmissionRepository,
  SubmissionSchema,
  WebsiteOptions,
  WebsiteOptionsSchema,
  withTransactionContext,
} from '@postybirb/database';

import { toError } from '@postybirb/utils/common';
import { Mutex } from 'async-mutex';
import { and, eq, notInArray, or } from 'drizzle-orm';
import * as path from 'path';
import { PostyBirbService } from '../../common/service/postybirb-service';
import { MulterFileInfo } from '../../file/models/multer-file-info';
import { PostingActivityService } from '../../posting/posting-activity.service';
import { WebsiteOptionsService } from '../../website-options/website-options.service';

import { SubmissionEventPublisher } from '../submission-event.publisher';
import { FileSubmissionService } from './file-submission.service';
import { MessageSubmissionService } from './message-submission.service';

type SubmissionEntity = Submission<SubmissionMetadataType>;

interface DirectoryWatcherImport {
  history: DirectoryWatcherFile;
  templateId: SubmissionId | null;
  importDuplicateFiles: boolean;
}

/**
 * Service that handles the vast majority of submission management logic.
 * @class SubmissionService
 */
@Injectable()
export class SubmissionService
  extends PostyBirbService<SubmissionRepository>
  implements OnModuleInit
{
  private readonly dependencyMutationMutex = new Mutex();

  constructor(
    @Inject(forwardRef(() => WebsiteOptionsService))
    private readonly websiteOptionsService: WebsiteOptionsService,
    @Inject(forwardRef(() => FileSubmissionService))
    private readonly fileSubmissionService: FileSubmissionService,
    private readonly messageSubmissionService: MessageSubmissionService,
    private readonly submissionEventPublisher: SubmissionEventPublisher,
    private readonly postingActivity: PostingActivityService,
  ) {
    super(new SubmissionRepository());
  }

  async onModuleInit() {
    await this.cleanupUninitializedSubmissions();
    await this.recreateMissingDefaultOptions();
    await this.normalizeOrders();
    for (const type of Object.values(SubmissionType)) {
      // eslint-disable-next-line no-await-in-loop
      await this.populateMultiSubmission(type);
    }
  }

  private markChanged(ids: SubmissionId | SubmissionId[]): void {
    this.submissionEventPublisher?.markChanged(ids);
  }

  private markRemoved(ids: SubmissionId | SubmissionId[]): void {
    this.submissionEventPublisher?.markRemoved(ids);
  }

  /**
   * Self-healing pass that restores the default (NULL_ACCOUNT) website option
   * for any submission missing it.
   *
   * Every submission is expected to have exactly one default option (created
   * during {@link create}). A destructive migration cascade-deleted
   * `website-options` rows on some databases, leaving pre-existing submissions
   * without their default option. This recreates any that are missing so the
   * database is whole again. Account-specific options and stored login data are
   * not recoverable here (no source survives); website data rows are
   * re-created lazily on website initialization, and accounts must be
   * re-authenticated.
   */
  private async recreateMissingDefaultOptions() {
    const defaultSubmissionIds = this.repository.db
      .select({ submissionId: WebsiteOptionsSchema.submissionId })
      .from(WebsiteOptionsSchema)
      .where(
        or(
          eq(WebsiteOptionsSchema.isDefault, true),
          eq(WebsiteOptionsSchema.accountId, NULL_ACCOUNT_ID),
        ),
      );
    const submissions = await this.repository.find({
      where: notInArray(SubmissionSchema.id, defaultSubmissionIds),
      with: { options: true, files: true },
    });
    let recreated = 0;

    for (const submission of submissions) {
      try {
        // eslint-disable-next-line no-await-in-loop
        await this.websiteOptionsService.createDefaultSubmissionOptions(
          submission,
          this.deriveRecoveryTitle(submission),
        );
        recreated++;
      } catch (err) {
        this.logger
          .withError(toError(err))
          .withMetadata({ id: submission.id })
          .error('Failed to recreate missing default website option');
      }
    }

    if (recreated > 0) {
      this.logger.warn(
        `Recreated ${recreated} missing default website option(s)`,
      );
    }
  }

  /**
   * Derives a best-effort title for a recreated default option, preferring any
   * surviving option title, then a file name, then the template/submission
   * name.
   */
  private deriveRecoveryTitle(submission: SubmissionEntity): string {
    const survivingTitle = (submission.options ?? [])
      .map((option) => option.data?.title)
      .find((title) => typeof title === 'string' && title.trim().length > 0);
    if (survivingTitle) {
      return survivingTitle;
    }

    const firstFile = (submission.files ?? [])[0];
    if (firstFile?.fileName) {
      return path.parse(firstFile.fileName).name;
    }

    if (submission.metadata?.template?.name) {
      return submission.metadata.template.name;
    }

    return submission.isMultiSubmission ? submission.type : 'New submission';
  }

  /**
   * Normalizes order values to sequential integers on startup.
   * This cleans up fractional values that accumulate from reordering operations.
   */
  private async normalizeOrders() {
    this.logger.info('Normalizing submission orders');
    const rows = await this.repository.db
      .select({
        id: SubmissionSchema.id,
        type: SubmissionSchema.type,
        order: SubmissionSchema.order,
      })
      .from(SubmissionSchema)
      .where(
        and(
          eq(SubmissionSchema.isTemplate, false),
          eq(SubmissionSchema.isMultiSubmission, false),
        ),
      );
    const updates: { id: SubmissionId; order: number }[] = [];

    for (const type of [SubmissionType.FILE, SubmissionType.MESSAGE]) {
      const submissions = rows
        .filter((submission) => submission.type === type)
        .sort((a, b) => a.order - b.order);

      for (let i = 0; i < submissions.length; i++) {
        if (submissions[i].order !== i) {
          updates.push({ id: submissions[i].id, order: i });
        }
      }
    }

    if (updates.length > 0) {
      this.repository.db.transaction((tx) => {
        for (const { id, order } of updates) {
          tx.update(SubmissionSchema)
            .set({ order })
            .where(eq(SubmissionSchema.id, id))
            .run();
        }
      });
    }

    this.logger.info('Order normalization complete');
  }

  /**
   * Cleans up any submissions that were left in an uninitialized state
   * (e.g., from a crash during creation).
   */
  private async cleanupUninitializedSubmissions() {
    const uninitialized = await this.repository.db
      .select({ id: SubmissionSchema.id })
      .from(SubmissionSchema)
      .where(eq(SubmissionSchema.isInitialized, false));
    if (uninitialized.length > 0) {
      const ids = uninitialized.map((s) => s.id);
      this.logger
        .withMetadata({ submissionIds: ids })
        .info(
          `Cleaning up ${uninitialized.length} uninitialized submission(s) from previous session`,
        );
      await this.repository.deleteById(ids);
    }
  }

  public async findAllAsDto(): Promise<ISubmissionDto<ISubmissionMetadata>[]> {
    const all = (await super.findAll()).filter((s) => s.isInitialized);

    return this.toDtosWithValidation(all);
  }

  public async findByIdsAsDto(
    ids: SubmissionId[],
  ): Promise<ISubmissionDto<ISubmissionMetadata>[]> {
    const uniqueIds = [...new Set(ids)];
    if (!uniqueIds.length) {
      return [];
    }

    const submissions = await this.repository.find({
      where: (submission, { inArray }) => inArray(submission.id, uniqueIds),
    });
    const byId = new Map(
      submissions.map((submission) => [submission.id, submission]),
    );
    const initialized = uniqueIds.flatMap((id) => {
      const submission = byId.get(id);
      return submission?.isInitialized ? [submission] : [];
    });

    return this.toDtosWithValidation(initialized);
  }

  private async toDtosWithValidation(
    submissions: SubmissionEntity[],
  ): Promise<ISubmissionDto<ISubmissionMetadata>[]> {
    const all = submissions;

    // Separate archived from non-archived for efficient processing
    const archived = all.filter((s) => s.isArchived);
    const nonArchived = all.filter((s) => !s.isArchived);

    // Validate non-archived submissions in parallel batches to avoid overwhelming the system
    const BATCH_SIZE = 10;
    const validatedNonArchived: ISubmissionDto<ISubmissionMetadata>[] = [];

    for (let i = 0; i < nonArchived.length; i += BATCH_SIZE) {
      const batch = nonArchived.slice(i, i + BATCH_SIZE);
      const batchResults = await Promise.all(
        batch.map(
          async (s) =>
            ({
              ...s.toDTO(),
              validations:
                await this.websiteOptionsService.validateSubmission(s),
            }) as ISubmissionDto<ISubmissionMetadata>,
        ),
      );
      validatedNonArchived.push(...batchResults);
    }

    // Archived submissions don't need validation
    const archivedDtos = archived.map(
      (s) =>
        ({
          ...s.toDTO(),
          validations: [],
        }) as ISubmissionDto<ISubmissionMetadata>,
    );

    return [...validatedNonArchived, ...archivedDtos];
  }

  /**
   * Returns all initialized submissions.
   * Overrides base class to filter out submissions still being created.
   */
  public async findAll() {
    const all = await super.findAll();
    return all.filter((s) => s.isInitialized);
  }

  private async populateMultiSubmission(type: SubmissionType) {
    const [existing] = await this.repository.db
      .select({ id: SubmissionSchema.id })
      .from(SubmissionSchema)
      .where(
        and(
          eq(SubmissionSchema.type, type),
          eq(SubmissionSchema.isMultiSubmission, true),
        ),
      )
      .limit(1);
    if (existing) {
      return;
    }

    await this.create({ name: type, type, isMultiSubmission: true });
  }

  /**
   * Creates a submission.
   *
   * @param {CreateSubmissionDto} createSubmissionDto
   * @param {MulterFileInfo} [file]
   * @return {*}  {Promise<Submission<SubmissionMetadataType>>}
   */
  async create(
    createSubmissionDto: CreateSubmissionDto,
    file?: MulterFileInfo,
  ): Promise<SubmissionEntity>;
  async create(
    createSubmissionDto: CreateSubmissionDto,
    file: MulterFileInfo,
    watcherImport: DirectoryWatcherImport,
  ): Promise<SubmissionEntity | null>;
  async create(
    createSubmissionDto: CreateSubmissionDto,
    file?: MulterFileInfo,
    watcherImport?: DirectoryWatcherImport,
  ): Promise<SubmissionEntity | null> {
    this.logger.withMetadata(createSubmissionDto).info('Creating Submission');

    // Templates and multi-submissions are immediately initialized since they don't need file population
    const isImmediatelyInitialized =
      !!createSubmissionDto.isMultiSubmission ||
      !!createSubmissionDto.isTemplate;

    let submission = new Submission<ISubmissionMetadata>({
      isScheduled: false,
      isMultiSubmission: !!createSubmissionDto.isMultiSubmission,
      isTemplate: !!createSubmissionDto.isTemplate,
      isInitialized: isImmediatelyInitialized,
      ...createSubmissionDto,
      schedule: {
        scheduledFor: undefined,
        scheduleType: ScheduleType.NONE,
        cron: undefined,
      },
      metadata: {
        template: createSubmissionDto.isTemplate
          ? { name: createSubmissionDto.name.trim() }
          : undefined,
      },
      order: (await this.repository.count()) + 1,
    });

    submission = await this.dependencyMutationMutex.runExclusive(async () => {
      await this.assertNoDependencyCycle(submission.id, submission.dependsOn);
      return this.repository.insert(submission);
    });

    // Determine the submission name/title
    let name = 'New submission';
    if (createSubmissionDto.name) {
      name = createSubmissionDto.name;
    } else if (file) {
      // Check for per-file title override from fileMetadata
      const fileMetadata = createSubmissionDto.fileMetadata?.find(
        (meta) => meta.filename === file.originalname,
      );
      if (fileMetadata?.title) {
        name = fileMetadata.title;
      } else {
        name = path.parse(file.filename).name;
      }
    }

    // Convert defaultOptions from DTO format to IWebsiteFormFields format
    const defaultOptions = createSubmissionDto.defaultOptions
      ? {
          tags: createSubmissionDto.defaultOptions.tags
            ? {
                overrideDefault: false,
                tags: createSubmissionDto.defaultOptions.tags,
              }
            : undefined,
          description: createSubmissionDto.defaultOptions.description,
          rating: createSubmissionDto.defaultOptions.rating,
        }
      : undefined;

    let watcherImportCommitted = false;
    try {
      await this.websiteOptionsService.createDefaultSubmissionOptions(
        submission,
        name,
        defaultOptions,
      );

      switch (createSubmissionDto.type) {
        case SubmissionType.MESSAGE: {
          if (file) {
            throw new BadRequestException(
              'A file was provided for SubmissionType Message.',
            );
          }

          await this.messageSubmissionService.populate(
            submission as unknown as MessageSubmission,
            createSubmissionDto,
          );
          break;
        }

        case SubmissionType.FILE: {
          if (
            createSubmissionDto.isTemplate ||
            createSubmissionDto.isMultiSubmission
          ) {
            // Don't need to populate on a template
            break;
          }

          if (!file) {
            throw new BadRequestException(
              'No file provided for SubmissionType FILE.',
            );
          }

          // This currently mutates the submission object metadata
          await this.fileSubmissionService.populate(
            submission as unknown as FileSubmission,
            createSubmissionDto,
            file,
          );
          break;
        }

        default: {
          throw new BadRequestException(
            `Unknown SubmissionType: ${createSubmissionDto.type}.`,
          );
        }
      }

      const updates = {
        ...submission.toObject(),
        isInitialized: true,
      };
      if (watcherImport) {
        if (watcherImport.templateId) {
          await this.applyOverridingTemplate(
            submission.id,
            watcherImport.templateId,
          );
        }
        watcherImportCommitted = this.repository.db.transaction((tx) => {
          if (
            !DirectoryWatcherRepository.recordImport(
              tx,
              { ...watcherImport.history, submissionId: submission.id },
              watcherImport.importDuplicateFiles,
            )
          ) {
            tx.delete(SubmissionSchema)
              .where(eq(SubmissionSchema.id, submission.id))
              .run();
            return false;
          }
          const result = tx
            .update(SubmissionSchema)
            .set(updates)
            .where(eq(SubmissionSchema.id, submission.id))
            .run();
          if (result.changes !== 1) {
            throw new Error(
              `Missing submission '${submission.id}' during directory watcher import`,
            );
          }
          return true;
        });
        if (!watcherImportCommitted) {
          this.markRemoved(submission.id);
          return null;
        }
      } else {
        // Re-save mutations from population and mark the submission initialized.
        await this.repository.update(submission.id, updates);
      }
      this.markChanged(submission.id);
      return await this.findByIdOrThrow(submission.id);
    } catch (err) {
      this.logger.error(err, 'Error creating submission');
      if (!watcherImportCommitted) {
        await this.repository.deleteById([submission.id]);
        this.markRemoved(submission.id);
      }
      throw err;
    }
  }

  /**
   * Applies a template to a submission.
   * Primarily used when a submission is created from a template.
   * Or when applying overriding multi-submission options.
   *
   * @param {SubmissionId} id
   * @param {SubmissionId} templateId
   */
  async applyOverridingTemplate(
    id: SubmissionId,
    templateId: SubmissionId,
    applyTitle = false,
  ) {
    this.logger
      .withMetadata({ id, templateId })
      .info('Applying template to submission');
    const submission = await this.findByIdOrThrow(id);
    await this.postingActivity.assertSubmissionsMutable(id);
    const template: Submission = await this.findByIdOrThrow(templateId);

    if (!template.metadata.template) {
      throw new BadRequestException('Template Id provided is not a template.');
    }

    if (template.type !== submission.type) {
      throw new BadRequestException(
        'Cannot apply a template to a different submission type.',
      );
    }

    const defaultOption = submission.options.find(
      (option: WebsiteOptions) => option.accountId === NULL_ACCOUNT_ID,
    );
    const defaultTitle = defaultOption?.data?.title;

    // Prepare all option insertions before the transaction
    const newOptionInsertions: Insert<'WebsiteOptionsSchema'>[] =
      await Promise.all(
        template.options.map((option) =>
          this.websiteOptionsService.createOptionInsertObject(
            submission,
            option.accountId,
            option.data,
            (option.isDefault && !applyTitle
              ? defaultTitle
              : option.data?.title) ?? '',
            option.migrationVersion,
          ),
        ),
      );

    await withTransactionContext(this.repository.db, async (ctx) => {
      // clear all existing options
      await ctx
        .getDb()
        .delete(WebsiteOptionsSchema)
        .where(eq(WebsiteOptionsSchema.submissionId, id));

      await ctx
        .getDb()
        .insert(WebsiteOptionsSchema)
        .values(newOptionInsertions);

      // Track all created options for cleanup if needed
      newOptionInsertions.forEach((option) => {
        if (option.id) {
          ctx.track('WebsiteOptionsSchema', option.id);
        }
      });
    });

    try {
      const result = await this.findByIdOrThrow(id);
      this.markChanged(id);
      return result;
    } catch (err) {
      throw new BadRequestException(err);
    }
  }

  /**
   * Updates a submission.
   *
   * @param {SubmissionId} id
   * @param {UpdateSubmissionDto} update
   */
  async update(id: SubmissionId, update: UpdateSubmissionDto) {
    this.logger.withMetadata(update).info(`Updating Submission '${id}'`);
    const submission = await this.findByIdOrThrow(id);
    await this.postingActivity.assertSubmissionsMutable(id);

    const scheduleType =
      update.scheduleType ?? submission.schedule.scheduleType;
    const updates: Pick<
      SubmissionEntity,
      'dependsOn' | 'metadata' | 'isArchived' | 'isScheduled' | 'schedule'
    > = {
      dependsOn: update.dependsOn ?? submission.dependsOn,
      metadata: {
        ...submission.metadata,
        ...(update.metadata ?? {}),
      },
      isArchived: update.isArchived ?? submission.isArchived,
      isScheduled:
        scheduleType === ScheduleType.NONE
          ? false
          : (update.isScheduled ?? submission.isScheduled),
      schedule:
        scheduleType === ScheduleType.NONE
          ? {
              scheduleType: ScheduleType.NONE,
              scheduledFor: undefined,
              cron: undefined,
            }
          : {
              scheduledFor:
                scheduleType === ScheduleType.SINGLE && update.scheduledFor
                  ? new Date(update.scheduledFor).toISOString()
                  : (update.scheduledFor ?? submission.schedule.scheduledFor),
              scheduleType:
                update.scheduleType ?? submission.schedule.scheduleType,
              cron: update.cron ?? submission.schedule.cron,
            },
    };

    try {
      if (update.dependsOn !== undefined) {
        await this.dependencyMutationMutex.runExclusive(async () => {
          await this.assertNoDependencyCycle(id, updates.dependsOn);
          await this.repository.update(id, updates);
        });
      } else {
        await this.repository.update(id, updates);
      }

      const optionChanges: Promise<unknown>[] = [];
      if (update.deletedWebsiteOptions?.length) {
        update.deletedWebsiteOptions.forEach((deletedOptionId) => {
          optionChanges.push(
            this.websiteOptionsService.remove(deletedOptionId),
          );
        });
      }
      if (update.newOrUpdatedOptions?.length) {
        update.newOrUpdatedOptions.forEach((option) => {
          if (option.createdAt) {
            optionChanges.push(
              this.websiteOptionsService.update(option.id, {
                data: option.data,
              }),
            );
          } else {
            optionChanges.push(
              this.websiteOptionsService.create({
                accountId: option.accountId,
                data: option.data,
                submissionId: submission.id,
              }),
            );
          }
        });
      }
      await Promise.allSettled(optionChanges);
      this.markChanged(id);
      return await this.findByIdOrThrow(id);
    } catch (err) {
      throw new BadRequestException(err);
    }
  }

  private async assertNoDependencyCycle(
    submissionId: SubmissionId,
    dependsOn: SubmissionId[],
  ): Promise<void> {
    const submissions = await this.repository.find({ with: {} });
    const graph = new Map<SubmissionId, SubmissionId[]>(
      submissions.map((submission) => [submission.id, submission.dependsOn]),
    );
    graph.set(submissionId, dependsOn);

    const visiting = new Set<SubmissionId>();
    const visited = new Set<SubmissionId>();
    const hasCycle = (currentId: SubmissionId): boolean => {
      if (visiting.has(currentId)) {
        return true;
      }
      if (visited.has(currentId)) {
        return false;
      }

      visiting.add(currentId);
      for (const dependencyId of graph.get(currentId) ?? []) {
        if (hasCycle(dependencyId)) {
          return true;
        }
      }
      visiting.delete(currentId);
      visited.add(currentId);
      return false;
    };

    if (hasCycle(submissionId)) {
      throw new BadRequestException(
        `Submission '${submissionId}' has a circular dependency`,
      );
    }
  }

  public async remove(id: SubmissionId): Promise<void> {
    const dependents = await this.dependencyMutationMutex.runExclusive(
      async () => {
        const affected = await this.findDependencyReferences(id);
        await this.postingActivity.assertSubmissionsMutable([
          id,
          ...affected.map((submission) => submission.id),
        ]);
        await super.remove(id);
        await this.dropDependencyReferences(id, affected);
        return affected;
      },
    );
    this.markRemoved(id);
    if (dependents.length > 0) {
      this.markChanged(dependents.map((submission) => submission.id));
    }
  }

  /**
   * Strips a deleted submission's id from every `dependsOn` that references it.
   * A dangling id blocks posting forever, since dependency completion requires a
   * completed post for each listed id and no post can ever exist for it.
   */
  private async dropDependencyReferences(
    removedId: SubmissionId,
    dependents: SubmissionEntity[],
  ): Promise<void> {
    await Promise.all(
      dependents.map((submission) =>
        this.repository.update(submission.id, {
          dependsOn: submission.dependsOn.filter(
            (dependencyId) => dependencyId !== removedId,
          ),
        }),
      ),
    );
  }

  private async findDependencyReferences(
    removedId: SubmissionId,
  ): Promise<SubmissionEntity[]> {
    return (await this.repository.find({ with: {} })).filter((submission) =>
      submission.dependsOn.includes(removedId),
    );
  }

  async applyMultiSubmission(applyMultiSubmissionDto: ApplyMultiSubmissionDto) {
    const { submissionToApply, submissionIds, merge } = applyMultiSubmissionDto;
    const origin = await this.repository.findByIdOrThrow(submissionToApply);
    const submissions = await this.repository.find({
      where: (submission, { inArray }) => inArray(submission.id, submissionIds),
    });
    if (submissions.some((submission) => submission.type !== origin.type)) {
      throw new BadRequestException(
        'Cannot apply options to a different submission type.',
      );
    }
    await this.postingActivity.assertSubmissionsMutable(
      submissions.map((submission) => submission.id),
    );
    if (merge) {
      // Keeps unique options, overwrites overlapping options
      for (const submission of submissions) {
        for (const option of origin.options) {
          const existingOption = submission.options.find(
            (o) => o.accountId === option.accountId,
          );
          if (existingOption) {
            // Don't overwrite set title
            const opts = { ...option.data, title: existingOption.data.title };
            await this.websiteOptionsService.update(
              existingOption.id,
              { data: opts },
              option.migrationVersion,
            );
          } else {
            await this.websiteOptionsService.createOption(
              submission,
              option.accountId,
              option.data,
              option.isDefault ? undefined : option.data.title,
              option.migrationVersion,
            );
          }
        }
      }
    } else {
      // Removes all options not included in the origin submission
      for (const submission of submissions) {
        const { options } = submission;
        const defaultOptions = options.find((option) => option.isDefault);
        const defaultTitle = defaultOptions?.data.title;
        await Promise.all(
          options.map((option) => this.websiteOptionsService.remove(option.id)),
        );
        // eslint-disable-next-line no-restricted-syntax
        for (const option of origin.options) {
          const opts = { ...option.data };
          if (option.isDefault) {
            opts.title = defaultTitle;
          }
          await this.websiteOptionsService.createOption(
            submission,
            option.accountId,
            opts,
            option.isDefault ? defaultTitle : option.data.title,
            option.migrationVersion,
          );
        }
      }
    }

    this.markChanged(submissions.map((submission) => submission.id));
  }

  /**
   * Applies selected template options to multiple submissions.
   * Upserts options (update if exists, create if new) with merge behavior.
   *
   * @param dto - The apply template options DTO
   * @returns Object with success/failure counts
   */
  async applyTemplateOptions(dto: ApplyTemplateOptionsDto): Promise<{
    success: number;
    failed: number;
    errors: Array<{ submissionId: SubmissionId; error: string }>;
  }> {
    const { targetSubmissionIds, options, overrideTitle, overrideDescription } =
      dto;
    await this.postingActivity.assertSubmissionsMutable(targetSubmissionIds);

    this.logger
      .withMetadata({
        targetCount: targetSubmissionIds.length,
        optionCount: options.length,
      })
      .info('Applying template options to submissions');

    const results = {
      success: 0,
      failed: 0,
      errors: [] as Array<{ submissionId: SubmissionId; error: string }>,
    };

    for (const submissionId of targetSubmissionIds) {
      try {
        const submission = await this.findByIdOrThrow(submissionId);

        for (const templateOption of options) {
          // Find existing option for this account
          const existingOption = submission.options.find(
            (o) => o.accountId === templateOption.accountId,
          );

          const sourceOption = templateOption.sourceOptionId
            ? await this.websiteOptionsService.findByIdOrThrow(
                templateOption.sourceOptionId,
              )
            : undefined;
          if (
            sourceOption &&
            (sourceOption.accountId !== templateOption.accountId ||
              sourceOption.submission.type !== submission.type)
          ) {
            throw new BadRequestException(
              'Source options must match the account and submission type.',
            );
          }
          const sourceVersion = sourceOption?.migrationVersion ?? 0;
          const dataToApply = { ...(sourceOption?.data ?? templateOption.data) };

          // Handle title override: only replace if overrideTitle is true AND template has non-empty title
          if (!overrideTitle || !dataToApply.title?.trim()) {
            delete dataToApply.title;
          }

          // Handle description override: only replace if overrideDescription is true AND template has non-empty description
          if (
            !overrideDescription ||
            !dataToApply.description?.description?.content?.length
          ) {
            delete dataToApply.description;
          }

          if (existingOption) {
            // Upsert: merge existing data with template data
            const mergedData = {
              ...existingOption.data,
              ...dataToApply,
            };
            await this.websiteOptionsService.update(
              existingOption.id,
              { data: mergedData },
              Math.min(existingOption.migrationVersion, sourceVersion),
            );
          } else {
            // Create new option - only pass title if it exists in dataToApply
            await this.websiteOptionsService.createOption(
              submission,
              templateOption.accountId,
              dataToApply,
              'title' in dataToApply ? dataToApply.title : undefined,
              sourceVersion,
            );
          }
        }

        results.success++;
        this.markChanged(submissionId);
      } catch (error) {
        results.failed++;
        results.errors.push({
          submissionId,
          error: toError(error).message,
        });
        this.logger
          .withMetadata({ submissionId, error })
          .error('Failed to apply template options to submission');
      }
    }

    return results;
  }

  /**
   * Duplicates a submission.
   * @param {string} id
   */
  public async duplicate(id: SubmissionId) {
    this.logger.info(`Duplicating Submission '${id}'`);
    const entityToDuplicate = await this.repository.findOne({
      where: (submission, { eq: equals }) => equals(submission.id, id),
      with: {
        options: {
          with: {
            account: true,
          },
        },
        files: true,
      },
    });

    if (!entityToDuplicate) {
      throw new BadRequestException(
        `Cannot duplicate: Submission with id ${id} does not exists`,
      );
    }

    let duplicatedSubmissionId: SubmissionId | undefined;
    await withTransactionContext(this.repository.db, async (ctx) => {
      const newSubmission = (
        await ctx
          .getDb()
          .insert(SubmissionSchema)
          .values({
            dependsOn: entityToDuplicate.dependsOn,
            metadata: entityToDuplicate.metadata,
            type: entityToDuplicate.type,
            isScheduled: entityToDuplicate.isScheduled,
            schedule: entityToDuplicate.schedule,
            isMultiSubmission: entityToDuplicate.isMultiSubmission,
            isTemplate: entityToDuplicate.isTemplate,
            isInitialized: false, // Will be set to true at the end of the transaction
            order: entityToDuplicate.order,
          })
          .returning()
      )[0];
      duplicatedSubmissionId = newSubmission.id;
      ctx.track('SubmissionSchema', newSubmission.id);

      const optionValues = entityToDuplicate.options.map((option) => ({
        ...option,
        id: undefined,
        submissionId: newSubmission.id,
        migrationVersion: option.migrationVersion,
      }));
      await ctx.getDb().insert(WebsiteOptionsSchema).values(optionValues);

      for (const file of entityToDuplicate.files) {
        await file.load();
        const newFile = (
          await ctx
            .getDb()
            .insert(SubmissionFileSchema)
            .values({
              submissionId: newSubmission.id,
              fileName: file.fileName,
              mimeType: file.mimeType,
              hash: file.hash,
              size: file.size,
              height: file.height,
              width: file.width,
              hasThumbnail: file.hasThumbnail,
              hasCustomThumbnail: file.hasCustomThumbnail,
              hasAltFile: file.hasAltFile,
              metadata: file.metadata,
              order: file.order,
            })
            .returning()
        )[0];
        ctx.track('SubmissionFileSchema', newFile.id);

        const primaryFile = (
          await ctx
            .getDb()
            .insert(FileBufferSchema)
            .values({
              ...file.file,
              id: undefined,
              submissionFileId: newFile.id,
            })
            .returning()
        )[0];
        ctx.track('FileBufferSchema', primaryFile.id);

        const thumbnail = file.thumbnail
          ? (
              await ctx
                .getDb()
                .insert(FileBufferSchema)
                .values({
                  ...file.thumbnail,
                  id: undefined,
                  submissionFileId: newFile.id,
                })
                .returning()
            )[0]
          : undefined;
        if (thumbnail) {
          ctx.track('FileBufferSchema', thumbnail.id);
        }

        const altFile = file.altFile
          ? (
              await ctx
                .getDb()
                .insert(FileBufferSchema)
                .values({
                  ...file.altFile,
                  id: undefined,
                  submissionFileId: newFile.id,
                })
                .returning()
            )[0]
          : undefined;
        if (altFile) {
          ctx.track('FileBufferSchema', altFile.id);
        }

        await ctx
          .getDb()
          .update(SubmissionFileSchema)
          .set({
            primaryFileId: primaryFile.id,
            thumbnailId: thumbnail?.id,
            altFileId: altFile?.id,
          })
          .where(eq(SubmissionFileSchema.id, newFile.id));

        const oldId = file.id;
        // eslint-disable-next-line prefer-destructuring
        const metadata: FileSubmissionMetadata =
          newSubmission.metadata as FileSubmissionMetadata;
      }

      // Save updated metadata and mark as initialized
      await ctx
        .getDb()
        .update(SubmissionSchema)
        .set({ metadata: newSubmission.metadata, isInitialized: true })
        .where(eq(SubmissionSchema.id, newSubmission.id));
    });
    if (duplicatedSubmissionId) {
      this.markChanged(duplicatedSubmissionId);
    }
  }

  async updateTemplateName(
    id: SubmissionId,
    updateSubmissionDto: UpdateSubmissionTemplateNameDto,
  ) {
    const entity = await this.findByIdOrThrow(id);
    await this.postingActivity.assertSubmissionsMutable(id);

    if (!entity.isTemplate) {
      throw new BadRequestException(`Submission '${id}' is not a template`);
    }

    const name = updateSubmissionDto.name.trim();
    if (!updateSubmissionDto.name) {
      throw new BadRequestException(
        'Template name cannot be empty or whitespace',
      );
    }

    if (entity.metadata.template) {
      entity.metadata.template.name = name;
    }
    const result = await this.repository.update(id, {
      metadata: entity.metadata,
    });
    this.markChanged(id);
    return result;
  }

  async reorder(
    id: SubmissionId,
    targetId: SubmissionId,
    position: 'before' | 'after',
  ) {
    const moving = await this.findByIdOrThrow(id);
    await this.postingActivity.assertSubmissionsMutable(id);
    const target = await this.findByIdOrThrow(targetId);

    // Ensure same type (FILE or MESSAGE)
    if (moving.type !== target.type) {
      throw new BadRequestException(
        'Cannot reorder across different submission types',
      );
    }

    // Get all submissions of the same type, sorted by order
    // Exclude templates and multi-submissions from ordering
    const allOfType = (await this.repository.findAll())
      .filter(
        (s) => s.type === moving.type && !s.isTemplate && !s.isMultiSubmission,
      )
      .sort((a, b) => a.order - b.order);

    const targetIndex = allOfType.findIndex((s) => s.id === targetId);
    if (targetIndex === -1) {
      throw new NotFoundException(`Target submission '${targetId}' not found`);
    }

    let newOrder: number;

    if (position === 'before') {
      if (targetIndex === 0) {
        // Insert at the very beginning
        newOrder = target.order - 1;
      } else {
        // Insert between previous and target
        const prevOrder = allOfType[targetIndex - 1].order;
        newOrder = (prevOrder + target.order) / 2;
      }
    } else if (targetIndex === allOfType.length - 1) {
      // position === 'after', Insert at the very end
      newOrder = target.order + 1;
    } else {
      // position === 'after', Insert between target and next
      const nextOrder = allOfType[targetIndex + 1].order;
      newOrder = (target.order + nextOrder) / 2;
    }

    await this.repository.update(id, { order: newOrder });
    this.markChanged(id);
  }

  async unarchive(id: SubmissionId) {
    const submission = await this.findByIdOrThrow(id);
    await this.postingActivity.assertSubmissionsMutable(id);
    if (!submission.isArchived) {
      throw new BadRequestException(`Submission '${id}' is not archived`);
    }
    await this.repository.update(id, {
      isArchived: false,
    });
    this.markChanged(id);
  }

  async archive(id: SubmissionId) {
    const submission = await this.findByIdOrThrow(id);
    await this.postingActivity.assertSubmissionsMutable(id);
    if (submission.isArchived) {
      throw new BadRequestException(`Submission '${id}' is already archived`);
    }
    await this.repository.update(id, {
      isArchived: true,
      isScheduled: false,
      schedule: {
        scheduledFor: undefined,
        scheduleType: ScheduleType.NONE,
        cron: undefined,
      },
    });
    this.markChanged(id);
  }
}
