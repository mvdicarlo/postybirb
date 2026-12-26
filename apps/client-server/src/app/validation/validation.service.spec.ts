import { EventEmitterModule } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { clearDatabase } from '@postybirb/database';
import { FileConverterService } from '../file-converter/file-converter.service';
import { FileModule } from '../file/file.module';
import { FileService } from '../file/file.service';
import { CreateFileService } from '../file/services/create-file.service';
import { UpdateFileService } from '../file/services/update-file.service';
import { SharpInstanceManager } from '../image-processing/sharp-instance-manager';
import { TestPlatformModule } from '../platform/testing/test-platform.module';
import { PostParsersModule } from '../post-parsers/post-parsers.module';
import { PostParsersService } from '../post-parsers/post-parsers.service';
import { WebsiteImplProvider } from '../websites/implementations/provider';
import { DefaultWebsiteOptions } from '../websites/models/default-website-options';
import { WebsiteRegistryService } from '../websites/website-registry.service';
import { WebsitesModule } from '../websites/websites.module';
import { ValidationService } from './validation.service';

describe('ValidationService', () => {
  let service: ValidationService;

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
    }).compile();

    service = module.get<ValidationService>(ValidationService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should attach the form label to field messages', () => {
    const fields = new DefaultWebsiteOptions().getFormFields();

    // eslint-disable-next-line @typescript-eslint/dot-notation
    const [withField, withoutField] = service['addFieldLabels'](
      [
        {
          id: 'validation.field.required',
          field: 'rating' as never,
          values: {},
        },
        { id: 'validation.file.all-ignored', values: {} },
      ],
      fields,
    );

    expect(withField.fieldLabel).toBe('rating');
    expect(withoutField).not.toHaveProperty('fieldLabel');
  });
});
