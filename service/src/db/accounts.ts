import { DeleteCommand, GetCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { conflict, notFound } from '../errors.js';
import { newId, nowIso } from '../util.js';
import { type Db, batchDelete, batchGet, failedConditions, isConditionFailed, isTransactionConditionFailed, queryAll, scanAll } from './client.js';
import { GSI1, PAYEES_PARTITION, key, pk } from './table.js';

export interface Account {
  accountId: string;
  email: string;
  name: string;
  passwordHash: string;
  /** Bumped on password change; session tokens carry it, so older tokens stop working. */
  sessionVersion: number;
  /** When `email` was confirmed from a link sent to it. Absent until then. */
  emailVerifiedAt?: string | undefined;
  /** A new address waiting to be confirmed. The account keeps `email` until then. */
  pendingEmail?: string | undefined;
  /**
   * Prepaid credit for requests to other accounts' machines, in micros
   * (millionths of a dollar): payments add to it, requests take from it
   * (db/payments.ts, db/usage.ts). The last request before it runs out can
   * take it a little below zero.
   */
  balanceMicros?: number;
  /**
   * The Stripe connected account that receives the account's payouts, once
   * payouts are set up (payouts/service.ts). The account item then also
   * carries GSI1 keys under PAYEES, so the monthly payout run finds it.
   */
  stripeAccountId?: string | undefined;
  /**
   * When the welcome email was sent to it (email/welcome.ts), which happens
   * once. Set just before the email goes out, and removed if it fails.
   */
  welcomedAt?: string | undefined;
  /**
   * When it unsubscribed from the emails it can do without, such as the
   * welcome email (email/unsubscribe.ts); unset while it gets them.
   */
  unsubscribedAt?: string | undefined;
  /**
   * false turns memory off: the models neither get nor learn facts for the
   * account's API requests (db/memories.ts). On unless turned off.
   */
  memory?: boolean | undefined;
  createdAt: string;
  updatedAt: string;
}

/** An account as the administrators' list of them has it: without its password hash or session version. */
export type AccountSummary = Omit<Account, 'passwordHash' | 'sessionVersion'>;

/** The attributes of an account item that AccountSummary holds. */
const SUMMARY_ATTRIBUTES = ['accountId', 'email', 'name', 'emailVerifiedAt', 'pendingEmail', 'balanceMicros', 'stripeAccountId', 'welcomedAt', 'unsubscribedAt', 'createdAt', 'updatedAt'];

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export class AccountRepo {
  constructor(private readonly db: Db) {}

  /** Creates an account. The email is claimed in the same transaction, so it stays unique. */
  async create(input: { email: string; name: string; passwordHash: string }): Promise<Account> {
    const now = nowIso();
    const account: Account = {
      accountId: newId('acct'),
      email: normalizeEmail(input.email),
      name: input.name,
      passwordHash: input.passwordHash,
      sessionVersion: 1,
      createdAt: now,
      updatedAt: now,
    };
    try {
      await this.db.doc.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: this.db.table,
                Item: { ...key.account(account.accountId), type: 'account', ...account },
                ConditionExpression: 'attribute_not_exists(PK)',
              },
            },
            {
              Put: {
                TableName: this.db.table,
                Item: { ...key.email(account.email), type: 'email', accountId: account.accountId },
                ConditionExpression: 'attribute_not_exists(PK)',
              },
            },
          ],
        }),
      );
    } catch (err) {
      if (isTransactionConditionFailed(err)) throw conflict('an account with this email already exists', 'email_taken');
      throw err;
    }
    return account;
  }

  async get(accountId: string): Promise<Account | null> {
    const out = await this.db.doc.send(
      new GetCommand({ TableName: this.db.table, Key: key.account(accountId), ConsistentRead: true }),
    );
    return out.Item ? toAccount(out.Item) : null;
  }

  /** Several accounts by id, those that exist (eventually consistent). */
  async getMany(accountIds: string[]): Promise<Map<string, Account>> {
    const items = await batchGet<Record<string, unknown>>(this.db, accountIds.map((id) => key.account(id)));
    return new Map(items.map((item) => {
      const a = toAccount(item);
      return [a.accountId, a];
    }));
  }

  /**
   * Every account, without the password hash or session version, which the
   * scan does not read out (eventually consistent). No index lists every
   * account, so it scans the whole table: for the administrators' users
   * page, which loads it when opened and on Refresh, not for anything that
   * runs often.
   */
  async listAll(): Promise<AccountSummary[]> {
    const items = await scanAll<Record<string, unknown>>(this.db, {
      FilterExpression: 'SK = :sk',
      ExpressionAttributeValues: { ':sk': key.account('').SK },
      ProjectionExpression: SUMMARY_ATTRIBUTES.map((_, i) => `#a${i}`).join(', '),
      ExpressionAttributeNames: Object.fromEntries(SUMMARY_ATTRIBUTES.map((name, i) => [`#a${i}`, name])),
    });
    return items.map((item) => {
      const { passwordHash: _p, sessionVersion: _s, ...summary } = toAccount(item);
      return summary;
    });
  }

  async findByEmail(email: string): Promise<Account | null> {
    const out = await this.db.doc.send(
      new GetCommand({ TableName: this.db.table, Key: key.email(normalizeEmail(email)), ConsistentRead: true }),
    );
    const accountId = out.Item?.accountId as string | undefined;
    return accountId ? this.get(accountId) : null;
  }

  async updateName(accountId: string, name: string): Promise<Account> {
    try {
      const out = await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.account(accountId),
          UpdateExpression: 'SET #name = :name, updatedAt = :now',
          ConditionExpression: 'attribute_exists(PK)',
          ExpressionAttributeNames: { '#name': 'name' },
          ExpressionAttributeValues: { ':name': name, ':now': nowIso() },
          ReturnValues: 'ALL_NEW',
        }),
      );
      return toAccount(out.Attributes!);
    } catch (err) {
      if (isConditionFailed(err)) throw notFound('account not found');
      throw err;
    }
  }

  async setMemory(accountId: string, on: boolean): Promise<Account> {
    try {
      const out = await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.account(accountId),
          UpdateExpression: 'SET #memory = :on, updatedAt = :now',
          ConditionExpression: 'attribute_exists(PK)',
          ExpressionAttributeNames: { '#memory': 'memory' },
          ExpressionAttributeValues: { ':on': on, ':now': nowIso() },
          ReturnValues: 'ALL_NEW',
        }),
      );
      return toAccount(out.Attributes!);
    } catch (err) {
      if (isConditionFailed(err)) throw notFound('account not found');
      throw err;
    }
  }

  /**
   * Completes a change of address once the new one is confirmed: claims the
   * new address, releases the old one, and marks the account verified. Fails
   * with email_taken if another account has claimed the new address since,
   * and returns null if the account no longer waits for this address.
   */
  async confirmEmailChange(account: Account, newEmail: string): Promise<Account | null> {
    const email = normalizeEmail(newEmail);
    const now = nowIso();
    try {
      await this.db.doc.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: this.db.table,
                Item: { ...key.email(email), type: 'email', accountId: account.accountId },
                ConditionExpression: 'attribute_not_exists(PK)',
              },
            },
            {
              Delete: {
                TableName: this.db.table,
                Key: key.email(account.email),
                ConditionExpression: 'accountId = :id',
                ExpressionAttributeValues: { ':id': account.accountId },
              },
            },
            {
              Update: {
                TableName: this.db.table,
                Key: key.account(account.accountId),
                UpdateExpression: 'SET email = :new, emailVerifiedAt = :now, updatedAt = :now REMOVE pendingEmail',
                ConditionExpression: 'email = :old AND pendingEmail = :new',
                ExpressionAttributeValues: { ':new': email, ':old': account.email, ':now': now },
              },
            },
          ],
        }),
      );
    } catch (err) {
      const failed = failedConditions(err);
      if (failed.includes(0)) throw conflict('another account uses this email now', 'email_taken');
      if (failed.length) return null;
      throw err;
    }
    return { ...account, email, emailVerifiedAt: now, pendingEmail: undefined, updatedAt: now };
  }

  /** Marks `email` confirmed, if the account still uses it; returns null if it does not. */
  async markEmailVerified(accountId: string, email: string): Promise<Account | null> {
    const now = nowIso();
    try {
      const out = await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.account(accountId),
          UpdateExpression: 'SET emailVerifiedAt = if_not_exists(emailVerifiedAt, :now), updatedAt = :now',
          ConditionExpression: 'email = :email',
          ExpressionAttributeValues: { ':email': normalizeEmail(email), ':now': now },
          ReturnValues: 'ALL_NEW',
        }),
      );
      return toAccount(out.Attributes!);
    } catch (err) {
      if (isConditionFailed(err)) return null;
      throw err;
    }
  }

  /**
   * Claims the account's welcome email, which it gets once: sets welcomedAt
   * if it has none, and the account still has `email`, confirmed. Returns the
   * time it set, or null when the account is gone, has another address, is
   * not confirmed, unsubscribed or was welcomed already. Only the caller that gets a time
   * sends the email, so it is never sent twice.
   */
  async claimWelcome(accountId: string, email: string): Promise<string | null> {
    const now = nowIso();
    try {
      await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.account(accountId),
          UpdateExpression: 'SET welcomedAt = :now',
          ConditionExpression:
            'email = :email AND attribute_exists(emailVerifiedAt) AND attribute_not_exists(welcomedAt) AND attribute_not_exists(unsubscribedAt)',
          ExpressionAttributeValues: { ':email': normalizeEmail(email), ':now': now },
        }),
      );
      return now;
    } catch (err) {
      if (isConditionFailed(err)) return null;
      throw err;
    }
  }

  /** Gives back a claim on the welcome email whose sending failed, so that it is tried again. */
  async releaseWelcome(accountId: string, claimedAt: string): Promise<void> {
    try {
      await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.account(accountId),
          UpdateExpression: 'REMOVE welcomedAt',
          ConditionExpression: 'welcomedAt = :at',
          ExpressionAttributeValues: { ':at': claimedAt },
        }),
      );
    } catch (err) {
      // Gone, or claimed again since: nothing to give back.
      if (!isConditionFailed(err)) throw err;
    }
  }

  /**
   * Unsubscribes the account from the emails it can do without, or
   * subscribes it again; returns null if there is no such account.
   */
  async setUnsubscribed(accountId: string, unsubscribed: boolean): Promise<Account | null> {
    const now = nowIso();
    try {
      const out = await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.account(accountId),
          UpdateExpression: unsubscribed
            ? 'SET unsubscribedAt = if_not_exists(unsubscribedAt, :now), updatedAt = :now'
            : 'REMOVE unsubscribedAt SET updatedAt = :now',
          ConditionExpression: 'attribute_exists(accountId)',
          ExpressionAttributeValues: { ':now': now },
          ReturnValues: 'ALL_NEW',
        }),
      );
      return toAccount(out.Attributes!);
    } catch (err) {
      if (isConditionFailed(err)) return null;
      throw err;
    }
  }

  /** Records an address to move to once it is confirmed, or clears it (null). */
  async setPendingEmail(accountId: string, email: string | null): Promise<Account> {
    const set = email !== null;
    try {
      const out = await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.account(accountId),
          UpdateExpression: set ? 'SET pendingEmail = :email, updatedAt = :now' : 'SET updatedAt = :now REMOVE pendingEmail',
          ConditionExpression: 'attribute_exists(PK)',
          ExpressionAttributeValues: { ':now': nowIso(), ...(set ? { ':email': normalizeEmail(email) } : {}) },
          ReturnValues: 'ALL_NEW',
        }),
      );
      return toAccount(out.Attributes!);
    } catch (err) {
      if (isConditionFailed(err)) throw notFound('account not found');
      throw err;
    }
  }

  /**
   * Stores a new password hash and invalidates existing sessions. With
   * ifSessionVersion, only if the password has not changed since; returns
   * null if the account is gone or the password has changed.
   */
  async setPassword(accountId: string, passwordHash: string, ifSessionVersion?: number): Promise<Account | null> {
    const check = ifSessionVersion !== undefined;
    try {
      const out = await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.account(accountId),
          UpdateExpression: 'SET passwordHash = :h, updatedAt = :now ADD sessionVersion :one',
          ConditionExpression: check ? 'sessionVersion = :v' : 'attribute_exists(PK)',
          ExpressionAttributeValues: { ':h': passwordHash, ':now': nowIso(), ':one': 1, ...(check ? { ':v': ifSessionVersion } : {}) },
          ReturnValues: 'ALL_NEW',
        }),
      );
      return toAccount(out.Attributes!);
    } catch (err) {
      if (isConditionFailed(err)) return null;
      throw err;
    }
  }

  /**
   * Records the Stripe account that receives the account's payouts, and lists
   * the account among the payees. Returns the account as it is now: if it had
   * one already, that one stays.
   */
  async setStripeAccount(accountId: string, stripeAccountId: string): Promise<Account> {
    try {
      const out = await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.account(accountId),
          UpdateExpression: 'SET stripeAccountId = :s, GSI1PK = :payees, GSI1SK = :sk, updatedAt = :now',
          ConditionExpression: 'attribute_exists(PK) AND attribute_not_exists(stripeAccountId)',
          ExpressionAttributeValues: { ':s': stripeAccountId, ':payees': PAYEES_PARTITION, ':sk': pk.account(accountId), ':now': nowIso() },
          ReturnValues: 'ALL_NEW',
        }),
      );
      return toAccount(out.Attributes!);
    } catch (err) {
      if (!isConditionFailed(err)) throw err;
      const current = await this.get(accountId);
      if (!current) throw notFound('account not found');
      return current;
    }
  }

  /** Every account that has set up payouts. */
  async listPayees(): Promise<Account[]> {
    const items = await queryAll<Record<string, unknown>>(this.db, {
      IndexName: GSI1,
      KeyConditionExpression: 'GSI1PK = :pk',
      ExpressionAttributeValues: { ':pk': PAYEES_PARTITION },
    });
    return items.map(toAccount);
  }

  /**
   * Deletes the account item, its usage rollups, payments, payouts, record of
   * emails, conversations with the administrators (and their lookup items)
   * and email claim.
   */
  async purge(account: Account): Promise<void> {
    const keys = await queryAll<{ PK: string; SK: string }>(this.db, {
      KeyConditionExpression: 'PK = :pk',
      ExpressionAttributeValues: { ':pk': pk.account(account.accountId) },
      ProjectionExpression: 'PK, SK',
    });
    const lookups = keys.filter((k) => k.SK.startsWith('CONVO#')).map((k) => key.conversationLookup(k.SK.slice('CONVO#'.length)));
    await batchDelete(this.db, [...keys, ...lookups]);
    await this.db.doc
      .send(
        new DeleteCommand({
          TableName: this.db.table,
          Key: key.email(account.email),
          ConditionExpression: 'accountId = :id',
          ExpressionAttributeValues: { ':id': account.accountId },
        }),
      )
      .catch((err: unknown) => {
        if (!isConditionFailed(err)) throw err;
      });
  }
}

function toAccount(item: Record<string, unknown>): Account {
  const a: Account = {
    accountId: item.accountId as string,
    email: item.email as string,
    name: item.name as string,
    passwordHash: item.passwordHash as string,
    sessionVersion: item.sessionVersion as number,
    emailVerifiedAt: item.emailVerifiedAt as string | undefined,
    pendingEmail: item.pendingEmail as string | undefined,
    balanceMicros: (item.balanceMicros as number | undefined) ?? 0,
    stripeAccountId: item.stripeAccountId as string | undefined,
    welcomedAt: item.welcomedAt as string | undefined,
    unsubscribedAt: item.unsubscribedAt as string | undefined,
    createdAt: item.createdAt as string,
    updatedAt: item.updatedAt as string,
  };
  if (typeof item.memory === 'boolean') a.memory = item.memory;
  return a;
}
