import { EntityId, IDirectoryWatcher, SubmissionId } from '../../models';
import { IEntityDto } from '../database/entity.dto';

export type DirectoryWatcherDto = Omit<
  IEntityDto<IDirectoryWatcher>,
  'template'
> & {
  template?: SubmissionId | null;
  hasPendingLegacyBackfill: boolean;
};

export interface DirectoryWatcherHistoryPage {
  files: { id: EntityId; fileName: string }[];
  page: number;
  totalPages: number;
}
