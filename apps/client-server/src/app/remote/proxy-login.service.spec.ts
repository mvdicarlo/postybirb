import { RemoteConfigManager } from '@postybirb/utils/common';
import { Request, Response } from 'express';
import { createServer, IncomingHttpHeaders, Server } from 'http';
import {
  exportJWK,
  generateKeyPair,
  JWTPayload,
  KeyLike,
  SignJWT,
  UnsecuredJWT,
} from 'jose';
import { AddressInfo } from 'net';
import { Server as SocketServer } from 'socket.io';
import { createNoopPlatformContext } from '../platform/testing/noop-platform-context';
import { WSGateway } from '../web-socket/web-socket-gateway';
import { ProxyLoginService } from './proxy-login.service';
import { RemotePasswordMiddleware } from './remote.middleware';
import { RemoteService } from './remote.service';

const now = Math.floor(Date.now() / 1000);
const login: JWTPayload = {
  iss: 'https://team.example.com',
  aud: ['postybirb'],
  exp: now + 3600,
  email: 'artist@example.com',
};

describe('ProxyLoginService', () => {
  const { env } = process;
  let proxy: Server;
  let proxyIsDown = false;
  let proxyKey: KeyLike;
  let otherKey: KeyLike;
  let service: ProxyLoginService;

  const sign = (changes: JWTPayload = {}, key = proxyKey) =>
    new SignJWT({ ...login, ...changes })
      .setProtectedHeader({ alg: 'RS256', kid: 'key' })
      .sign(key);

  beforeAll(async () => {
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    proxyKey = privateKey;
    otherKey = (await generateKeyPair('RS256')).privateKey;

    const keys = [{ ...(await exportJWK(publicKey)), kid: 'key' }];
    proxy = createServer((_, res) => {
      res.writeHead(proxyIsDown ? 502 : 200).end(JSON.stringify({ keys }));
    });
    await new Promise<void>((resolve) => {
      proxy.listen(0, '127.0.0.1', resolve);
    });

    const { port } = proxy.address() as AddressInfo;
    process.env = {
      ...env,
      POSTYBIRB_PROXY_LOGIN_HEADER: 'X-Proxy-Login',
      POSTYBIRB_PROXY_LOGIN_KEYS_URL: `http://127.0.0.1:${port}/keys`,
      POSTYBIRB_PROXY_LOGIN_ISSUER: login.iss,
      POSTYBIRB_PROXY_LOGIN_AUDIENCE: 'postybirb',
    };
  });

  beforeEach(() => {
    service = new ProxyLoginService();
    jest
      .spyOn(RemoteConfigManager, 'get')
      .mockResolvedValue({ password: 'secret', enabled: true });
  });

  afterEach(() => {
    proxyIsDown = false;
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    process.env = env;
    await new Promise((resolve) => {
      proxy.close(resolve);
    });
  });

  it.each<IncomingHttpHeaders>([
    {},
    { 'sec-fetch-site': 'same-origin' },
    { 'sec-fetch-site': 'none' },
    { host: 'art.example.com', origin: 'https://art.example.com' },
  ])('accepts a login from its own pages: %j', async (headers) => {
    const token = await sign();
    expect(
      await service.isLoggedIn({ ...headers, 'x-proxy-login': token }),
    ).toBe(true);
  });

  it.each<IncomingHttpHeaders>([
    { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-site': 'same-site' },
    { host: 'art.example.com', origin: 'https://files.example.com' },
    { host: 'art.example.com', origin: 'null' },
  ])('refuses a login sent by another website: %j', async (headers) => {
    const token = await sign();
    expect(
      await service.isLoggedIn({ ...headers, 'x-proxy-login': token }),
    ).toBe(false);
  });

  it.each<[string, JWTPayload]>([
    ['for another application', { aud: ['another'] }],
    ['of another proxy', { iss: 'https://another.example.com' }],
    ['that has expired', { exp: now - 3600 }],
    ['that never expires', { exp: undefined }],
    ['that is not valid yet', { nbf: now + 3600 }],
  ])('refuses a login %s', async (_, changes) => {
    const token = await sign(changes);
    expect(await service.isLoggedIn({ 'x-proxy-login': token })).toBe(false);
  });

  it('puts up with clocks that differ a little', async () => {
    const token = await sign({ nbf: now + 10 });
    expect(await service.isLoggedIn({ 'x-proxy-login': token })).toBe(true);
  });

  it('refuses a login that the proxy did not sign', async () => {
    const [header, , signature] = (await sign()).split('.');
    const [, payload] = (await sign({ exp: now + 7200 })).split('.');

    const tokens = [
      await sign({}, otherKey),
      new UnsecuredJWT(login).encode(),
      [header, payload, signature].join('.'),
      [header, payload, ''].join('.'),
      'secret',
      '',
    ];
    for (const token of tokens) {
      expect(await service.isLoggedIn({ 'x-proxy-login': token })).toBe(false);
    }
  });

  it('refuses a login in any other header', async () => {
    const token = await sign();
    expect(
      await service.isLoggedIn({ authorization: token, cookie: token }),
    ).toBe(false);
  });

  it('refuses a login it cannot check, until it can', async () => {
    const headers = { 'x-proxy-login': await sign() };

    proxyIsDown = true;
    expect(await service.isLoggedIn(headers)).toBe(false);

    proxyIsDown = false;
    expect(await service.isLoggedIn(headers)).toBe(true);
  });

  it('does not write into the log who logged in', async () => {
    const warn = jest.spyOn(service['logger'], 'warn');
    await service.isLoggedIn({
      'x-proxy-login': await sign({ aud: ['another'] }),
    });

    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(login.email);
  });

  it('accepts no login when it is not set up', async () => {
    const token = await sign();
    const configured = process.env;
    process.env = env;
    jest.resetModules();
    const module = await import('./proxy-login.service');
    const notSetUp = new module.ProxyLoginService();
    process.env = configured;

    expect(await notSetUp.isLoggedIn({ 'x-proxy-login': token })).toBe(false);
  });

  describe.each<[string, (headers: IncomingHttpHeaders) => Promise<jest.Mock>]>(
    [
      [
        'requests',
        async (headers) => {
          const next = jest.fn();
          const remote = new RemoteService(createNoopPlatformContext());
          await new RemotePasswordMiddleware(remote, service).use(
            { baseUrl: '/api/submissions', headers } as Request,
            {} as Response,
            next,
          );
          return next;
        },
      ],
      [
        'live connections',
        async ({ 'x-remote-password': password, ...headers }) => {
          const next = jest.fn();
          const use = jest.fn();
          const server = { use } as unknown as SocketServer;
          new WSGateway(service).afterInit(server);
          const authorization = password as string;
          await use.mock.calls[0][0](
            { handshake: { headers: { ...headers, authorization } } },
            next,
          );
          return next;
        },
      ],
    ],
  )('%s', (_, send) => {
    it('are let in with the login, the password or both', async () => {
      const valid = { 'x-proxy-login': await sign() };
      const invalid = { 'x-proxy-login': await sign({}, otherKey) };

      const accepted = await Promise.all([
        send(valid),
        send({ ...valid, 'x-remote-password': 'an old password' }),
        send({ ...invalid, 'x-remote-password': 'secret' }),
        send({ 'x-remote-password': 'secret' }),
      ]);
      accepted.forEach((next) => {
        expect(next.mock.calls).toEqual([[]]);
      });
    });

    it('are refused without either', async () => {
      const invalid = { 'x-proxy-login': await sign({}, otherKey) };

      const refused = await Promise.all([
        send({}),
        send(invalid),
        send({ ...invalid, 'x-remote-password': 'wrong' }),
        send({ 'x-remote-password': 'wrong' }),
      ]);
      refused.forEach((next) => {
        expect(next.mock.calls).toEqual([[expect.any(Error)]]);
      });
    });
  });
});
