import { z } from 'zod';
import { createZodDto } from '../zod-dto';

export const ApplyTemplateSchema = z
  .object({
    applyTitle: z.boolean().default(false),
  })
  .default({ applyTitle: false });

export class ApplyTemplateDto extends createZodDto(ApplyTemplateSchema) {}
