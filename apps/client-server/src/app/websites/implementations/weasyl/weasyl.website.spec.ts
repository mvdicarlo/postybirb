import { Account } from '@postybirb/database';
import { FormFile } from '@postybirb/http/types';
import { PlatformService } from '@postybirb/platform';
import { AddressInfo } from 'net';
import { createServer, Server } from 'http';
import { CancellationToken } from '../../../posting/cancellation-token';
import { PostBuilder } from '../../commons/post-builder';
import Weasyl from './weasyl.website';

describe('Weasyl HTTP requests', () => {
  let server: Server;
  let baseUrl: string;
  let website: Weasyl;
  let token: CancellationToken;
  const requests: { url: string; body: string }[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (chunk: string) => {
        body += chunk;
      });
      req.on('end', () => {
        requests.push({ url: req.url ?? '', body });
        if (req.url === '/redirect') {
          res.writeHead(302, { Location: '/final' });
          res.end();
          return;
        }
        if (req.url === '/external-redirect') {
          res.writeHead(302, { Location: 'https://example.com/' });
          res.end();
          return;
        }
        res.end('ok');
      });
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  beforeEach(() => {
    requests.length = 0;
    token = new CancellationToken();
    website = new Weasyl(
      new Account({ id: 'weasyl-test', website: 'weasyl' }),
      {} as PlatformService,
    );
    website['BASE_URL'] = baseUrl;
  });

  it('follows same-origin redirects and returns the final URL', async () => {
    const response = await website['sendWeasylRequest'](
      `${baseUrl}/redirect`,
      'session=value',
      token,
    );

    expect(response.responseUrl).toBe(`${baseUrl}/final`);
    expect(requests.map((request) => request.url)).toEqual([
      '/redirect',
      '/final',
    ]);
  });

  it('rejects redirects outside the Weasyl origin', async () => {
    await expect(
      website['sendWeasylRequest'](`${baseUrl}/external-redirect`, '', token),
    ).rejects.toThrow('Refusing external redirect');

    expect(requests.map((request) => request.url)).toEqual([
      '/external-redirect',
    ]);
  });

  it('sends multipart fields and files', async () => {
    const builder = new PostBuilder(website, token)
      .asMultipart()
      .setField('title', 'Artwork')
      .addFile(
        'submitfile',
        new FormFile(Buffer.from('file contents'), {
          contentType: 'text/plain',
          filename: 'artwork.txt',
        }),
      );

    await website['sendWeasylRequest'](
      `${baseUrl}/upload`,
      'session=value',
      token,
      builder,
    );

    expect(requests[0].body).toContain('name="title"');
    expect(requests[0].body).toContain('Artwork');
    expect(requests[0].body).toContain('filename="artwork.txt"');
    expect(requests[0].body).toContain('file contents');
  });
});
