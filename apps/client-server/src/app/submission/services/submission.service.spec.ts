import { BadRequestException, ConflictException } from '@nestjs/common';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import {
  clearDatabase,
  EntityNotFoundError,
  PostRepository,
} from '@postybirb/database';
import { PostyBirbDirectories, writeSync } from '@postybirb/fs';
import {
  CreateAccountDto,
  CreateSubmissionDto,
  FileSubmissionMetadata,
  ISubmissionMetadata,
  IWebsiteFormFields,
  ScheduleType,
  SubmissionRating,
  SubmissionType,
  UpdateSubmissionDto,
  WebsiteOptionsDto,
} from '@postybirb/types';

import { readFileSync } from 'fs';
import { join } from 'path';
import { AccountModule } from '../../account/account.module';
import { AccountService } from '../../account/account.service';

import { FileConverterService } from '../../file-converter/file-converter.service';
import { FileService } from '../../file/file.service';
import { MulterFileInfo } from '../../file/models/multer-file-info';
import { CreateFileService } from '../../file/services/create-file.service';
import { UpdateFileService } from '../../file/services/update-file.service';
import { FormGeneratorModule } from '../../form-generator/form-generator.module';
import { SharpInstanceManager } from '../../image-processing/sharp-instance-manager';
import { TestPlatformModule } from '../../platform/testing/test-platform.module';
import { PostParsersModule } from '../../post-parsers/post-parsers.module';
import { PostingActivityModule } from '../../posting/posting-activity.module';
import { PostingActivityService } from '../../posting/posting-activity.service';
import { waitUntilPromised } from '../../utils/wait.util';
import { ValidationService } from '../../validation/validation.service';
import { WebsiteOptionsMigrationService } from '../../website-options/website-options-migration.service';
import { WebsiteOptionsService } from '../../website-options/website-options.service';
import { WebsiteImplProvider } from '../../websites/implementations/provider';
import { WebsiteRegistryService } from '../../websites/website-registry.service';
import { WebsitesModule } from '../../websites/websites.module';

import { SubmissionEventPublisher } from '../submission-event.publisher';
import { SubmissionController } from '../submission.controller';
import { FileSubmissionService } from './file-submission.service';
import { MessageSubmissionService } from './message-submission.service';
import { SubmissionService } from './submission.service';

describe('SubmissionService', () => {
  let testFile: Buffer | null = null;
  let service: SubmissionService;
  let websiteOptionsService: WebsiteOptionsService;
  let accountService: AccountService;
  let postingActivity: PostingActivityService;
  let postRepository: PostRepository;
  let module: TestingModule;

  beforeAll(() => {
    testFile = readFileSync(
      join(__dirname, '../../../test-files/small_image.jpg'),
    );
  });

  beforeEach(async () => {
    clearDatabase();
    try {
      module = await Test.createTestingModule({
        imports: [
          EventEmitterModule.forRoot(),
          TestPlatformModule,
          AccountModule,
          WebsitesModule,
          PostParsersModule,
          FormGeneratorModule,
          PostingActivityModule,
        ],
        providers: [
          SubmissionService,
          CreateFileService,
          UpdateFileService,
          SharpInstanceManager,
          FileService,
          FileSubmissionService,
          MessageSubmissionService,
          AccountService,
          WebsiteRegistryService,
          ValidationService,
          WebsiteOptionsService,
          WebsiteOptionsMigrationService,
          SubmissionEventPublisher,
          WebsiteImplProvider,
          FileConverterService,
        ],
      }).compile();

      service = module.get<SubmissionService>(SubmissionService);
      websiteOptionsService = module.get<WebsiteOptionsService>(
        WebsiteOptionsService,
      );
      accountService = module.get<AccountService>(AccountService);
      postingActivity = module.get<PostingActivityService>(
        PostingActivityService,
      );
      postRepository = new PostRepository();
      await accountService.onModuleInit();
    } catch (e) {
      console.error(e);
    }
  });

  afterAll(async () => {
    await module.close();
  });

  function setup(): string {
    const path = `${PostyBirbDirectories.DATA_DIRECTORY}/${Date.now()}.jpg`;
    writeSync(path, testFile ?? '');
    return path;
  }

  async function createAccount() {
    const dto = new CreateAccountDto();
    dto.groups = ['test'];
    dto.name = 'test';
    dto.website = 'test';

    const record = await accountService.create(dto);
    return record;
  }

  function createSubmissionDto(): CreateSubmissionDto {
    const dto = new CreateSubmissionDto();
    dto.name = 'Test';
    dto.type = SubmissionType.MESSAGE;
    return dto;
  }

  function createMulterData(path: string): MulterFileInfo {
    return {
      fieldname: 'file',
      originalname: 'small_image.jpg',
      encoding: '',
      mimetype: 'image/jpeg',
      size: testFile?.length ?? 0,
      destination: '',
      filename: 'small_image.jpg',
      path,
      origin: undefined,
    };
  }

  async function acceptSubmission(submissionId: string): Promise<void> {
    const post = await postRepository.insert({ submissionId });
    expect(postingActivity.accept(post.id, 3)).toBe(true);
  }

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should create message entities', async () => {
    const createDto = createSubmissionDto();
    const record = await service.create(createDto);

    const records = await service.findAll();
    expect(records).toHaveLength(1);
    expect(records[0].type).toEqual(createDto.type);
    expect(records[0].options).toHaveLength(1);
    expect(record.toDTO()).toEqual({
      id: record.id,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      type: record.type,
      dependsOn: [],
      isScheduled: false,
      isTemplate: false,
      isArchived: false,
      isInitialized: true,
      isMultiSubmission: false,
      schedule: {
        scheduleType: ScheduleType.NONE,
      },
      metadata: {},
      files: [],
      order: 1,
      options: [record.options[0].toDTO()],
      validations: [],
    });
  });

  it('should delete entity', async () => {
    const createDto = createSubmissionDto();
    const record = await service.create(createDto);

    const records = await service.findAll();
    expect(records).toHaveLength(1);
    expect(records[0].type).toEqual(createDto.type);

    await service.remove(record.id);
    expect(await service.findAll()).toHaveLength(0);
  });

  it('should throw exception on message submission with provided file', async () => {
    const createDto = createSubmissionDto();
    createDto.type = SubmissionType.MESSAGE;
    await expect(
      service.create(createDto, {} as MulterFileInfo),
    ).rejects.toThrow(BadRequestException);
  });

  it('should create file entities', async () => {
    const createDto = createSubmissionDto();
    // @ts-expect-error Test
    delete createDto.name; // To ensure file name check
    createDto.type = SubmissionType.FILE;
    const path = setup();
    const fileInfo = createMulterData(path);

    const record = await service.create(createDto, fileInfo);
    const defaultOptions = record.options[0];
    const file = record.files[0];

    const records = await service.findAll();
    expect(records).toHaveLength(1);
    expect(records[0].type).toEqual(createDto.type);
    expect(records[0].options).toHaveLength(1);
    expect(records[0].files).toHaveLength(1);
    expect(record.toDTO()).toEqual({
      id: record.id,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      type: record.type,
      dependsOn: [],
      isScheduled: false,
      isTemplate: false,
      isMultiSubmission: false,
      isArchived: false,
      isInitialized: true,
      schedule: {
        scheduleType: ScheduleType.NONE,
      },
      metadata: {},
      files: [
        {
          altFile: undefined,
          createdAt: file.createdAt,
          primaryFileId: file.primaryFileId,
          fileName: fileInfo.originalname,
          file: undefined,
          hasThumbnail: true,
          hasCustomThumbnail: false,
          hasAltFile: false,
          hash: file.hash,
          height: 202,
          width: 138,
          id: file.id,
          mimeType: fileInfo.mimetype,
          size: testFile?.length,
          submissionId: record.id,
          altFileId: null,
          thumbnailId: file.thumbnailId,
          updatedAt: file.updatedAt,
          metadata: {
            altText: '',
            dimensions: {
              default: {
                height: 202,
                width: 138,
              },
            },
            duration: 0,
            ignoredWebsites: [],
            sourceUrls: [],
            spoilerText: '',
          },
          order: file.order,
        },
      ],
      thumbnail: undefined,
      submission: undefined,
      order: 1,
      options: [defaultOptions.toObject()],
      validations: [],
    });
  });

  it('uses per-file titles when creating uploads, while preserving explicit names and filename fallbacks', async () => {
    const controller = new SubmissionController(service);
    const dto = createSubmissionDto();
    dto.type = SubmissionType.FILE;
    dto.name = '';
    dto.fileMetadata = [
      { filename: 'small_image.jpg', title: 'My custom title' },
    ];

    const [custom] = await controller.create(dto, [createMulterData(setup())]);
    expect(custom.options[0].data.title).toBe('My custom title');

    dto.fileMetadata = [{ filename: 'another.jpg', title: 'Other title' }];
    const [fallback] = await controller.create(dto, [
      createMulterData(setup()),
    ]);
    expect(fallback.options[0].data.title).toBe('small_image');

    dto.name = 'Explicit name';
    dto.fileMetadata = [
      { filename: 'small_image.jpg', title: 'My custom title' },
    ];
    const [explicit] = await controller.create(dto, [
      createMulterData(setup()),
    ]);
    expect(explicit.options[0].data.title).toBe('Explicit name');
  });

  it.each(['image', 'text'])(
    'should allow mixed file types starting with %s',
    async (firstFileType) => {
      const createDto = createSubmissionDto();
      createDto.type = SubmissionType.FILE;
      const imageFile = createMulterData(setup());
      const text = 'Mixed file submission';
      const textPath = `${PostyBirbDirectories.DATA_DIRECTORY}/${Date.now()}.txt`;
      writeSync(textPath, text);
      const textFile: MulterFileInfo = {
        ...createMulterData(textPath),
        originalname: 'submission.txt',
        filename: 'submission.txt',
        mimetype: 'text/plain',
        size: Buffer.byteLength(text),
      };
      const [firstFile, secondFile] =
        firstFileType === 'image'
          ? [imageFile, textFile]
          : [textFile, imageFile];
      const record = await service.create(createDto, firstFile);

      await module.get(FileSubmissionService).appendFile(record.id, secondFile);

      const updated = await service.findByIdOrThrow(record.id);
      expect(updated.files.map((file) => file.fileName)).toEqual([
        firstFile.originalname,
        secondFile.originalname,
      ]);
      expect(
        updated.files.every((file) => file.submissionId === record.id),
      ).toBe(true);
    },
  );

  it('should throw on missing file on file submission', async () => {
    const createDto = createSubmissionDto();
    createDto.type = SubmissionType.FILE;
    await expect(service.create(createDto)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('should remove entities', async () => {
    const fileService = module.get<FileService>(FileService);
    const optionsService = module.get<WebsiteOptionsService>(
      WebsiteOptionsService,
    );

    const createDto = createSubmissionDto();
    createDto.type = SubmissionType.FILE;
    const path = setup();
    const fileInfo = createMulterData(path);

    const record = await service.create(createDto, fileInfo);
    const fileId = record.files[0].id;

    expect(await service.findAll()).toHaveLength(1);
    expect(await optionsService.findAll()).toHaveLength(1);
    expect(await fileService.findFile(fileId)).toBeDefined();

    await service.remove(record.id);
    expect(await service.findAll()).toHaveLength(0);
    expect(await optionsService.findAll()).toHaveLength(0);
    await expect(fileService.findFile(fileId)).rejects.toThrow(
      EntityNotFoundError,
    );
  });

  it('should update entity props', async () => {
    const createDto = createSubmissionDto();
    const record = await service.create(createDto);

    const updateDto = new UpdateSubmissionDto();
    updateDto.isScheduled = true;
    updateDto.scheduleType = ScheduleType.RECURRING;
    updateDto.scheduledFor = '*';
    updateDto.metadata = {
      test: 'test',
    } as unknown as ISubmissionMetadata;
    updateDto.dependsOn = ['00000000-0000-4000-8000-000000000001'];

    const updatedRecord = await service.update(record.id, updateDto);
    expect(updatedRecord.isScheduled).toEqual(updateDto.isScheduled);
    expect(updatedRecord.schedule.scheduleType).toEqual(updateDto.scheduleType);
    expect(updatedRecord.schedule.scheduledFor).toEqual(updateDto.scheduledFor);
    expect(updatedRecord.metadata).toEqual(updateDto.metadata);
    expect(updatedRecord.dependsOn).toEqual(updateDto.dependsOn);
  });

  it('should reject updates while a submission is accepted', async () => {
    const record = await service.create(createSubmissionDto());
    await acceptSubmission(record.id);

    await expect(
      service.update(record.id, {
        metadata: { changed: true } as unknown as ISubmissionMetadata,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(service.findByIdOrThrow(record.id)).resolves.toMatchObject({
      metadata: {},
    });
  });

  it('should reject file changes while a submission is accepted', async () => {
    const createDto = createSubmissionDto();
    createDto.type = SubmissionType.FILE;
    const record = await service.create(createDto, createMulterData(setup()));
    const file = record.files[0];
    await acceptSubmission(record.id);

    await expect(
      module.get(FileSubmissionService).updateMetadata(file.id, {
        ...file.metadata,
        spoilerText: 'blocked',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(service.findByIdOrThrow(record.id)).resolves.toMatchObject({
      files: [{ metadata: { spoilerText: '' } }],
    });
  });

  it('should reject a direct dependency cycle', async () => {
    const submission = await service.create(createSubmissionDto());
    const updateDto = new UpdateSubmissionDto();
    updateDto.dependsOn = [submission.id];
    updateDto.deletedWebsiteOptions = [submission.options[0].id];

    await expect(service.update(submission.id, updateDto)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.findByIdOrThrow(submission.id)).resolves.toMatchObject(
      {
        dependsOn: [],
        options: [{ id: submission.options[0].id }],
      },
    );
  });

  it('should reject a transitive dependency cycle', async () => {
    const first = await service.create(createSubmissionDto());
    const second = await service.create(createSubmissionDto());
    const third = await service.create(createSubmissionDto());

    await service.update(second.id, { dependsOn: [first.id] });
    await service.update(third.id, { dependsOn: [second.id] });

    await expect(
      service.update(first.id, { dependsOn: [third.id] }),
    ).rejects.toThrow(BadRequestException);
    await expect(service.findByIdOrThrow(first.id)).resolves.toMatchObject({
      dependsOn: [],
    });
  });

  it('should serialize reciprocal dependency updates', async () => {
    const first = await service.create(createSubmissionDto());
    const second = await service.create(createSubmissionDto());

    const results = await Promise.allSettled([
      service.update(first.id, { dependsOn: [second.id] }),
      service.update(second.id, { dependsOn: [first.id] }),
    ]);

    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === 'rejected'),
    ).toHaveLength(1);
    const [updatedFirst, updatedSecond] = await Promise.all([
      service.findByIdOrThrow(first.id),
      service.findByIdOrThrow(second.id),
    ]);
    expect(
      [
        updatedFirst.dependsOn.includes(second.id),
        updatedSecond.dependsOn.includes(first.id),
      ].filter(Boolean),
    ).toHaveLength(1);
  });

  it('should drop a removed submission from dependent dependsOn arrays', async () => {
    const removed = await service.create(createSubmissionDto());
    const kept = await service.create(createSubmissionDto());
    const dependent = await service.create(createSubmissionDto());
    const unrelated = await service.create(createSubmissionDto());

    await service.update(dependent.id, { dependsOn: [removed.id, kept.id] });

    await service.remove(removed.id);

    await expect(service.findByIdOrThrow(dependent.id)).resolves.toMatchObject({
      dependsOn: [kept.id],
    });
    await expect(service.findByIdOrThrow(unrelated.id)).resolves.toMatchObject({
      dependsOn: [],
    });
  });

  it('should reject deletion that would rewrite an accepted dependent', async () => {
    const removed = await service.create(createSubmissionDto());
    const dependent = await service.create(createSubmissionDto());
    await service.update(dependent.id, { dependsOn: [removed.id] });
    await acceptSubmission(dependent.id);

    await expect(service.remove(removed.id)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(service.findByIdOrThrow(removed.id)).resolves.toBeDefined();
    await expect(service.findByIdOrThrow(dependent.id)).resolves.toMatchObject({
      dependsOn: [removed.id],
    });
  });

  it('should remove entity options', async () => {
    const createDto = createSubmissionDto();
    const record = await service.create(createDto);

    const updateDto = new UpdateSubmissionDto();
    updateDto.deletedWebsiteOptions = [record.options[0].id];

    const updatedRecord = await service.update(record.id, updateDto);
    expect(updatedRecord.options).toHaveLength(0);
  });

  it('should update entity options', async () => {
    const createDto = createSubmissionDto();
    const record = await service.create(createDto);

    const updateDto = new UpdateSubmissionDto();
    updateDto.newOrUpdatedOptions = [
      {
        ...record.options[0],
        data: {
          rating: SubmissionRating.GENERAL,
          title: 'Updated',
        },
      } as unknown as WebsiteOptionsDto<IWebsiteFormFields>,
    ];

    const updatedRecord = await service.update(record.id, updateDto);
    expect(updatedRecord.options[0].data.title).toEqual('Updated');
  });

  it('should serialize entity', async () => {
    const createDto = createSubmissionDto();
    const record = await service.create(createDto);

    const serialized = JSON.stringify(record.toDTO());
    expect(serialized).toBeDefined();
  });

  it('should reorder entities', async () => {
    const createDto = createSubmissionDto();
    const record1 = await service.create(createDto);
    const record2 = await service.create(createDto);
    const record3 = await service.create(createDto);

    // Move record1 after record2 (from position 0 to after position 1)
    await service.reorder(record1.id, record2.id, 'after');
    const records = (await service.findAll()).sort((a, b) => a.order - b.order);
    expect(records[0].id).toEqual(record2.id);
    expect(records[1].id).toEqual(record1.id);
    expect(records[2].id).toEqual(record3.id);
  });

  it('should create multi submissions onModuleInit', async () => {
    service.onModuleInit();
    await waitUntilPromised(async () => {
      const records = await service.findAll();
      return records.length === 2;
    }, 50);
    const records = await service.findAll();
    expect(records).toHaveLength(2);
    expect(records[0].isMultiSubmission).toBeTruthy();
    expect(records[1].isMultiSubmission).toBeTruthy();
  });

  it('should apply template', async () => {
    const account = await createAccount();
    const createDto = createSubmissionDto();
    const record = await service.create(createDto);

    createDto.isTemplate = true;
    createDto.name = 'Template';
    const template = await service.create(createDto);
    await websiteOptionsService.create({
      submissionId: template.id,
      accountId: account.id,
      data: {
        title: 'Template Test',
        rating: SubmissionRating.MATURE,
      },
    });

    const updatedTemplate = await service.updateTemplateName(template.id, {
      name: 'Updated',
    });

    expect(updatedTemplate.metadata.template?.name).toEqual('Updated');

    const updatedRecord = await service.applyOverridingTemplate(
      record.id,
      template.id,
    );
    const defaultOptions = updatedRecord.options[0];
    // The default title should not be updated
    expect(defaultOptions.data.title).toEqual('Test');
    const nonDefault = updatedRecord.options.find((o) => !o.isDefault);
    expect(nonDefault).toBeDefined();
    expect(nonDefault?.data.title).toEqual('Template Test');
    expect(nonDefault?.data.rating).toEqual(SubmissionRating.MATURE);

    const withTemplateTitle = await service.applyOverridingTemplate(
      record.id,
      template.id,
      true,
    );
    expect(
      withTemplateTitle.options.find((option) => option.isDefault)?.data.title,
    ).toEqual('Template');
    expect(
      withTemplateTitle.options.find((option) => !option.isDefault)?.data.title,
    ).toEqual('Template Test');
  });

  it('should reject a template with a different submission type without changing options', async () => {
    const templateDto = createSubmissionDto();
    templateDto.type = SubmissionType.FILE;
    templateDto.isTemplate = true;
    const template = await service.create(templateDto);
    const record = await service.create(createSubmissionDto());

    await expect(
      service.applyOverridingTemplate(record.id, template.id),
    ).rejects.toThrow(BadRequestException);

    const unchangedRecord = await service.findByIdOrThrow(record.id);
    expect(unchangedRecord.options).toEqual(record.options);
  });

  it.each([true, false])(
    'should reject mixed submission types before changing any options (merge=%s)',
    async (merge) => {
      const sourceDto = createSubmissionDto();
      sourceDto.isMultiSubmission = true;
      const source = await service.create(sourceDto);
      const matching = await service.create(createSubmissionDto());
      const mismatchedDto = createSubmissionDto();
      mismatchedDto.type = SubmissionType.FILE;
      mismatchedDto.isTemplate = true;
      const mismatched = await service.create(mismatchedDto);

      await expect(
        service.applyMultiSubmission({
          submissionToApply: source.id,
          submissionIds: [matching.id, mismatched.id],
          merge,
        }),
      ).rejects.toThrow(BadRequestException);

      for (const record of [matching, mismatched]) {
        const unchangedRecord = await service.findByIdOrThrow(record.id);
        expect(unchangedRecord.options).toEqual(record.options);
      }
    },
  );

  it('should apply multi submission merge', async () => {
    const account = await createAccount();
    const createDto = createSubmissionDto();
    const record = await service.create(createDto);

    createDto.isMultiSubmission = true;
    createDto.name = 'Multi';
    const multi = await service.create(createDto);
    await websiteOptionsService.create({
      submissionId: multi.id,
      accountId: account.id,
      data: {
        title: 'Multi Test',
        rating: SubmissionRating.MATURE,
      },
    });

    await service.applyMultiSubmission({
      submissionToApply: multi.id,
      submissionIds: [record.id],
      merge: true,
    });

    const updatedRecord = await service.findByIdOrThrow(record.id);
    const defaultOptions = updatedRecord.options[0];
    const multiDefaultOptions = multi.options.find((o) => o.isDefault);
    // The default title should not be updated
    expect(defaultOptions.data.title).not.toEqual(
      multiDefaultOptions?.data.title,
    );
    const nonDefault = updatedRecord.options.find((o) => !o.isDefault);
    expect(nonDefault).toBeDefined();
    expect(nonDefault?.data.title).toEqual('Multi Test');
    expect(nonDefault?.data.rating).toEqual(SubmissionRating.MATURE);
  });

  it('should apply multi submission without merge', async () => {
    const account = await createAccount();
    const createDto = createSubmissionDto();
    const record = await service.create(createDto);

    createDto.isMultiSubmission = true;
    createDto.name = 'Multi';
    const multi = await service.create(createDto);
    await websiteOptionsService.create({
      submissionId: multi.id,
      accountId: account.id,
      data: {
        title: 'Multi Test',
        rating: SubmissionRating.MATURE,
      },
    });

    await service.applyMultiSubmission({
      submissionToApply: multi.id,
      submissionIds: [record.id],
      merge: false,
    });

    const updatedRecord = await service.findByIdOrThrow(record.id);
    const multiSubmission = await service.findByIdOrThrow(multi.id);
    expect(updatedRecord.options).toHaveLength(multiSubmission.options.length);
    const defaultOptions = updatedRecord.options.find((o) => o.isDefault);
    const nonDefault = updatedRecord.options.find((o) => !o.isDefault);
    expect(nonDefault).toBeDefined();
    expect(nonDefault?.data).toEqual(multiSubmission.options[1].data);
    expect(defaultOptions).toBeDefined();
    expect(defaultOptions?.data).toEqual({
      ...multiSubmission.options[0].data,
      title: defaultOptions?.data.title,
    });
  });

  it('should duplicate submission', async () => {
    const account = await createAccount();
    const createDto = createSubmissionDto();
    createDto.type = SubmissionType.FILE;
    createDto.dependsOn = ['00000000-0000-4000-8000-000000000001'];
    const path = setup();
    const fileInfo = createMulterData(path);

    const record = await service.create(createDto, fileInfo);
    await websiteOptionsService.create({
      submissionId: record.id,
      accountId: account.id,
      data: {
        title: 'Duplicate Test',
        rating: SubmissionRating.MATURE,
      },
    });

    await service.duplicate(record.id);

    const records = await service.findAll();
    const duplicated = records.find((r) => r.id !== record.id);
    expect(duplicated).toBeDefined();
    expect(duplicated?.type).toEqual(record.type);
    expect(duplicated?.options).toHaveLength(2);
    expect(duplicated?.files).toHaveLength(1);
    expect(duplicated?.order).toEqual(record.order);
    expect(duplicated?.dependsOn).toEqual(record.dependsOn);

    // Check that the metadata references the new file IDs
    const duplicatedFileId = duplicated?.files[0].id;
    const duplicatedMetadata = duplicated?.metadata as FileSubmissionMetadata;
    expect(duplicatedFileId).toBeDefined();

    for (const file of duplicated?.files ?? []) {
      expect(record.files.find((f) => f.id === file.id)).toBeUndefined();
    }

    // Check that the original metadata is preserved
    const originalMetadata = record?.metadata as FileSubmissionMetadata;
    for (const file of record.files) {
      expect(duplicated?.files.find((f) => f.id === file.id)).toBeUndefined();
    }
  });
});
