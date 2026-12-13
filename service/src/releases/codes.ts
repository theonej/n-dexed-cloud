// Download codes, for the install script (web/downloads/install.sh). A
// signed-in page asks for one and puts it in the command it shows, and the
// script downloads n-dexed with it, so neither a session token nor an API key
// goes into a terminal. A code is the time it runs out and an HMAC of that
// time, so the server stores nothing. Like a presigned link, it works for
// whoever has it until then, and only for downloads.

import { createHmac, timingSafeEqual } from 'node:crypto';

/** Seconds since the epoch in base 36, a dot, and 16 bytes of HMAC in base64url: about 29 characters. */
const CODE = /^([0-9a-z]{1,10})\.([A-Za-z0-9_-]{22})$/;

export interface DownloadCode {
  code: string;
  expiresAt: string;
}

export class DownloadCodes {
  private readonly key: Buffer;

  constructor(
    secret: string,
    readonly ttlSeconds: number,
  ) {
    // A key of its own, so that nothing else signed with the secret can pass for a code.
    this.key = createHmac('sha256', secret).update('n-dexed download codes').digest();
  }

  issue(now = Date.now()): DownloadCode {
    const expires = Math.floor(now / 1000) + this.ttlSeconds;
    const stamp = expires.toString(36);
    return { code: `${stamp}.${this.sign(stamp)}`, expiresAt: new Date(expires * 1000).toISOString() };
  }

  /** Whether a code was issued here and has not run out. */
  verify(code: string, now = Date.now()): boolean {
    const m = CODE.exec(code);
    if (!m) return false;
    const [, stamp, mac] = m as unknown as [string, string, string];
    // Both are 22 characters, as the pattern makes sure.
    if (!timingSafeEqual(Buffer.from(this.sign(stamp)), Buffer.from(mac))) return false;
    return parseInt(stamp, 36) * 1000 > now;
  }

  private sign(stamp: string): string {
    return createHmac('sha256', this.key).update(stamp).digest().subarray(0, 16).toString('base64url');
  }
}
