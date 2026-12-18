import { z } from 'zod';
import { createZodDto } from '../zod-dto';
import { DirectoryWatcherImportAction } from '../../enums/directory-watcher-import-action.enum';

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

const extension = z
  .string()
  .trim()
  .transform((value) => value.replace(/^\./, '').toLowerCase())
  .pipe(z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, 'Enter a single extension'));

const folder = z
  .string()
  .trim()
  .transform((value) => value.replace(/\\/g, '/'))
  .refine(
    (value) =>
      value.length > 0 &&
      !value.startsWith('/') &&
      !/^[a-z]:/i.test(value) &&
      !value.includes('\0') &&
      !value.split('/').some((part) => part === '.' || part === '..'),
    'Enter a folder path relative to the watched folder',
  )
  .transform((value) => value.split('/').filter(Boolean).join('/'));

export const DirectoryWatcherFiltersSchema = z.object({
  allowList: z.array(extension).transform(unique).optional(),
  includeSubfolders: z.boolean().optional(),
  folderAllowList: z.array(folder).transform(unique).optional(),
  folderExcludeList: z.array(folder).transform(unique).optional(),
});

export const CreateDirectoryWatcherSchema =
  DirectoryWatcherFiltersSchema.extend({
    importAction: z.enum(DirectoryWatcherImportAction),
    importDuplicateFiles: z.boolean().optional(),
    path: z.string().optional(),
  });

export class CreateDirectoryWatcherDto extends createZodDto(
  CreateDirectoryWatcherSchema,
) {}
