import {
  CheckPathDto,
  CheckPathResult,
  DirectoryWatcherDto,
  CreateDirectoryWatcherDto,
  UpdateDirectoryWatcherDto,
} from '@postybirb/types';
import { BaseApi } from './base.api';

export const FILE_COUNT_WARNING_THRESHOLD = 10;

class DirectoryWatchersApi extends BaseApi<
  DirectoryWatcherDto,
  CreateDirectoryWatcherDto,
  UpdateDirectoryWatcherDto
> {
  constructor() {
    super('directory-watchers');
  }

  public checkPath(settings: CheckPathDto) {
    return this.client.post<CheckPathResult>('check-path', settings);
  }

  public skipLegacyBackfill(id: string) {
    return this.client.post<DirectoryWatcherDto>(
      `${id}/skip-legacy-backfill`,
      {},
    );
  }
}

export default new DirectoryWatchersApi();
