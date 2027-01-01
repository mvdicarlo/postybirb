/* eslint-disable lingui/no-unlocalized-strings */
import {
  AccountId,
  RemoteInfo,
  UpdateCookiesRemoteDto,
} from '@postybirb/types';
import { getRemoteConfig, HttpClient } from '../transports/http-client';

class RemoteApi {
  private readonly client: HttpClient = new HttpClient('remote');

  /** Fails with a 401 when the password is missing or wrong. */
  getInfo() {
    return this.client.get<RemoteInfo>('info');
  }

  async setCookiesAndLocalStorage(accountId: AccountId, currentUrl: string) {
    const remoteConfig = getRemoteConfig();
    if (
      window.electron &&
      remoteConfig.mode === 'client' &&
      remoteConfig.host &&
      remoteConfig.password
    ) {
      return this.client.post(`set-cookies`, {
        accountId,
        cookies: await window.electron.getCookiesForAccount(accountId),
        localStorage: {
          url: currentUrl,
          data: await window.electron.getLocalStorageForAccount(
            accountId,
            currentUrl,
          ),
        },
      } satisfies UpdateCookiesRemoteDto);
    }

    return Promise.resolve();
  }
}

export default new RemoteApi();
