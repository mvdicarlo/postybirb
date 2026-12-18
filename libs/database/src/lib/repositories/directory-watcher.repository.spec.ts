import type { ISubmissionMetadata } from '@postybirb/types';
import {
  DirectoryWatcherImportAction,
  ScheduleType,
  SubmissionType,
} from '@postybirb/types';
import { DirectoryWatcherFileSchema } from '../schemas';
import { createTestRepositories } from './base/test-utils';
import { DirectoryWatcherRepository } from './directory-watcher.repository';
import { SubmissionRepository } from './submission.repository';

describe('DirectoryWatcherRepository', () => {
  const repos = createTestRepositories({
    watcher: DirectoryWatcherRepository,
    submission: SubmissionRepository,
  });

  it('inserts a watcher and reads it back', async () => {
    const e = await repos.watcher.insert({
      path: '/tmp/x',
      importAction: DirectoryWatcherImportAction.NEW_SUBMISSION,
    });
    const fetched = await repos.watcher.findById(e.id);
    expect(fetched?.path).toBe('/tmp/x');
  });

  it('templateId FK uses ON DELETE SET NULL', async () => {
    const tpl = await repos.submission.insert({
      type: SubmissionType.FILE,
      isScheduled: false,
      isTemplate: true,
      isMultiSubmission: false,
      isArchived: false,
      isInitialized: false,
      schedule: { scheduleType: ScheduleType.NONE },
      metadata: {} as ISubmissionMetadata,
      order: 0,
    });
    const w = await repos.watcher.insert({
      path: '/tmp/y',
      templateId: tpl.id,
      importAction: DirectoryWatcherImportAction.NEW_SUBMISSION,
    });

    await repos.submission.deleteById([tpl.id]);

    const reread = await repos.watcher.findById(w.id);
    expect(reread).not.toBeNull();
    expect(reread?.templateId).toBeNull();
  });

  it('uniquely records names per watcher, with optional duplicate hashes and cascading history', async () => {
    const first = await repos.watcher.insert({ path: '/one' });
    const second = await repos.watcher.insert({ path: '/two' });
    const file = {
      watcherId: first.id,
      fileName: 'image.png',
      fileLastModified: 123,
      fileHash: 'hash',
      submissionId: 'submission',
    };
    const record = (name: string, duplicates: boolean, watcherId = first.id) =>
      repos.watcher.db.transaction((tx) =>
        DirectoryWatcherRepository.recordImport(
          tx,
          { ...file, watcherId, fileName: name },
          duplicates,
        ),
      );
    expect(record('image.png', false)).toBe(true);
    expect(record('image.png', true)).toBe(false);
    expect(record('copy.png', false)).toBe(false);
    expect(record('copy.png', true)).toBe(true);
    expect(record('image.png', false, second.id)).toBe(true);
    await repos.watcher.deleteById([first.id]);
    expect(repos.watcher.hasImportedHash(first.id, file.fileHash)).toBe(false);
    expect(repos.watcher.hasImportedFile(second.id, file.fileName)).toBe(true);
  });

  it('pages through only the selected watcher and clamps a page after its last row is forgotten', async () => {
    const first = await repos.watcher.insert({ path: '/one' });
    const second = await repos.watcher.insert({ path: '/two' });
    const fileNames = Array.from(
      { length: 26 },
      (_, index) => `art/${String(index).padStart(2, '0')}.png`,
    );
    const file = { fileHash: 'hash', fileLastModified: 123 };
    repos.watcher.db
      .insert(DirectoryWatcherFileSchema)
      .values([
        ...[...fileNames].reverse().map((fileName) => ({
          ...file,
          watcherId: first.id,
          fileName,
        })),
        { ...file, watcherId: second.id, fileName: 'other.png' },
      ])
      .run();

    const firstPage = repos.watcher.listImportedFiles(first.id, 1);
    expect(firstPage).toMatchObject({ page: 1, totalPages: 2 });
    expect(firstPage.files.map(({ fileName }) => fileName)).toEqual(
      fileNames.slice(0, 25),
    );
    const lastPage = repos.watcher.listImportedFiles(first.id, 2);
    expect(lastPage).toEqual({
      files: [{ id: expect.any(String), fileName: fileNames[25] }],
      page: 2,
      totalPages: 2,
    });
    repos.watcher.forgetImportedFile(first.id, lastPage.files[0].id);
    expect(repos.watcher.listImportedFiles(first.id, 2)).toEqual({
      ...firstPage,
      totalPages: 1,
    });
  });
});
