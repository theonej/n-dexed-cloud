// What the models remember about the people an account's apps talk to: the
// facts that machines learned in earlier chats (n-dexed's memory), which
// the proxy gives the model with each API chat request (proxy/memory.ts).
// Kept per account and, within it, per user, for apps that name their
// users in a request's "user" field:
//
//   ACCOUNT#<id>   MEMORY#<scope>#<memoryId>
//
// where scope is "-" for requests without a user, or "U" and the first 32
// hex digits of the user's SHA-256. Deleting the account deletes them
// (AccountRepo.purge takes everything under ACCOUNT#<id>).

import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { newId, nowIso, sha256Hex } from '../util.js';
import { type Db, batchDelete, queryAll } from './client.js';
import { pk } from './table.js';

/** Most facts a user has, as n-dexed takes in one request: the oldest go first. */
export const MAX_FACTS = 100;
/** Longest fact, in UTF-8 bytes, as n-dexed takes. */
export const MAX_FACT_BYTES = 300;
/** Longest "user". */
export const MAX_USER_LENGTH = 256;

export interface Memory {
  memoryId: string;
  accountId: string;
  /** The request's "user"; absent for requests without one. */
  user?: string;
  fact: string;
  createdAt: string;
}

const scopeOf = (user: string | undefined) => (user ? `U${sha256Hex(user).slice(0, 32)}` : '-');

export class MemoryRepo {
  constructor(private readonly db: Db) {}

  /** The facts about one user (undefined: requests without a user), or with all, every fact; oldest first. */
  async list(accountId: string, user: string | undefined, all = false): Promise<Memory[]> {
    const items = await queryAll<Record<string, unknown>>(this.db, {
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
      ExpressionAttributeValues: { ':pk': pk.account(accountId), ':prefix': all ? 'MEMORY#' : `MEMORY#${scopeOf(user)}#` },
    });
    return items.map(toMemory).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.memoryId.localeCompare(b.memoryId));
  }

  /**
   * Keeps the facts about a user that it does not have yet, dropping the
   * oldest beyond MAX_FACTS. Returns how many it kept.
   */
  async remember(accountId: string, user: string | undefined, facts: string[]): Promise<number> {
    const have = await this.list(accountId, user);
    const seen = new Set(have.map((m) => m.fact.toLowerCase()));
    const now = Date.now();
    const added: Memory[] = [];
    for (const f of facts) {
      const fact = f.trim();
      if (!fact || Buffer.byteLength(fact) > MAX_FACT_BYTES || seen.has(fact.toLowerCase())) continue;
      seen.add(fact.toLowerCase());
      // Facts learned together keep their order.
      added.push({ memoryId: newId('mem'), accountId, ...(user ? { user } : {}), fact, createdAt: nowIso(now + added.length) });
    }
    for (const m of added) {
      await this.db.doc.send(
        new PutCommand({ TableName: this.db.table, Item: { ...keyOf(m), type: 'memory', ...m } }),
      );
    }
    const all = [...have, ...added];
    if (all.length > MAX_FACTS) await batchDelete(this.db, all.slice(0, all.length - MAX_FACTS).map(keyOf));
    return added.length;
  }

  /** Deletes one fact. Returns false if the account has none with this id. */
  async forget(accountId: string, memoryId: string): Promise<boolean> {
    const m = (await this.list(accountId, undefined, true)).find((x) => x.memoryId === memoryId);
    if (!m) return false;
    await batchDelete(this.db, [keyOf(m)]);
    return true;
  }

  /** Deletes every fact about a user, or with all, every fact. Returns how many. */
  async forgetAll(accountId: string, user: string | undefined, all = false): Promise<number> {
    const ms = await this.list(accountId, user, all);
    await batchDelete(this.db, ms.map(keyOf));
    return ms.length;
  }
}

function keyOf(m: Memory) {
  return { PK: pk.account(m.accountId), SK: `MEMORY#${scopeOf(m.user)}#${m.memoryId}` };
}

function toMemory(item: Record<string, unknown>): Memory {
  const m: Memory = {
    memoryId: item.memoryId as string,
    accountId: item.accountId as string,
    fact: item.fact as string,
    createdAt: item.createdAt as string,
  };
  if (typeof item.user === 'string' && item.user) m.user = item.user;
  return m;
}
