import {
  CheckPathDto,
  CheckPathResult,
  DirectoryWatcherDto,
  DirectoryWatcherHistoryPage,
  CreateDirectoryWatcherDto,
  EntityId,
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

  public listImportedFiles(id: EntityId, page: number) {
    return this.client.get<DirectoryWatcherHistoryPage>(`${id}/files`, {
      page,
    });
  }

  public forgetImportedFile(id: EntityId, fileId: EntityId) {
    return this.client.delete<{ success: boolean }>(`${id}/files/${fileId}`);
  }

  public forgetAllImportedFiles(id: EntityId) {
    return this.client.delete<{ success: boolean }>(`${id}/files`);
  }

  public skipLegacyBackfill(id: string) {
    return this.client.post<DirectoryWatcherDto>(
      `${id}/skip-legacy-backfill`,
      {},
    );
  }
}

export default new DirectoryWatchersApi();
