import {
  BooleanField,
  DescriptionField,
  RatingField,
  SelectField,
  TagField,
  TextField,
} from '@postybirb/form-builder';
import {
  DefaultTagValue,
  DescriptionType,
  DescriptionValue,
  SubmissionRating,
  TagValue,
} from '@postybirb/types';
import { sql } from 'drizzle-orm';
import { MigrateWebsiteOptions } from '../../../decorators/migrate-website-options.decorator';
import { BaseWebsiteOptions } from '../../../models/base-website-options';

export enum BlueskyWhoCanReply {
  Mention = 'mention',
  Following = 'following',
  Followers = 'followers',
}

@MigrateWebsiteOptions([
  {
    version: 1,
    name: 'Convert reply permissions to array to allow more fine grained control',

    where: ({ data }) => sql`json_type(${data}, '$.whoCanReply') = 'text'`,
    migrate(raw) {
      if (typeof raw.whoCanReply !== 'string') {
        return { ...raw };
      }

      const { whoCanReply, ...data } = raw as {
        whoCanReply: string;
        whoCanReplyGlobal: string;
        whoCanReplyConfigurable: string[];
      };
      data.whoCanReplyGlobal = !whoCanReply
        ? ''
        : whoCanReply === 'nobody'
          ? 'nobody'
          : 'configurable';

      if (data.whoCanReplyGlobal === 'configurable') {
        data.whoCanReplyConfigurable = [];
        data.whoCanReplyConfigurable.push(...whoCanReply.split(','));
      }

      return data;
    },
  },
  {
    version: 2,
    name: 'Convert label rating to multiple selections',
    where: ({ data }) => sql`json_type(${data}, '$.labelRating') = 'text'`,
    migrate(raw) {
      if (typeof raw.labelRating !== 'string') {
        return { ...raw };
      }

      return { ...raw, labelRating: [raw.labelRating] };
    },
  },
  {
    version: 3,
    name: 'Reset rating to use default part value',
    where: ({ data }) => sql`json_type(${data}, '$.rating') = 'text'`,
    migrate({ rating: _, ...raw }) {
      return { ...raw };
    },
  },
])
export class BlueskyFileSubmission extends BaseWebsiteOptions {
  @RatingField({
    required: false,
    hidden: true,
  })
  declare rating: SubmissionRating;

  @DescriptionField({
    descriptionType: DescriptionType.CUSTOM,
    maxDescriptionLength: Infinity, // Custom length calculation is handled by validation logic
    expectsInlineTags: true,
    expectsInlineTitle: true,
  })
  declare description: DescriptionValue;

  @TagField({
    spaceReplacer: '_',
  })
  tags: TagValue = DefaultTagValue();

  override processTag(tag: string) {
    return `${tag.replaceAll(/\s+/g, '_')}`;
  }

  // Note: in v3 it was label_rating
  @SelectField({
    label: 'rating',
    required: true,
    allowMultiple: true,
    minSelected: 1,
    options: [
      {
        value: '',
        label: 'None (suitable for all ages)',
        mutuallyExclusive: true,
      },
      { value: 'sexual', label: 'Sexually suggestive (18+)' },
      { value: 'nudity', label: 'Non-sexual nudity' },
      { value: 'porn', label: 'Adult content (18+)' },
      { value: 'graphic-media', label: 'Graphic media / violence (18+)' },
    ],
    section: 'website',
    span: 6,
  })
  labelRating: ('' | 'sexual' | 'nudity' | 'porn' | 'graphic-media')[] = [];

  @TextField({ label: 'replyToUrl', section: 'website', span: 6 })
  replyToUrl?: string;

  @TextField({ label: 'quotePostUrl', section: 'website', span: 6 })
  quotePostUrl?: string;

  @SelectField<BlueskyFileSubmission>({
    label: 'whoCanReply',
    section: 'website',
    span: 6,
    options: [
      { value: '', label: 'Everybody' },
      { value: 'nobody', label: 'Nobody' },
      { value: 'configurable', label: 'Configure' },
    ],
  })
  whoCanReplyGlobal?: '' | 'nobody' | 'configurable';

  @SelectField<BlueskyFileSubmission>({
    label: 'whoCanReply',
    section: 'website',
    span: 6,
    allowMultiple: true,
    options: [],
    derive: [
      {
        key: 'whoCanReplyConfigurable',
        populate: 'options',
      },
    ],
    showWhen: [['whoCanReplyGlobal', ['configurable']]],
  })
  whoCanReplyConfigurable?: string[];

  @BooleanField({ label: 'allowQuotePosts', section: 'website', span: 8 })
  allowQuotePosts = true;
}
