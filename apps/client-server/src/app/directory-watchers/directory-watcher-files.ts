import {
  DEFAULT_DIRECTORY_WATCHER_EXCLUDED_FOLDERS,
  DEFAULT_DIRECTORY_WATCHER_EXTENSIONS,
  DirectoryWatcherFilters,
} from '@postybirb/types';
import { createHash } from 'crypto';
import { constants, type Stats } from 'fs';
import { lstat, open, readdir, stat } from 'fs/promises';
import { extname, join } from 'path';

interface DirectorySnapshot {
  path: string;
  identity: string;
  parent?: DirectorySnapshot;
}

export interface WatcherFilePath {
  name: string;
  relativePath: string;
  path: string;
  directory: DirectorySnapshot;
}

function hasFileSystemErrorCode(error: unknown, ...codes: string[]): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string' &&
    codes.includes(error.code)
  );
}

async function directoryIdentity(
  path: string,
  followLink = false,
): Promise<string | null> {
  try {
    const stats = await (followLink ? stat : lstat)(path, { bigint: true });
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

function* regularFiles(
  directory: DirectorySnapshot,
  entries: Awaited<ReturnType<typeof listDirectory>>,
  relativeFolder: string,
): Generator<WatcherFilePath> {
  for (const entry of entries) {
    if (entry.isFile()) {
      yield {
        name: entry.name,
        relativePath: relativeFolder
          ? `${relativeFolder}/${entry.name}`
          : entry.name,
        path: join(directory.path, entry.name),
        directory,
      };
    }
  }
}

export function listDirectory(directory: string) {
  return readdir(directory, { withFileTypes: true });
}

async function assertCurrentDirectory(directory: DirectorySnapshot) {
  for (
    let current: DirectorySnapshot | undefined = directory;
    current;
    current = current.parent
  ) {
    // Only the configured root may be a directory link.
    const identity = await directoryIdentity(current.path, !current.parent);
    if (identity !== current.identity) {
      throw new Error(`Directory '${current.path}' changed during the scan`);
    }
  }
}

async function readDirectorySnapshot(path: string, parent?: DirectorySnapshot) {
  const identity = await directoryIdentity(path, !parent);
  if (identity === null) {
    throw new Error(`Directory '${path}' is no longer available for the scan`);
  }

  const directory = { path, identity, parent };
  if (parent) await assertCurrentDirectory(parent);
  const entries = await listDirectory(path);
  await assertCurrentDirectory(directory);
  return { directory, entries };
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
  const initial = await readDirectorySnapshot(root);
  if (!extensions.size) return;

  async function* walk(
    directory: DirectorySnapshot,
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
      const identity = directoryIdentity(join(directory.path, name));
      identities.set(name, identity);
      return identity;
    };
    for (const entry of entries) {
      if (signal?.aborted) return;
      if (!entry.isDirectory()) continue;
      const folder = relativeFolder
        ? `${relativeFolder}/${entry.name}`
        : entry.name;
      const path = join(directory.path, entry.name);
      let child: Awaited<ReturnType<typeof readDirectorySnapshot>>;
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
        child = await readDirectorySnapshot(path, directory);
      } catch (error) {
        onFolderError(folder, error);
        continue;
      }
      yield* walk(
        child.directory,
        child.entries,
        folder,
        allowAll || childAllowRules.includes(''),
        childAllowRules,
        childExcludeRules,
      );
    }
  }

  yield* walk(
    initial.directory,
    initial.entries,
    '',
    !allowed.length,
    allowed,
    excluded,
  );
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

export async function readFileSnapshot(
  { path, directory }: WatcherFilePath,
  signal: AbortSignal,
) {
  const before = await lstat(path);
  if (signal.aborted || !before.isFile()) return null;
  await assertCurrentDirectory(directory);
  if (signal.aborted) return null;
  const file = await open(
    path,
    // eslint-disable-next-line no-bitwise -- open() expects a flag bitmask.
    constants.O_RDONLY |
      (constants.O_NOFOLLOW ?? 0) |
      (constants.O_NONBLOCK ?? 0),
  );
  try {
    if (!sameFileVersion(before, await file.stat())) return null;
    await assertCurrentDirectory(directory);
    if (signal.aborted) return null;
    const buffer = await file.readFile();
    if (
      buffer.length !== before.size ||
      !sameFileVersion(before, await lstat(path))
    )
      return null;
    await assertCurrentDirectory(directory);
    return {
      buffer,
      fileLastModified: before.mtimeMs,
      fileHash: createHash('sha256').update(buffer).digest('hex'),
    };
  } finally {
    await file.close();
  }
}
