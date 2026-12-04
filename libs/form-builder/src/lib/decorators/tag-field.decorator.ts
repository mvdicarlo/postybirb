import { DefaultTagValue, TagCase, TagValue } from '@postybirb/types';
import 'reflect-metadata';
import { createFieldDecorator } from '../utils/assign-metadata';

type TagExtraFields = {
  searchProviderId?: string;
  minTags?: number;
  maxTags?: number;
  maxTagLength?: number;
  minTagLength?: number;
  spaceReplacer?: string;
  /**
   * Shows a select above the tags to choose how tags made of several words
   * are written (see {@link TagCase}).
   */
  showTagCase?: boolean;
  /**
   * Case used until the user picks one, when `showTagCase` is on.
   */
  defaultTagCase?: TagCase;
};

export const TagField = createFieldDecorator<TagValue, TagExtraFields>('tag')({
  defaults: {
    formField: 'tag',
    label: 'tags',
    defaultValue: DefaultTagValue(),
    minTagLength: 1,
    spaceReplacer: '_',
  },
});
