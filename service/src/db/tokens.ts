// One-time links sent by email: verify an address, reset a password. Only a
// hash of each token is stored; the token itself is only in the link. Using
// a token deletes it under a condition, so a link works once even if it is
// opened twice at the same moment.

import { randomBytes } from 'node:crypto';
import { DeleteCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { nowIso, sha256Hex } from '../util.js';
import type { Account } from './accounts.js';
import { type Db, isConditionFailed } from './client.js';
import { key } from './table.js';

export type TokenPurpose = 'verify_email' | 'reset_password';

export interface EmailToken {
  purpose: TokenPurpose;
  accountId: string;
  /** The address the link was sent to. */
  email: string;
  /** The account's sessionVersion when the link was sent: a password change since retires reset links. */
  sessionVersion: number;
  /** Epoch seconds. */
  expiresAt: number;
}

/** Tokens are 32 random bytes, base64url: 43 characters. */
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

export class TokenRepo {
  constructor(private readonly db: Db) {}

  /** Stores a new token and returns it, to put in a link. */
  async issue(
    purpose: TokenPurpose,
    account: Pick<Account, 'accountId' | 'sessionVersion'>,
    email: string,
    ttlSeconds: number,
  ): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const item: EmailToken = {
      purpose,
      accountId: account.accountId,
      email,
      sessionVersion: account.sessionVersion,
      expiresAt: Math.floor(Date.now() / 1000) + ttlSeconds,
    };
    await this.db.doc.send(
      new PutCommand({
        TableName: this.db.table,
        Item: { ...key.token(sha256Hex(token)), type: 'token', ...item, createdAt: nowIso() },
      }),
    );
    return token;
  }

  /**
   * Uses a token: deletes it and returns what it was for. Returns null, and
   * deletes nothing, if it does not exist, has expired or is for another purpose.
   */
  async consume(purpose: TokenPurpose, token: string): Promise<EmailToken | null> {
    if (!TOKEN_FORMAT.test(token)) return null;
    try {
      const out = await this.db.doc.send(
        new DeleteCommand({
          TableName: this.db.table,
          Key: key.token(sha256Hex(token)),
          // TTL deletion can lag by days, so expiry is checked here.
          ConditionExpression: 'purpose = :purpose AND expiresAt > :now',
          ExpressionAttributeValues: { ':purpose': purpose, ':now': Math.floor(Date.now() / 1000) },
          ReturnValues: 'ALL_OLD',
        }),
      );
      const item = out.Attributes!;
      return {
        purpose: item.purpose as TokenPurpose,
        accountId: item.accountId as string,
        email: item.email as string,
        sessionVersion: item.sessionVersion as number,
        expiresAt: item.expiresAt as number,
      };
    } catch (err) {
      if (isConditionFailed(err)) return null;
      throw err;
    }
  }
}
