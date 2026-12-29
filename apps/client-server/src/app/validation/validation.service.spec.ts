import { EventEmitterModule } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import {
  Account,
  clearDatabase,
  Submission,
  WebsiteOptions,
} from '@postybirb/database';
import { PlatformService } from '@postybirb/platform';
import { SubmissionRating, SubmissionType } from '@postybirb/types';
import { FileConverterService } from '../file-converter/file-converter.service';
import { FileModule } from '../file/file.module';
import { FileService } from '../file/file.service';
import { CreateFileService } from '../file/services/create-file.service';
import { UpdateFileService } from '../file/services/update-file.service';
import { SharpInstanceManager } from '../image-processing/sharp-instance-manager';
import { TestPlatformModule } from '../platform/testing/test-platform.module';
import { PostParsersModule } from '../post-parsers/post-parsers.module';
import { PostParsersService } from '../post-parsers/post-parsers.service';
import Adore34 from '../websites/implementations/adore34/adore34.website';
import FurAffinity from '../websites/implementations/fur-affinity/fur-affinity.website';
import { WebsiteImplProvider } from '../websites/implementations/provider';
import Tumblr from '../websites/implementations/tumblr/tumblr.website';
import { DefaultWebsiteOptions } from '../websites/models/default-website-options';
import { UnknownWebsite } from '../websites/website';
import { WebsiteRegistryService } from '../websites/website-registry.service';
import { WebsitesModule } from '../websites/websites.module';
import { ValidationService } from './validation.service';

describe('ValidationService', () => {
  let service: ValidationService;
  let platform: PlatformService;
  const findInstance = jest.fn<UnknownWebsite | undefined, [Account]>();
  const parse: PostParsersService['parse'] = async (
    submission,
    _website,
    option,
  ) => ({
    submission,
    options: {
      ...option.data,
      rating: SubmissionRating.GENERAL,
      tags: [],
      description: 'Test description',
    },
  });

  beforeEach(async () => {
    clearDatabase();
    const module: TestingModule = await Test.createTestingModule({
      imports: [
        EventEmitterModule.forRoot(),
        TestPlatformModule,
        WebsitesModule,
        PostParsersModule,
        FileModule,
      ],
      providers: [
        WebsiteImplProvider,
        ValidationService,
        WebsiteRegistryService,
        PostParsersService,
        FileConverterService,
        FileService,
        CreateFileService,
        UpdateFileService,
        SharpInstanceManager,
      ],
    })
      .overrideProvider(WebsiteRegistryService)
      .useValue({ findInstance })
      .overrideProvider(PostParsersService)
      .useValue({ parse })
      .compile();

    service = module.get(ValidationService);
    platform = module.get(PlatformService);
  });

  afterEach(() => {
    findInstance.mockReset();
    jest.restoreAllMocks();
  });

  async function validateSelect(
    website: UnknownWebsite,
    field: string,
    value: string | string[],
    type = SubmissionType.FILE,
  ) {
    findInstance.mockReturnValue(website);
    const option = new WebsiteOptions({
      accountId: website.account.id,
      data: Object.assign(website.getModelFor(type), {
        [field]: value,
      }),
    });
    option.account = website.account;
    const submission = new Submission({ type });
    submission.files = [];
    submission.options = [
      new WebsiteOptions({
        isDefault: true,
        data: new DefaultWebsiteOptions(),
      }),
      option,
    ];

    const result = await service.validate(submission, option);
    expect(result.warnings).not.toContainEqual(
      expect.objectContaining({ id: 'validation.failed' }),
    );
    return result.errors.filter((error) => error.field === field);
  }

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('rejects a saved Tumblr blog after it disappears from the account', async () => {
    const website = new Tumblr(new Account({ website: 'tumblr' }), platform);
    const retainedBlog = { value: 't:retained', label: 'Retained blog' };
    const websiteData = jest.spyOn(website, 'getWebsiteData').mockReturnValue({
      blogs: [retainedBlog, { value: 't:removed', label: 'Old blog' }],
    });

    expect(await validateSelect(website, 'blog', 't:removed')).toEqual([]);

    websiteData.mockReturnValue({ blogs: [retainedBlog] });
    expect(await validateSelect(website, 'blog', 't:removed')).toEqual([
      {
        id: 'validation.select-field.invalid-option',
        values: { invalidOptions: ['t:removed'] },
        field: 'blog',
      },
    ]);
  });

  it('rejects removed Fur Affinity folders but keeps valid nested selections', async () => {
    const website = new FurAffinity(
      new Account({ website: 'fur-affinity' }),
      platform,
    );
    const selected = ['kept', 'removed'];
    const expectedError = (invalidOptions: string[]) => ({
      id: 'validation.select-field.invalid-option',
      values: { invalidOptions },
      field: 'folders',
    });

    // No folder list has been fetched yet.
    expect(await validateSelect(website, 'folders', selected)).toEqual([]);

    const websiteData = jest.spyOn(website, 'getWebsiteData').mockReturnValue({
      folders: [
        {
          label: 'Gallery',
          items: [
            { label: 'Art', items: [{ value: 'kept', label: 'Kept folder' }] },
          ],
        },
      ],
    });
    expect(await validateSelect(website, 'folders', selected)).toEqual([
      expectedError(['removed']),
    ]);

    websiteData.mockReturnValue({ folders: [] });
    expect(await validateSelect(website, 'folders', selected)).toEqual([
      expectedError(selected),
    ]);
    expect(await validateSelect(website, 'folders', [])).toEqual([]);
  });

  it('ignores removed tiers when the Adore34 post does not use tier access', async () => {
    const website = new Adore34(new Account({ website: 'adore34' }), platform);
    jest.spyOn(website, 'getFormProperties').mockReturnValue({ tiers: [] });

    expect(
      await validateSelect(
        website,
        'tiers',
        ['removed'],
        SubmissionType.MESSAGE,
      ),
    ).toEqual([]);
  });
});
