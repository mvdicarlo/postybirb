import {
  getWebsiteOptionsMigrations,
  MigrateWebsiteOptions,
} from '../../../decorators/migrate-website-options.decorator';
import { BlueskyFileSubmission } from './bluesky-file-submission';

@MigrateWebsiteOptions(getWebsiteOptionsMigrations(BlueskyFileSubmission))
export class BlueskyMessageSubmission extends BlueskyFileSubmission {}
