import {
  Account,
  AccountRepository,
  clearDatabase,
  getDatabase,
  Submission,
  SubmissionRepository,
  WebsiteOptionsRepository,
  WebsiteOptionsSchema,
} from '@postybirb/database';
import { IWebsiteFormFields, SubmissionType } from '@postybirb/types';
import { eq } from 'drizzle-orm';
import { SubmissionEventPublisher } from '../../../submission/submission-event.publisher';
import { WebsiteOptionsMigrationService } from '../../../website-options/website-options-migration.service';
import { getWebsiteOptionsMigrations } from '../../decorators/migrate-website-options.decorator';
import {
  WebsiteOptionsModelDefinition,
  WebsiteRegistryService,
} from '../../website-registry.service';
import { BlueskyFileSubmission } from './models/bluesky-file-submission';

describe('Bluesky file submission option migrations', () => {
  async function setup() {
    clearDatabase();
    const db = getDatabase();
    const accounts = new AccountRepository();
    const submissions = new SubmissionRepository();
    const options = new WebsiteOptionsRepository();
    await accounts.insert(
      new Account({ id: 'bluesky', name: 'bluesky', website: 'bluesky' }),
    );
    await submissions.insert(
      new Submission({
        id: SubmissionType.FILE,
        type: SubmissionType.FILE,
        isArchived: true,
        isTemplate: true,
      }),
    );
    const markChanged = jest.fn();
    const getOptionModelDefinitions = jest.fn<
      Promise<WebsiteOptionsModelDefinition[]>,
      []
    >();
    getOptionModelDefinitions.mockResolvedValue([
      {
        website: 'bluesky',
        type: SubmissionType.FILE,
        migrations: getWebsiteOptionsMigrations(BlueskyFileSubmission),
      },
    ]);
    const service = new WebsiteOptionsMigrationService(
      { getOptionModelDefinitions } as unknown as WebsiteRegistryService,
      { markChanged } as unknown as SubmissionEventPublisher,
    );
    const insert = (
      id: string,
      data: Record<string, unknown>,
      migrationVersion = 0,
    ) =>
      options.insert({
        id,
        accountId: 'bluesky',
        submissionId: SubmissionType.FILE,
        migrationVersion,
        isDefault: false,
        data: data as unknown as IWebsiteFormFields,
        updatedAt: '2020-01-01T00:00:00.000Z',
      });
    const read = (id: string) => {
      const row = db
        .select()
        .from(WebsiteOptionsSchema)
        .where(eq(WebsiteOptionsSchema.id, id))
        .get();
      if (!row) {
        throw new Error(`Missing test option '${id}'`);
      }
      return {
        ...row,
        data: row.data as unknown as Record<string, unknown>,
      };
    };
    return { db, service, markChanged, insert, read };
  }

  it('declares the full three-version history', () => {
    const migrations = getWebsiteOptionsMigrations(BlueskyFileSubmission);

    expect(migrations.map(({ version, name }) => ({ version, name }))).toEqual([
      {
        version: 1,
        name: 'Convert reply permissions to array to allow more fine grained control',
      },
      { version: 2, name: 'Convert label rating to multiple selections' },
      { version: 3, name: 'Reset rating to use default part value' },
    ]);
  });

  it('migrates a legacy record through the whole chain', async () => {
    const fixture = await setup();
    await fixture.insert('legacy', {
      rating: 'MATURE',
      labelRating: 'porn',
      whoCanReply: 'mention,following',
      title: 'Keep me',
    });

    // Each of the three bundles updates the record once.
    expect(await fixture.service.runPendingMigrations()).toEqual({
      updated: 3,
      advanced: 0,
      failed: 0,
      futureVersions: 0,
    });

    expect(fixture.read('legacy')).toMatchObject({
      migrationVersion: 3,
      data: {
        whoCanReplyGlobal: 'configurable',
        whoCanReplyConfigurable: ['mention', 'following'],
        labelRating: ['porn'],
        title: 'Keep me',
      },
    });
    // The legacy text rating must be removed entirely.
    expect(fixture.read('legacy').data).not.toHaveProperty('rating');
    expect(fixture.markChanged).toHaveBeenCalledWith([SubmissionType.FILE]);
  });

  it('version 3 removes a text rating while preserving every other field', async () => {
    const fixture = await setup();
    // Start at version 2 so only bundle 3 runs against these rows.
    await fixture.insert(
      'rated',
      {
        rating: 'ADULT',
        labelRating: ['nudity'],
        whoCanReplyGlobal: 'nobody',
        allowQuotePosts: true,
      },
      2,
    );

    expect(await fixture.service.runPendingMigrations()).toMatchObject({
      updated: 1,
      advanced: 0,
      failed: 0,
    });

    expect(fixture.read('rated')).toMatchObject({
      migrationVersion: 3,
      data: {
        labelRating: ['nudity'],
        whoCanReplyGlobal: 'nobody',
        allowQuotePosts: true,
      },
    });
    expect(fixture.read('rated').data).not.toHaveProperty('rating');
  });

  it.each([
    ['missing rating', {}],
    ['null rating', { rating: null }],
    ['numeric rating', { rating: 3 }],
  ])('version 3 only advances the version for a %s', async (_label, data) => {
    const fixture = await setup();
    await fixture.insert('untouched', data, 2);

    expect(await fixture.service.runPendingMigrations()).toEqual({
      updated: 0,
      advanced: 1,
      failed: 0,
      futureVersions: 0,
    });

    expect(fixture.read('untouched')).toMatchObject({
      migrationVersion: 3,
      updatedAt: '2020-01-01T00:00:00.000Z',
    });
    expect(fixture.read('untouched').data).toEqual(data);
  });
  it('version 1 converts every legacy whoCanReply shape', async () => {
    const fixture = await setup();
    await fixture.insert('empty', { whoCanReply: '' });
    await fixture.insert('nobody', { whoCanReply: 'nobody' });
    await fixture.insert('many', { whoCanReply: 'mention,followers' });
    await fixture.insert('already-array', {
      whoCanReplyGlobal: 'configurable',
      whoCanReplyConfigurable: ['mention'],
    });

    expect(await fixture.service.runPendingMigrations()).toMatchObject({
      failed: 0,
    });

    expect(fixture.read('empty').data).toEqual({ whoCanReplyGlobal: '' });
    expect(fixture.read('nobody').data).toEqual({
      whoCanReplyGlobal: 'nobody',
    });
    expect(fixture.read('many').data).toEqual({
      whoCanReplyGlobal: 'configurable',
      whoCanReplyConfigurable: ['mention', 'followers'],
    });
    // Arrays do not match the where clause; only the version advances.
    expect(fixture.read('already-array')).toMatchObject({
      migrationVersion: 3,
      data: {
        whoCanReplyGlobal: 'configurable',
        whoCanReplyConfigurable: ['mention'],
      },
    });
  });

  it('version 2 wraps a text labelRating without touching arrays', async () => {
    const fixture = await setup();
    await fixture.insert('text', { labelRating: 'sexual' });
    await fixture.insert('array', { labelRating: ['porn', 'graphic-media'] });

    expect(await fixture.service.runPendingMigrations()).toMatchObject({
      failed: 0,
    });

    expect(fixture.read('text').data).toEqual({ labelRating: ['sexual'] });
    expect(fixture.read('array').data).toEqual({
      labelRating: ['porn', 'graphic-media'],
    });
    for (const id of ['text', 'array']) {
      expect(fixture.read(id).migrationVersion).toBe(3);
    }
  });

  it('is idempotent and skips newer versions', async () => {
    const fixture = await setup();
    await fixture.insert('legacy', {
      rating: 'MATURE',
      labelRating: 'porn',
      whoCanReply: 'mention',
    });
    await fixture.insert(
      'future',
      { rating: 'MATURE', title: 'From the future' },
      5,
    );

    expect(await fixture.service.runPendingMigrations()).toMatchObject({
      updated: 3,
      failed: 0,
      futureVersions: 1,
    });

    expect(fixture.read('legacy')).toMatchObject({
      migrationVersion: 3,
      data: { whoCanReplyGlobal: 'configurable' },
    });
    expect(fixture.read('legacy').data).not.toHaveProperty('rating');
    // Records newer than the installed model are left untouched.
    expect(fixture.read('future')).toMatchObject({
      migrationVersion: 5,
      data: { rating: 'MATURE', title: 'From the future' },
    });

    // A second run must not change anything.
    expect(await fixture.service.runPendingMigrations()).toEqual({
      updated: 0,
      advanced: 0,
      failed: 0,
      futureVersions: 1,
    });
    expect(fixture.read('legacy').data).toMatchObject({
      whoCanReplyConfigurable: ['mention'],
    });
  });
});
