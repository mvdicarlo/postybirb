/**
 * ValidationTranslation - Translates validation message IDs to localized JSX.
 */

import { Plural, Trans } from '@lingui/react/macro';
import { Text } from '@mantine/core';
import {
  FileType,
  SubmissionRating,
  ValidationMessage,
} from '@postybirb/types';
import { filesize } from 'filesize';

export const TranslationMessages = {
  'validation.failed': (props: { message: string }) => {
    const message = props?.message;
    return <Trans>Failed to validate submission: {message}</Trans>;
  },

  'validation.description.required': () => (
    <Trans>Description shouldn't be empty</Trans>
  ),

  'validation.description.max-length': (props: {
    currentLength: number;
    maxLength: number;
  }) => {
    const maxLength = props?.maxLength ?? 0;
    const currentLength = props?.currentLength ?? 0;
    return (
      <>
        <Trans>
          Description length is greater then maximum ({currentLength} /{' '}
          {maxLength})
        </Trans>{' '}
        <Trans>
          The inserted title, tags and shortcuts are counted too, open the
          description preview to see the full text.
        </Trans>
      </>
    );
  },

  'validation.description.min-length': (props: {
    currentLength: number;
    minLength: number;
  }) => {
    const minLength = props?.minLength ?? 0;
    const currentLength = props?.currentLength ?? 0;
    return (
      <Trans>
        Description length is lower then minimum ({currentLength} / {minLength})
      </Trans>
    );
  },

  'validation.description.missing-tags': () => (
    <Trans>
      Tags won't be inserted. Add tags shortcut or enable 'Insert tags at end'
    </Trans>
  ),
  'validation.description.unexpected-tags': () => (
    <Trans>
      Website has a dedicated tags field. Remove tags shortcut or disable
      'Insert tags at end'
    </Trans>
  ),
  'validation.description.missing-title': () => (
    <Trans>
      Title won't be inserted. Add title shortcut or enable 'Insert title at
      start'
    </Trans>
  ),
  'validation.description.unexpected-title': () => (
    <Trans>
      Website has a dedicated title field. Remove title shortcut or disable
      'Insert title at start'
    </Trans>
  ),

  'validation.file.file-batch-size': (props: {
    maxBatchSize: number;
    expectedBatchesToCreate: number;
  }) => {
    const { maxBatchSize, expectedBatchesToCreate } = props;
    return (
      <Trans>
        Submission will be split into {expectedBatchesToCreate} different
        submissions with {maxBatchSize}{' '}
        <Plural value={maxBatchSize} one="file each" other="files each" />.
      </Trans>
    );
  },

  'validation.file.text-file-no-fallback': (props: {
    fileName: string;
    fileExtension: string;
    fileId: string;
  }) => {
    const { fileExtension } = props;
    return (
      <Trans>
        Unsupported file type {fileExtension}. Please provide fallback text.
      </Trans>
    );
  },

  'validation.file.invalid-mime-type': (props: {
    mimeType: string;
    acceptedMimeTypes: string[];
    fileId: string;
  }) => {
    const { mimeType, acceptedMimeTypes } = props;
    return (
      <>
        <Trans>Unsupported file type {mimeType}</Trans> (
        {acceptedMimeTypes.join(', ')})
      </>
    );
  },

  'validation.file.all-ignored': () => (
    <Trans>All files are marked ignored.</Trans>
  ),

  'validation.file.unsupported-file-type': (props: {
    fileName: string;
    fileType: FileType;
    fileId: string;
  }) => {
    const { fileType } = props;
    let fileTypeString;
    switch (fileType) {
      case FileType.IMAGE:
        fileTypeString = <Trans>Image</Trans>;
        break;
      case FileType.VIDEO:
        fileTypeString = <Trans>Video</Trans>;
        break;
      case FileType.TEXT:
        fileTypeString = <Trans>Text</Trans>;
        break;
      case FileType.AUDIO:
        fileTypeString = <Trans>Audio</Trans>;
        break;
      default:
        fileTypeString = <Trans>Unknown</Trans>;
        break;
    }
    return <Trans>Unsupported submission type: {fileTypeString}</Trans>;
  },

  'validation.file.file-size': (props: {
    maxFileSize: number;
    fileSize: number;
    fileName: string;
    fileId: string;
  }) => {
    const { maxFileSize, fileSize } = props;
    const fileSizeString = filesize(fileSize);
    const maxFileSizeString = filesize(maxFileSize);
    return (
      <Trans>
        ({fileSizeString}) is too large (max {maxFileSizeString}) and an attempt
        will be made to reduce size when posting
      </Trans>
    );
  },

  'validation.file.image-resize': () => (
    <Trans>File will be modified to support website requirements</Trans>
  ),

  'validation.file.alt-text.max-length': (props: {
    fileName: string;
    fileId: string;
    currentLength: number;
    maxLength: number;
  }) => {
    const maxLength = props?.maxLength ?? 0;
    const currentLength = props?.currentLength ?? 0;
    const { fileName } = props;
    return (
      <Trans>
        ({fileName}) Alt text length is greater then maximum ({currentLength} /{' '}
        {maxLength}) and will be trimmed.
      </Trans>
    );
  },

  'validation.tags.max-tags': (props: {
    currentLength: number;
    maxLength: number;
  }) => {
    const { maxLength, currentLength } = props;
    return (
      <Trans>
        Tag limit reached ({currentLength} / {maxLength})
      </Trans>
    );
  },

  'validation.tags.min-tags': (props: {
    currentLength: number;
    minLength: number;
  }) => {
    const { minLength, currentLength } = props;
    return (
      <>
        <Trans>
          Requires at least {minLength}{' '}
          <Plural value={minLength} one="tag" other="tags" />
        </Trans>
        <Text inherit span>
          {' '}
          ({currentLength} / {minLength})
        </Text>
      </>
    );
  },

  'validation.tags.max-tag-length': (props: {
    tags: string[];
    maxLength: number;
  }) => {
    const { tags, maxLength } = props;
    return (
      <>
        <Trans>Tags longer than {maxLength} characters will be skipped</Trans>:{' '}
        <span>{tags.join(', ')}</span>
      </>
    );
  },

  'validation.tags.double-hashtag': (props: { tags: string[] }) => {
    const { tags } = props;
    return (
      <>
        <Trans>Tags should not start with #</Trans>:{' '}
        <span>{tags.join(', ')}</span>
      </>
    );
  },

  'validation.title.max-length': (props: {
    currentLength: number;
    maxLength: number;
  }) => {
    const { maxLength, currentLength } = props;
    const translatedMsg = (
      <Trans>Title is too long and will be truncated</Trans>
    );
    return (
      <>
        {translatedMsg} ({currentLength} / {maxLength})
      </>
    );
  },

  'validation.title.min-length': (props: {
    currentLength: number;
    minLength: number;
  }) => {
    const { minLength, currentLength } = props;
    return (
      <>
        <Trans>Title is too short</Trans> ({currentLength} / {minLength})
      </>
    );
  },

  'validation.file.itaku.must-share-feed': () => (
    <Trans>Share on Feed is required to support posting multiple files.</Trans>
  ),

  'validation.select-field.min-selected': (props: {
    minSelected: number;
    currentSelected: number;
  }) => {
    const { currentSelected, minSelected } = props;
    return (
      <Trans>
        Requires at least {minSelected}{' '}
        <Plural
          value={minSelected}
          one="option selected"
          other="options selected"
        />{' '}
        ({currentSelected} / {minSelected})
      </Trans>
    );
  },

  'validation.select-field.invalid-option': (props: {
    invalidOptions: string[];
  }) => {
    const { invalidOptions } = props;
    return (
      <span>
        <Trans>Unknown choice</Trans>: {invalidOptions.join(', ')}
      </span>
    );
  },

  'validation.field.required': () => <Trans>Required</Trans>,

  'validation.datetime.invalid-format': (props: { value: string }) => {
    const { value } = props;
    return (
      <Trans>Invalid date format: {value}. Expected ISO date string.</Trans>
    );
  },

  'validation.datetime.min': (props: {
    currentDate: string;
    minDate: string;
  }) => {
    const { currentDate, minDate } = props;
    return (
      <Trans>
        Date {currentDate} is before minimum allowed date {minDate}
      </Trans>
    );
  },

  'validation.datetime.max': (props: {
    currentDate: string;
    maxDate: string;
  }) => {
    const { currentDate, maxDate } = props;
    return (
      <Trans>
        Date {currentDate} is after maximum allowed date {maxDate}
      </Trans>
    );
  },

  'validation.datetime.range': (props: {
    currentDate: string;
    minDate: string;
    maxDate: string;
  }) => {
    const { currentDate, minDate, maxDate } = props;
    return (
      <Trans>
        Date {currentDate} is outside allowed range ({minDate} - {maxDate})
      </Trans>
    );
  },

  'validation.replyurl.invalid-reply-url': ({ error }: { error: string }) => {
    // eslint-disable-next-line no-param-reassign, lingui/no-unlocalized-strings
    error = error.replace('Invalid post URL to reply to', '');
    return (
      <>
        <Trans>Invalid post URL to reply to.</Trans>
        {error ? ` ${error}` : ''}
      </>
    );
  },

  'validation.quoteurl.invalid-quote-url': ({ error }: { error: string }) => {
    // eslint-disable-next-line no-param-reassign, lingui/no-unlocalized-strings
    error = error.replace('Invalid post URL to quote', '');
    return (
      <>
        <Trans>Invalid post URL to quote.</Trans>
        {error ? ` ${error}` : ''}
      </>
    );
  },

  'validation.file.twitter-unofficial.rating-matches-default': () => (
    <Trans>
      Make sure that the default rating matches Twitter / X blur content field.
    </Trans>
  ),

  'validation.description.twitter-unofficial.invalid-mentions': ({
    mentions,
  }: {
    mentions: string[];
  }) => {
    const mentionsList = mentions.join(', ');
    return <Trans>These mentioned users don't exist: {mentionsList}</Trans>;
  },

  'validation.file.bluesky.unsupported-combination-of-files': () => (
    <Trans>
      Supports either a set of images, a single video, or a single GIF.
    </Trans>
  ),

  'validation.file.bluesky.gif-conversion': () => (
    <Trans>Bluesky automatically converts GIFs to videos.</Trans>
  ),

  'validation.file.bluesky.rating-matches-default': () => (
    <Trans>
      Make sure that the default rating matches Bluesky Label Rating.
    </Trans>
  ),

  'validation.bluesky.content-labels.none-exclusive': () => (
    <Trans>Select None on its own, or select one or more content labels.</Trans>
  ),

  'validation.description.bluesky.invalid-mentions': ({
    mentions,
  }: {
    mentions: string[];
  }) => {
    const mentionsList = mentions.join(', ');
    return (
      <Trans>
        These mentioned users don't exist: {mentionsList}. Ensure that their tag
        is correct (e.g. name.bsky.social instead of name.bluesky.social)
      </Trans>
    );
  },

  'validation.file.e621.tags.network-error': () => (
    <Trans>Failed to validate tags. Please check them manually</Trans>
  ),

  'validation.file.e621.tags.recommended': ({
    generalTags,
    ExternalLink,
  }: {
    generalTags: number;
  } & WithExternalLink) => (
    <Trans>
      It is recommended to add at least 10 general tags{' '}
      <strong>( {generalTags} / 10 )</strong>. See{' '}
      <ExternalLink href="https://e621.net/help/tagging_checklist">
        tagging checklist
      </ExternalLink>
    </Trans>
  ),

  'validation.file.e621.user-feedback.network-error': () => (
    <Trans>
      Failed to get user warnings. You can check your account manually
    </Trans>
  ),

  'validation.file.e621.user-feedback.recent': ({
    feedback,
    negativeOrNeutral,
    username,
    ExternalLink,
  }: {
    negativeOrNeutral: string;
    feedback: string;
    username: string;
  } & WithExternalLink) => (
    <Trans>
      You have recent {negativeOrNeutral} feedback: {feedback}, you can view it
      <ExternalLink
        href={`https://e621.net/user_feedbacks?search[user_name]=${username}`}
      >
        here
      </ExternalLink>
    </Trans>
  ),

  'validation.file.e621.tags.missing': ({
    tag,
    ExternalLink,
  }: {
    tag: string;
  } & WithExternalLink) => (
    <Trans>
      Tag{' '}
      <ExternalLink
        href={`https://e621.net/wiki_pages/show_or_new?title=${tag}`}
      >
        {tag}
      </ExternalLink>{' '}
      does not exist yet or is invalid.
    </Trans>
  ),

  'validation.file.e621.tags.missing-create': ({
    tag,
    ExternalLink,
  }: {
    tag: string;
  } & WithExternalLink) => (
    <Trans>
      Tag{' '}
      <ExternalLink
        href={`https://e621.net/wiki_pages/show_or_new?title=${tag}`}
      >
        {tag}
      </ExternalLink>{' '}
      does not exist yet or is invalid. If you want to create a new tag, make a
      post with it, then go{' '}
      <ExternalLink href={`https://e621.net/tags?search[name]=${tag}`}>
        here
      </ExternalLink>
      , press edit and select tag category
    </Trans>
  ),

  'validation.file.e621.tags.invalid': ({
    tag,
    ExternalLink,
  }: {
    tag: string;
  } & WithExternalLink) => (
    <Trans>
      Tag{' '}
      <ExternalLink
        href={`https://e621.net/wiki_pages/show_or_new?title=${tag}`}
      >
        {tag}
      </ExternalLink>{' '}
      is invalid.
    </Trans>
  ),

  'validation.file.e621.tags.low-use': ({
    tag,
    postCount,
  }: {
    tag: string;
    postCount: number;
  }) => (
    <Trans>
      Tag {tag} has {postCount} post(s). Tag may be invalid or low use
    </Trans>
  ),

  'validation.folder.missing-or-invalid': () => (
    <Trans>Selected option is invalid or missing</Trans>
  ),

  'validation.file.instagram.invalid-aspect-ratio': (props: {
    fileName: string;
  }) => {
    const { fileName } = props;
    return (
      <Trans>
        File &quot;{fileName}&quot; has an unsupported aspect ratio for
        Instagram. Ratio must be between 3:4 and 1.91:1.
      </Trans>
    );
  },

  'validation.rating.unsupported-rating': (props: {
    rating: string;
  }): JSX.Element => {
    const { rating } = props;
    let ratingLabel: JSX.Element;
    switch (rating) {
      case SubmissionRating.GENERAL:
        ratingLabel = <Trans>General</Trans>;
        break;
      case SubmissionRating.MATURE:
        ratingLabel = <Trans>Mature</Trans>;
        break;
      case SubmissionRating.ADULT:
        ratingLabel = <Trans>Adult</Trans>;
        break;
      case SubmissionRating.EXTREME:
        ratingLabel = <Trans>Extreme</Trans>;
        break;
      default:
        ratingLabel = <span>{rating}</span>;
        break;
    }
    return <Trans>Unsupported rating: {ratingLabel}</Trans>;
  },

  'validation.tags.furaffinity.keywords-max-length': (props: {
    currentLength: number;
    maxLength: number;
  }) => {
    const { maxLength, currentLength } = props;
    return (
      <Trans>
        Keywords field limit reached ({currentLength} / {maxLength})
      </Trans>
    );
  },

  'validation.tags.furaffinity2.keywords-max-length': (props: {
    currentLength: number;
    maxLength: number;
  }) => {
    const { maxLength, currentLength } = props;
    return (
      <Trans>
        Keywords field limit reached ({currentLength} / {maxLength})
      </Trans>
    );
  },

  'validation.file.tailspace.comic-unavailable': () => (
    <Trans>
      You can no longer add pages to this comic. Log in to Tailspace again to
      refresh the list.
    </Trans>
  ),

  'validation.file.tailspace.comic-ignores-post-fields': () => (
    <Trans>
      The files are added as pages at the end of the comic. Title, description
      and tags are not used.
    </Trans>
  ),

  'validation.file.yiff-party.min-dimensions': (props: {
    fileName: string;
    minWidth: number;
    minHeight: number;
  }) => {
    const { fileName, minWidth, minHeight } = props;
    return (
      <Trans>
        {fileName} is too small for Yiff Party (minimum {minWidth} by{' '}
        {minHeight} pixels)
      </Trans>
    );
  },

  'validation.file.megalodon.invalid-reply-url': () => (
    <Trans>Invalid post URL to reply to.</Trans>
  ),
} satisfies Record<string, (props: any) => JSX.Element>;

type ExternalLinkComponent = (props: {
  href: string;
  children: React.ReactNode;
}) => React.ReactNode;

interface WithExternalLink {
  ExternalLink: ExternalLinkComponent;
}

export function ValidationTranslation({
  values,
  id,
  ExternalLink,
}: Pick<ValidationMessage, 'id' | 'values'> & WithExternalLink): JSX.Element {
  if (id in TranslationMessages) {
    const translation =
      TranslationMessages[id as keyof typeof TranslationMessages];

    return translation(
      // @ts-expect-error If this errors, you have missing typings in the TranslationMessages
      {
        ...values,
        ExternalLink,
      },
    );
  }

  return <Trans>Translation {id} not found</Trans>;
}
