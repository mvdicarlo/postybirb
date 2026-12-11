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

export function hasFileSystemErrorCode(
  error: unknown,
  ...codes: string[]
): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string' &&
    codes.includes(error.code)
  );
}

async function directoryIdentity(path: string): Promise<string | null> {
  try {
    const stats = await lstat(path, { bigint: true });
    return stats.isDirectory() ? `${stats.dev}:${stats.ino}` : null;
  } catch (error) {
    if (hasFileSystemErrorCode(error, 'ENOENT', 'ENAMETOOLONG')) return null;
    throw error;
  }
}

async function matchingChildRules(
  name: string,
  rules: readonly string[],
  entryNames: ReadonlySet<string>,
  getIdentity: (entry: string) => Promise<string | null>,
): Promise<string[]> {
  const matches: string[] = [];
  for (const rule of rules) {
    const [head, ...tail] = rule.split('/');
    if (head === name) {
      matches.push(tail.join('/'));
    } else if (!entryNames.has(head)) {
      // A spelling not returned by readdir may still resolve on this filesystem.
      const alias = await getIdentity(head);
      if (alias !== null && alias === (await getIdentity(name))) {
        matches.push(tail.join('/'));
      }
    }
  }
  return matches;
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
  signal?: AbortSignal,
): AsyncGenerator<WatcherFilePath> {
  const extensions = new Set(
    filters.allowList ?? DEFAULT_DIRECTORY_WATCHER_EXTENSIONS,
  );
  const excluded =
    filters.folderExcludeList ?? DEFAULT_DIRECTORY_WATCHER_EXCLUDED_FOLDERS;
  const allowed = filters.folderAllowList ?? [];
  const rootEntries = await listDirectory(root);
  if (!extensions.size) return;

  async function* walk(
    directory: string,
    entries: Awaited<ReturnType<typeof listDirectory>>,
    relativeFolder: string,
    allowAll: boolean,
    allowRules: readonly string[],
    excludeRules: readonly string[],
  ): AsyncGenerator<WatcherFilePath> {
    if (!relativeFolder || allowAll) {
      for (const file of regularFiles(directory, entries, relativeFolder)) {
        if (signal?.aborted) return;
        if (extensions.has(extname(file.name).slice(1).toLowerCase())) {
          yield file;
        }
      }
    }
    if (!filters.includeSubfolders) return;
    const entryNames = new Set(entries.map(({ name }) => name));
    const identities = new Map<string, Promise<string | null>>();
    const getIdentity = (name: string) => {
      const cached = identities.get(name);
      if (cached) return cached;
      const identity = directoryIdentity(join(directory, name));
      identities.set(name, identity);
      return identity;
    };
    for (const entry of entries) {
      if (signal?.aborted) return;
      if (!entry.isDirectory()) continue;
      const folder = relativeFolder
        ? `${relativeFolder}/${entry.name}`
        : entry.name;
      const path = join(directory, entry.name);
      let childEntries: Awaited<ReturnType<typeof listDirectory>>;
      let childAllowRules: string[];
      let childExcludeRules: string[];
      try {
        childAllowRules = allowAll
          ? []
          : await matchingChildRules(
              entry.name,
              allowRules,
              entryNames,
              getIdentity,
            );
        if (!allowAll && !childAllowRules.length) continue;
        childExcludeRules = await matchingChildRules(
          entry.name,
          excludeRules,
          entryNames,
          getIdentity,
        );
        if (childExcludeRules.includes('')) continue;
        if (signal?.aborted) return;
        childEntries = await listDirectory(path);
      } catch (error) {
        onFolderError(folder, error);
        continue;
      }
      yield* walk(
        path,
        childEntries,
        folder,
        allowAll || childAllowRules.includes(''),
        childAllowRules,
        childExcludeRules,
      );
    }
  }

  yield* walk(root, rootEntries, '', !allowed.length, allowed, excluded);
}

function sameFileVersion(expected: Stats, actual: Stats): boolean {
  return (
    actual.isFile() &&
    expected.dev === actual.dev &&
    expected.ino === actual.ino &&
    expected.size === actual.size &&
    expected.mtimeMs === actual.mtimeMs &&
    expected.ctimeMs === actual.ctimeMs
  );
}

export async function readFileSnapshot(path: string, signal: AbortSignal) {
  const before = await lstat(path);
  if (signal.aborted || !before.isFile()) return null;
  const file = await open(
    path,
    // eslint-disable-next-line no-bitwise -- open() expects a flag bitmask.
    constants.O_RDONLY |
      (constants.O_NOFOLLOW ?? 0) |
      (constants.O_NONBLOCK ?? 0),
  );
  try {
    if (!sameFileVersion(before, await file.stat())) return null;
    const buffer = await file.readFile();
    if (
      buffer.length !== before.size ||
      !sameFileVersion(before, await lstat(path))
    )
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
