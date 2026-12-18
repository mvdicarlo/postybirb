import { IWebsiteOptions, SubmissionRating } from '@postybirb/types';
import { BlueskyFileSubmission } from '../../websites/implementations/bluesky/models/bluesky-file-submission';
import { BaseWebsiteOptions } from '../../websites/models/base-website-options';
import { DefaultWebsiteOptions } from '../../websites/models/default-website-options';
import { RatingParser } from './rating-parser';

describe('RatingParser', () => {
  let parser: RatingParser;

  beforeEach(() => {
    parser = new RatingParser();
  });

  it('should parse rating', () => {
    const options: IWebsiteOptions = {
      data: {
        rating: SubmissionRating.ADULT,
      },
    } as IWebsiteOptions;
    const defaultOptions: IWebsiteOptions = {
      data: {
        rating: SubmissionRating.GENERAL,
      },
    } as IWebsiteOptions;
    expect(
      parser.parse(
        new DefaultWebsiteOptions(defaultOptions.data),
        new BaseWebsiteOptions(options.data),
      ),
    ).toEqual(SubmissionRating.ADULT);
  });

  it('should parse default rating', () => {
    const options: IWebsiteOptions = {
      data: {},
    } as IWebsiteOptions;
    const defaultOptions: IWebsiteOptions = {
      data: {
        rating: SubmissionRating.GENERAL,
      },
    } as IWebsiteOptions;
    expect(
      parser.parse(
        new DefaultWebsiteOptions(defaultOptions.data),
        new BaseWebsiteOptions(options.data),
      ),
    ).toEqual(SubmissionRating.GENERAL);
  });

  it('should ignore stored rating when the rating field is hidden', () => {
    // Bluesky hides the rating field and derives the rating from content
    // labels, so a stale value in saved options must not take precedence
    // over the default rating used by validation.
    const options = Object.assign(new BlueskyFileSubmission(), {
      rating: SubmissionRating.ADULT,
    });
    const defaultOptions = new DefaultWebsiteOptions({
      rating: SubmissionRating.GENERAL,
    });
    expect(parser.parse(defaultOptions, options)).toEqual(
      SubmissionRating.GENERAL,
    );
  });

  it('should throw on parsing no rating', () => {
    const defaultOptions = Object.assign(new DefaultWebsiteOptions(), {
      rating: null,
    });
    const options = Object.assign(new BaseWebsiteOptions(), {
      rating: null,
    });
    expect(() => parser.parse(defaultOptions, options)).toThrow(
      'No rating found',
    );
  });
});
