// Session tokens are HS256 JWTs: {sub: accountId, ver: sessionVersion}.
// Changing the password bumps the account's sessionVersion, which retires
// every token issued before.

import { SignJWT, jwtVerify } from 'jose';

const ISSUER = 'n-dexed-cloud';
const AUDIENCE = 'n-dexed-cloud:session';

export interface SessionClaims {
  accountId: string;
  sessionVersion: number;
}

export class SessionSigner {
  private readonly key: Uint8Array;

  constructor(
    secret: string,
    private readonly ttlSeconds: number,
  ) {
    this.key = new TextEncoder().encode(secret);
  }

  async issue(claims: SessionClaims): Promise<{ token: string; expiresAt: string }> {
    const exp = Math.floor(Date.now() / 1000) + this.ttlSeconds;
    const token = await new SignJWT({ ver: claims.sessionVersion })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(claims.accountId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(exp)
      .sign(this.key);
    return { token, expiresAt: new Date(exp * 1000).toISOString() };
  }

  /** Returns the claims, or null if the token is invalid or expired. */
  async verify(token: string): Promise<SessionClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        issuer: ISSUER,
        audience: AUDIENCE,
        algorithms: ['HS256'],
      });
      if (typeof payload.sub !== 'string' || typeof payload.ver !== 'number') return null;
      return { accountId: payload.sub, sessionVersion: payload.ver };
    } catch {
      return null;
    }
  }
}
