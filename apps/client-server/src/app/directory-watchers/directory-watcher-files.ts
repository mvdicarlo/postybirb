import {
  DEFAULT_DIRECTORY_WATCHER_EXCLUDED_FOLDERS,
  DEFAULT_DIRECTORY_WATCHER_EXTENSIONS,
  DirectoryWatcherFilters,
} from '@postybirb/types';
import { createHash } from 'crypto';
import { constants, type Stats } from 'fs';
import { lstat, open, readdir } from 'fs/promises';
import { extname, join } from 'path';

interface WatcherFilePath {
  name: string;
  relativePath: string;
  path: string;
}

function containsPath(folder: string, path: string): boolean {
  return path === folder || path.startsWith(`${folder}/`);
}

export function* regularFiles(
  directory: string,
  entries: Awaited<ReturnType<typeof listDirectory>>,
  relativeFolder = '',
): Generator<WatcherFilePath> {
  for (const entry of entries) {
    if (entry.isFile()) {
      yield {
        name: entry.name,
        relativePath: relativeFolder
          ? `${relativeFolder}/${entry.name}`
          : entry.name,
        path: join(directory, entry.name),
      };
    }
  }
}

export function listDirectory(directory: string) {
  return readdir(directory, { withFileTypes: true });
}

export async function* listImportableFiles(
  root: string,
  filters: Partial<DirectoryWatcherFilters>,
  onFolderError: (folder: string, error: unknown) => void,
): AsyncGenerator<WatcherFilePath> {
  const extensions = new Set(
    filters.allowList ?? DEFAULT_DIRECTORY_WATCHER_EXTENSIONS,
  );
  const allowed = filters.folderAllowList ?? [];
  const excluded =
    filters.folderExcludeList ?? DEFAULT_DIRECTORY_WATCHER_EXCLUDED_FOLDERS;
  const rootEntries = await listDirectory(root);
  if (!extensions.size) return;

  async function* walk(
    directory: string,
    entries: Awaited<ReturnType<typeof listDirectory>>,
    relativeFolder: string,
  ): AsyncGenerator<WatcherFilePath> {
    const inScope =
      !relativeFolder ||
      !allowed.length ||
      allowed.some((folder) => containsPath(folder, relativeFolder));
    if (inScope) {
      for (const file of regularFiles(directory, entries, relativeFolder)) {
        if (extensions.has(extname(file.name).slice(1).toLowerCase())) {
          yield file;
        }
      }
    }
    if (!filters.includeSubfolders) return;
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const folder = relativeFolder
        ? `${relativeFolder}/${entry.name}`
        : entry.name;
      if (excluded.some((candidate) => containsPath(candidate, folder)))
        continue;
      if (
        allowed.length &&
        !allowed.some(
          (candidate) =>
            containsPath(candidate, folder) || containsPath(folder, candidate),
        )
      )
        continue;

      const path = join(directory, entry.name);
      let childEntries: Awaited<ReturnType<typeof listDirectory>>;
      try {
        childEntries = await listDirectory(path);
      } catch (error) {
        onFolderError(folder, error);
        continue;
      }
      yield* walk(path, childEntries, folder);
    }
  }

  yield* walk(root, rootEntries, '');
}

export async function readFileSnapshot(path: string) {
  const before = await lstat(path);
  if (!before.isFile()) return null;
  const matches = (stats: Stats) =>
    stats.isFile() &&
    before.dev === stats.dev &&
    before.ino === stats.ino &&
    before.size === stats.size &&
    before.mtimeMs === stats.mtimeMs &&
    before.ctimeMs === stats.ctimeMs;
  const file = await open(
    path,
    // eslint-disable-next-line no-bitwise -- open() expects a flag bitmask.
    constants.O_RDONLY |
      (constants.O_NOFOLLOW ?? 0) |
      (constants.O_NONBLOCK ?? 0),
  );
  try {
    if (!matches(await file.stat())) return null;
    const buffer = await file.readFile();
    if (buffer.length !== before.size || !matches(await lstat(path)))
      return null;
    return {
      buffer,
      fileLastModified: before.mtimeMs,
      fileHash: createHash('sha256').update(buffer).digest('hex'),
    };
  } finally {
    await file.close();
  }
}
