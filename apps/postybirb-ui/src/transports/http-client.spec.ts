/** Loads the module with what a page finds when it starts. */
async function load(
  electron: unknown,
  stored: Record<string, string> = {},
): Promise<typeof import('./http-client')> {
  const storage = new Map(Object.entries(stored));
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      electron,
      location: { origin: 'https://birb.example.com' },
      addEventListener: jest.fn(),
    },
  });
  jest.resetModules();
  return import('./http-client');
}

const app = {
  app_port: '9487',
  getRemoteConfig: () => ({ enabled: true, password: 'app password' }),
};

describe('http client', () => {
  afterAll(() => {
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'localStorage');
  });

  it('talks to its own server in the app', async () => {
    const client = await load(app);

    expect(client.getBaseUrl()).toBe('https://localhost:9487');
    expect(client.getRemotePassword()).toBe('app password');
    expect(client.isRemote()).toBeFalsy();
  });

  it('talks to the remote host set in the app', async () => {
    const client = await load(app, {
      remote_mode: 'client',
      remote_host: '192.168.1.2:9487',
      remote_password: 'host password',
    });

    expect(client.getBaseUrl()).toBe('https://192.168.1.2:9487');
    expect(client.getRemotePassword()).toBe('host password');
    expect(client.isRemote()).toBeTruthy();
  });

  it('talks to the server of the page in a browser', async () => {
    const client = await load(undefined);

    expect(client.getBaseUrl()).toBe('https://birb.example.com');
    expect(client.getRemotePassword()).toBeUndefined();
    expect(client.isRemote()).toBeTruthy();
  });

  it('forgets the password at once', async () => {
    const client = await load(undefined, { remote_password: 'old' });
    client.updateRemoteConfig({ password: 'new' });
    expect(client.getRemotePassword()).toBe('new');

    client.resetRemoteConfig();
    expect(client.getRemotePassword()).toBeUndefined();
  });
});
