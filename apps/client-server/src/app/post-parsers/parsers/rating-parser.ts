import { SubmissionRating } from '@postybirb/types';
import { BaseWebsiteOptions } from '../../websites/models/base-website-options';
import { DefaultWebsiteOptions } from '../../websites/models/default-website-options';

export class RatingParser {
  public parse(
    defaultOptions: DefaultWebsiteOptions,
    websiteOptions: BaseWebsiteOptions,
  ): SubmissionRating {
    // If the rating field is hidden (e.g. Bluesky derives the rating from
    // content labels), a stored value is stale — the user can no longer
    // change it. Skip it and fall back to the default rating instead of
    // leaving users stuck with a value from an old account template.
    const { hidden } = websiteOptions.getFormFieldFor('rating');

    if (!hidden && websiteOptions.rating) {
      return websiteOptions.rating;
    }

    if (defaultOptions.rating) {
      return defaultOptions.rating;
    }

    throw new Error('No rating found');
  }
}
