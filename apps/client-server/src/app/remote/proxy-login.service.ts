import { Injectable } from '@nestjs/common';
import { Logger } from '@postybirb/logger';
import { PostyBirbEnvConfig } from '@postybirb/utils/common';
import { IncomingHttpHeaders } from 'http';
import { createRemoteJWKSet, jwtVerify } from 'jose';

/** Seconds the clocks of the proxy and of this computer may differ. */
const CLOCK_TOLERANCE = 30;

/**
 * Whether a browser sent the request on behalf of another website. Unlike the
 * remote password, the login of a proxy is a cookie, which goes along with
 * such a request too.
 */
function isFromAnotherSite({ host, origin, ...headers }: IncomingHttpHeaders) {
  const site = headers['sec-fetch-site'];
  if (site) {
    return site !== 'same-origin' && site !== 'none';
  }
  return !!origin && origin.replace(/^https?:\/\//, '') !== host;
}

/**
 * Accepts the login of a reverse proxy in front of the server, so that people who
 * signed in there do not have to enter the remote password as well. The proxy
 * proves the login with a signed token in every request, as Cloudflare Access does.
 */
@Injectable()
export class ProxyLoginService {
  private readonly logger = Logger(this.constructor.name);

  private readonly config = PostyBirbEnvConfig.proxyLogin;

  private readonly keys =
    this.config && createRemoteJWKSet(new URL(this.config.keysUrl));

  async isLoggedIn(headers: IncomingHttpHeaders): Promise<boolean> {
    if (!this.config || !this.keys) {
      return false;
    }

    const { header, issuer, audience } = this.config;
    const token = headers[header];
    if (typeof token !== 'string' || isFromAnotherSite(headers)) {
      return false;
    }

    try {
      await jwtVerify(token, this.keys, {
        issuer,
        audience,
        clockTolerance: CLOCK_TOLERANCE,
        requiredClaims: ['exp'],
      });
      return true;
    } catch (error) {
      // Only the message, the error itself can contain who logged in.
      this.logger.warn(
        `Not accepting the login of the reverse proxy: ${(error as Error).message}`,
      );
      return false;
    }
  }
}
