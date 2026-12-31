const { env } = process;

const proxyLogin = {
  POSTYBIRB_PROXY_LOGIN_HEADER: 'Cf-Access-Jwt-Assertion',
  POSTYBIRB_PROXY_LOGIN_KEYS_URL: 'https://team.example.com/keys',
  POSTYBIRB_PROXY_LOGIN_ISSUER: 'https://team.example.com',
  POSTYBIRB_PROXY_LOGIN_AUDIENCE: 'postybirb',
};

const load = async (variables: NodeJS.ProcessEnv) => {
  process.env = { ...env, ...variables };
  jest.resetModules();
  const { PostyBirbEnvConfig } = await import('./postybirb-env-config');
  return PostyBirbEnvConfig;
};

describe('PostyBirbEnvConfig', () => {
  let error: jest.SpyInstance;

  beforeEach(() => {
    error = jest.spyOn(console, 'error').mockImplementation();
  });

  afterEach(() => {
    process.env = env;
    jest.restoreAllMocks();
  });

  it('accepts no login of a proxy by default', async () => {
    expect((await load({})).proxyLogin).toBeNull();
    expect(error).not.toHaveBeenCalled();
  });

  it('reads how to check the login of a proxy', async () => {
    expect((await load(proxyLogin)).proxyLogin).toEqual({
      header: 'cf-access-jwt-assertion',
      keysUrl: 'https://team.example.com/keys',
      issuer: 'https://team.example.com',
      audience: 'postybirb',
    });
    expect(error).not.toHaveBeenCalled();
  });

  it.each(Object.keys(proxyLogin))(
    'accepts no login of a proxy without %s',
    async (name) => {
      const config = await load({ ...proxyLogin, [name]: '' });
      expect(config.proxyLogin).toBeNull();
      expect(error).toHaveBeenCalledTimes(1);
    },
  );
});
