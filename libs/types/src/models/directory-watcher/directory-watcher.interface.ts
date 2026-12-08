import { DirectoryWatcherImportAction } from '../../enums/directory-watcher-import-action.enum';
import { IEntity } from '../database/entity.interface';
import { ISubmission, SubmissionId } from '../submission/submission.interface';

export const DEFAULT_DIRECTORY_WATCHER_EXTENSIONS = [
  'png',
  'jpeg',
  'jpg',
  'gif',
] as const;

export const DEFAULT_DIRECTORY_WATCHER_EXCLUDED_FOLDERS = [
  'processing',
  'completed',
  'failed',
] as const;

export interface DirectoryWatcherFilters {
  allowList: string[];
  includeSubfolders: boolean;
  folderAllowList: string[];
  folderExcludeList: string[];
}

/**
 * Defines an entity that reads in files to the app from a folder.
 * @interface IDirectoryWatcher
 * @extends {IEntity}
 */
export interface IDirectoryWatcher extends IEntity, DirectoryWatcherFilters {
  importDuplicateFiles: boolean;

  /**
   * The path that is read for file ingestion.
   * @type {string|undefined}
   */
  path?: string;

  /**
   * The action that is applied when ingesting files.
   * @type {DirectoryWatcherImportAction}
   */
  importAction: DirectoryWatcherImportAction;

  /**
   * The template that is applied when `importAction` is `NEW_SUBMISSION_WITH_TEMPLATE`.
   * @type {object|undefined}
   */
  template?: ISubmission;

  /**
   * Template FK.
   * @type {SubmissionId}
   */
  templateId?: SubmissionId | null;
}
