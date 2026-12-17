// Unsubscribe links, for the emails an account can do without (the welcome
// email), so that whoever gets one can stop them with one click: the mail
// program's own Unsubscribe button posts to the link in its List-Unsubscribe
// header (RFC 8058), and the link at the foot of the email opens
// /unsubscribe, which unsubscribes as it opens. Emails the account needs
// (confirming its address, resetting its password, answers to its messages)
// have no such link.
//
// A token names the account and is signed with the session secret
// (JWT_SECRET), so it needs no record. It does not expire, as an unsubscribe
// link must keep working; changing the secret retires every link sent before.

import { createHmac, timingSafeEqual } from 'node:crypto';

const PURPOSE = 'n-dexed-cloud:unsubscribe';
/** The signature's length in base64url characters: 192 bits. */
const SIGNATURE_LENGTH = 32;

export class UnsubscribeTokens {
  private readonly key: Buffer;

  constructor(secret: string) {
    // Its own key, so that no other signature made with the secret passes for one.
    this.key = createHmac('sha256', secret).update(PURPOSE).digest();
  }

  issue(accountId: string): string {
    return `${accountId}.${this.sign(accountId)}`;
  }

  /** The account a token names, or null when this service did not sign it. */
  verify(token: string): string | null {
    const dot = token.lastIndexOf('.');
    if (dot <= 0) return null;
    const accountId = token.slice(0, dot);
    const given = Buffer.from(token.slice(dot + 1));
    const expected = Buffer.from(this.sign(accountId));
    return given.length === expected.length && timingSafeEqual(given, expected) ? accountId : null;
  }

  private sign(accountId: string): string {
    return createHmac('sha256', this.key).update(accountId).digest('base64url').slice(0, SIGNATURE_LENGTH);
  }
}
