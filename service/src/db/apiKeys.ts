import { randomBytes } from 'node:crypto';
import { DeleteCommand, GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { newId, nowIso, sha256Hex } from '../util.js';
import { type Db, isConditionFailed, queryAll } from './client.js';
import { GSI1, key, pk } from './table.js';

/** API keys look like "ndx_" followed by 43 base64url characters (256 bits). */
export const API_KEY_PREFIX = 'ndx_';

export interface ApiKey {
  keyId: string;
  accountId: string;
  name: string;
  /** The first characters of the key, to help people recognise it. */
  prefix: string;
  createdAt: string;
  lastUsedAt?: string;
}

/**
 * API keys are stored by the SHA-256 of the key. The key itself is shown once,
 * at creation. A fast hash is enough because the keys are random and long.
 */
export class ApiKeyRepo {
  constructor(private readonly db: Db) {}

  async create(accountId: string, name: string): Promise<{ apiKey: ApiKey; secret: string }> {
    const secret = API_KEY_PREFIX + randomBytes(32).toString('base64url');
    const apiKey: ApiKey = {
      keyId: newId('key'),
      accountId,
      name,
      prefix: secret.slice(0, 12),
      createdAt: nowIso(),
    };
    await this.db.doc.send(
      new PutCommand({
        TableName: this.db.table,
        Item: {
          ...key.apiKey(sha256Hex(secret)),
          GSI1PK: pk.account(accountId),
          GSI1SK: `APIKEY#${apiKey.keyId}`,
          type: 'apiKey',
          ...apiKey,
        },
        ConditionExpression: 'attribute_not_exists(PK)',
      }),
    );
    return { apiKey, secret };
  }

  async findBySecret(secret: string): Promise<(ApiKey & { hash: string }) | null> {
    const hash = sha256Hex(secret);
    const out = await this.db.doc.send(new GetCommand({ TableName: this.db.table, Key: key.apiKey(hash) }));
    return out.Item ? { ...toApiKey(out.Item), hash } : null;
  }

  async list(accountId: string): Promise<ApiKey[]> {
    const items = await queryAll<Record<string, unknown>>(this.db, {
      IndexName: GSI1,
      KeyConditionExpression: 'GSI1PK = :pk AND begins_with(GSI1SK, :prefix)',
      ExpressionAttributeValues: { ':pk': pk.account(accountId), ':prefix': 'APIKEY#' },
    });
    return items.map(toApiKey);
  }

  /** Deletes one of an account's keys. Returns false if the account has no such key. */
  async delete(accountId: string, keyId: string): Promise<boolean> {
    const out = await this.db.doc.send(
      new QueryCommand({
        TableName: this.db.table,
        IndexName: GSI1,
        KeyConditionExpression: 'GSI1PK = :pk AND GSI1SK = :sk',
        ExpressionAttributeValues: { ':pk': pk.account(accountId), ':sk': `APIKEY#${keyId}` },
      }),
    );
    const item = out.Items?.[0];
    if (!item) return false;
    try {
      await this.db.doc.send(
        new DeleteCommand({
          TableName: this.db.table,
          Key: { PK: item.PK, SK: item.SK },
          ConditionExpression: 'accountId = :acct',
          ExpressionAttributeValues: { ':acct': accountId },
        }),
      );
      return true;
    } catch (err) {
      if (isConditionFailed(err)) return false;
      throw err;
    }
  }

  async touch(hash: string): Promise<void> {
    await this.db.doc.send(
      new UpdateCommand({
        TableName: this.db.table,
        Key: key.apiKey(hash),
        UpdateExpression: 'SET lastUsedAt = :now',
        ConditionExpression: 'attribute_exists(PK)',
        ExpressionAttributeValues: { ':now': nowIso() },
      }),
    ).catch((err: unknown) => {
      if (!isConditionFailed(err)) throw err;
    });
  }
}

function toApiKey(item: Record<string, unknown>): ApiKey {
  const k: ApiKey = {
    keyId: item.keyId as string,
    accountId: item.accountId as string,
    name: item.name as string,
    prefix: item.prefix as string,
    createdAt: item.createdAt as string,
  };
  if (typeof item.lastUsedAt === 'string') k.lastUsedAt = item.lastUsedAt;
  return k;
}
