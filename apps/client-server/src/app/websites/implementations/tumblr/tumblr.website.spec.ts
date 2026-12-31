import { Account } from '@postybirb/database';
import { PlatformService } from '@postybirb/platform';
import { ISubmissionFile } from '@postybirb/types';
import Tumblr from './tumblr.website';

describe('Tumblr', () => {
  const website = new Tumblr(
    new Account({ id: 'tumblr-account', website: 'tumblr' }),
    {} as PlatformService,
  );

  it.each([
    [10807, 4639, { width: 10000 }],
    [4639, 10807, { height: 10000 }],
    [10807, 10807, { width: 10000, height: 10000 }],
    [10000, 4300, undefined],
  ])('limits %i x %i to 10000 px a side', (width, height, expected) => {
    const file = { width, height, size: 1000 } as ISubmissionFile;

    expect(website.calculateImageResize(file)).toEqual(expected);
  });
});
