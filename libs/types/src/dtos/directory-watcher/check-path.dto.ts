import { z } from 'zod';
import { createZodDto } from '../zod-dto';
import { DirectoryWatcherFiltersSchema } from './create-directory-watcher.dto';

export const CheckPathSchema = DirectoryWatcherFiltersSchema.extend({
  path: z.string().min(1).describe('The directory path to check'),
});

export class CheckPathDto extends createZodDto(CheckPathSchema) {}
