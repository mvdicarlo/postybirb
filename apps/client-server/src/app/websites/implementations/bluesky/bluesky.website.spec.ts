import { AtpAgent } from '@atproto/api';
import { Account, Submission, SubmissionFile } from '@postybirb/database';
import { PlatformService } from '@postybirb/platform';
import {
  DefaultSubmissionFileMetadata,
  PostData,
  SubmissionRating,
  SubmissionType,
} from '@postybirb/types';
import { setTimeout as delay } from 'timers/promises';
import {
    validateSelectFieldMinSelected,
    validateSelectFieldValidOptions,
} from '../../../validation/validators/select-field-validators';
import {
    FieldValidator,
    ValidatorParams,
} from '../../../validation/validators/validator.type';
import Bluesky from './bluesky.website';
import { BlueskyFileSubmission } from './models/bluesky-file-submission';

jest.mock('timers/promises', () => ({ setTimeout: jest.fn() }));

describe('Bluesky content labels', () => {
  let website: Bluesky;

  beforeEach(() => {
    website = new Bluesky(
      new Account({ id: 'bluesky-account', website: 'bluesky' }),
      {} as PlatformService,
    );
  });

  function postData(
    labelRating: BlueskyFileSubmission['labelRating'] | undefined,
    type = SubmissionType.MESSAGE,
  ): PostData<BlueskyFileSubmission> {
    return {
      submission: Object.assign(new Submission({ type }), { files: [] }),
      options: Object.assign(new BlueskyFileSubmission(), {
        rating: SubmissionRating.ADULT,
        labelRating,
        description: JSON.stringify({ text: 'Test post', links: [] }),
        tags: [],
      }),
    };
  }

  async function validate(data: PostData<BlueskyFileSubmission>) {
    const validator = new FieldValidator([], []);
    const params: Pick<
      ValidatorParams,
      'data' | 'validator' | 'mergedWebsiteOptions' | 'websiteInstance'
    > = {
      data,
      validator,
      mergedWebsiteOptions: new BlueskyFileSubmission(),
      websiteInstance: website,
    };
    await validateSelectFieldMinSelected(params as ValidatorParams);
    await validateSelectFieldValidOptions(params as ValidatorParams);
    const result =
      data.submission.type === SubmissionType.FILE
        ? await website.onValidateFileSubmission(data)
        : await website.onValidateMessageSubmission(data);
    return {
      errors: [...validator.result.errors, ...result.errors],
      warnings: [...validator.result.warnings, ...result.warnings],
    };
  }

  it.each([SubmissionType.FILE, SubmissionType.MESSAGE])(
    'requires an explicit selection for %s submissions regardless of the default rating',
    async (type) => {
      for (const labels of [undefined, []]) {
        const result = await validate(postData(labels, type));
        expect(result.errors).toContainEqual({
          id: 'validation.select-field.min-selected',
          values: { minSelected: 1, currentSelected: 0 },
          field: 'labelRating',
        });
      }
    },
  );

  it.each<{ labels: BlueskyFileSubmission['labelRating'] }>([
    { labels: ['sexual', 'nudity', 'porn', 'graphic-media'] },
  ])(
    'accepts explicit labels $labels without rating warnings',
    async ({ labels }) => {
      expect(await validate(postData(labels))).toEqual({
        errors: [],
        warnings: [],
      });
    },
  );

  it('warns when only None is selected for a non-general rating', async () => {
    // The default fixture uses SubmissionRating.ADULT, so selecting only
    // None risks posting unlabeled adult content and must warn.
    const result = await validate(postData(['']));
    expect(result.errors).toEqual([]);
    expect(result.warnings).toContainEqual({
      id: 'validation.bluesky.label-rating.rating-matches-default',
      values: {},
      field: 'labelRating',
    });
  });

  it('rejects None combined with content labels', async () => {
    const result = await validate(postData(['', 'sexual']));
    expect(result.errors).toContainEqual({
      id: 'validation.bluesky.label-rating.none-exclusive',
      values: {},
      field: 'labelRating',
    });
  });

  it.each([
    {
      name: 'ignores a video excluded from this account',
      files: [
        { mimeType: 'image/png', ignoredWebsites: [] },
        { mimeType: 'video/mp4', ignoredWebsites: ['bluesky-account'] },
      ],
      errors: [],
      warnings: [],
    },
    {
      name: 'still rejects a video ignored only for another account',
      files: [
        { mimeType: 'image/png', ignoredWebsites: [] },
        { mimeType: 'video/mp4', ignoredWebsites: ['another-account'] },
      ],
      errors: [
        {
          id: 'validation.file.bluesky.unsupported-combination-of-files',
          values: {},
        },
      ],
      warnings: [],
    },
    {
      name: 'does not warn about an ignored GIF',
      files: [{ mimeType: 'image/gif', ignoredWebsites: ['bluesky-account'] }],
      errors: [],
      warnings: [],
    },
    {
      name: 'warns about an included GIF',
      files: [{ mimeType: 'image/gif', ignoredWebsites: [] }],
      errors: [],
      warnings: [{ id: 'validation.file.bluesky.gif-conversion', values: {} }],
    },
  ])('$name', async ({ files, errors, warnings }) => {
    const data = postData(['sexual'], SubmissionType.FILE);
    data.submission.files = files.map(
      ({ mimeType, ignoredWebsites }) =>
        new SubmissionFile({
          mimeType,
          metadata: { ...DefaultSubmissionFileMetadata(), ignoredWebsites },
        }),
    );

    expect(await validate(data)).toEqual({ errors, warnings });
  });

  it.each([
    {
      selected: ['sexual', 'nudity', 'porn', 'graphic-media'],
      sent: ['sexual', 'nudity', 'porn', 'graphic-media'],
    },
    { selected: [''], sent: undefined },
  ] as const)(
    'posts the selected self-labels ($selected)',
    async ({ selected, sent }) => {
      const agent = new AtpAgent({ service: 'https://example.invalid' });
      jest.spyOn(agent, 'hasSession', 'get').mockReturnValue(true);
      const post = jest.spyOn(agent, 'post').mockResolvedValue({
        uri: 'at://did:plc:test/app.bsky.feed.post/test',
        cid: 'test',
      });
      website['agent'] = agent;

      await website['createPost'](
        postData([...selected]),
        website['getLoggedInAgent'](),
        undefined,
        null,
      );

      expect(post).toHaveBeenCalledWith(
        expect.objectContaining({
          labels: sent
            ? {
                $type: 'com.atproto.label.defs#selfLabels',
                values: sent.map((val) => ({ val })),
              }
            : undefined,
        }),
      );
    },
  );
});

describe('Bluesky video processing', () => {
  let website: Bluesky;
  let fetchMock: jest.SpyInstance;
  let poll: () => Promise<unknown>;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.mocked(delay).mockImplementation(
      (milliseconds, value, options) =>
        new Promise((resolve, reject) => {
          const signal = options?.signal;
          if (!signal) {
            throw new Error(
              'Expected polling delay to receive an abort signal',
            );
          }
          const onAbort = () => {
            clearTimeout(timer);
            reject(signal.reason);
          };
          const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve(value);
          }, milliseconds);
          signal.addEventListener('abort', onAbort, { once: true });
        }),
    );
    website = new Bluesky(
      new Account({ id: 'bluesky-account', website: 'bluesky' }),
      {} as PlatformService,
    );
    jest.spyOn(website['logger'], 'debug').mockImplementation(() => undefined);
    jest.spyOn(website['logger'], 'error').mockImplementation(() => undefined);
    fetchMock = jest.spyOn(globalThis, 'fetch');
    poll = () =>
      (
        website as unknown as {
          waitForVideoProcessing(jobId: string): Promise<unknown>;
        }
      ).waitForVideoProcessing('video-job');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  function respond(jobStatus: Record<string, unknown>) {
    fetchMock.mockResolvedValue({
      status: 200,
      json: async () => ({ jobStatus }),
    });
  }

  it('returns the processed blob and clears the timeout', async () => {
    const blob = { ref: 'video-blob' };
    respond({ state: 'JOB_STATE_COMPLETED', blob });
    const result = poll();
    await jest.advanceTimersByTimeAsync(4000);
    await expect(result).resolves.toEqual(blob);
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each([
    [
      { state: 'JOB_STATE_FAILED', message: 'Processing rejected' },
      'Video processing failed: Processing rejected',
    ],
    [{ state: 'JOB_STATE_COMPLETED' }, 'No blob ref after video processing'],
  ])(
    'preserves terminal errors and clears the timeout (%j)',
    async (jobStatus, message) => {
      respond(jobStatus as Record<string, unknown>);
      const result = expect(poll()).rejects.toThrow(message as string);
      await jest.advanceTimersByTimeAsync(4000);
      await result;
      expect(jest.getTimerCount()).toBe(0);
    },
  );

  it('stops a perpetually processing job after fifteen minutes', async () => {
    respond({ state: 'JOB_STATE_PROCESSING' });
    const result = expect(poll()).rejects.toThrow(
      'Bluesky video processing timed out after 15 minutes',
    );
    await jest.advanceTimersByTimeAsync(15 * 60 * 1000);
    await result;
    const calls = fetchMock.mock.calls.length;
    expect(calls).toBeGreaterThan(1);
    expect(jest.getTimerCount()).toBe(0);
    await jest.advanceTimersByTimeAsync(60 * 1000);
    expect(fetchMock).toHaveBeenCalledTimes(calls);
  });

  it.each(['headers', 'body'])(
    'aborts a status request stalled on %s',
    async (stage) => {
      let signal: AbortSignal | undefined;
      fetchMock.mockImplementation((_url, options?: RequestInit) => {
        const requestSignal = options?.signal;
        if (!requestSignal) {
          throw new Error('Expected status request to receive an abort signal');
        }
        signal = requestSignal;
        const stalled = new Promise((_resolve, reject) => {
          requestSignal.addEventListener(
            'abort',
            () => reject(requestSignal.reason),
            { once: true },
          );
        });
        return stage === 'headers'
          ? stalled
          : Promise.resolve({ status: 200, json: () => stalled });
      });
      const result = expect(poll()).rejects.toThrow(
        'Bluesky video processing timed out after 15 minutes',
      );
      await jest.advanceTimersByTimeAsync(15 * 60 * 1000);
      await result;
      expect(signal?.aborted).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(jest.getTimerCount()).toBe(0);
    },
  );
});
