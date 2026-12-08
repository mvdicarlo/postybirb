import {
  CheckPathDto,
  DirectoryWatcherDto,
  CreateDirectoryWatcherDto,
  UpdateDirectoryWatcherDto,
} from '@postybirb/types';
import { BaseApi } from './base.api';

export const FILE_COUNT_WARNING_THRESHOLD = 10;

export interface CheckPathResult {
  valid: boolean;
  count: number;
  files: string[];
  error?: string;
}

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
}

export default new DirectoryWatchersApi();
