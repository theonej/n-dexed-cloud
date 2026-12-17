// Memory in the proxy. An API chat request gets, in its "memory" field, the
// facts the models learned in the account's earlier chats (db/memories.ts),
// for the request's "user" if it names one, and asks the machine to learn
// more. n-dexed puts the facts in the system prompt and, after the reply,
// asks the model which new lasting facts the last user message stated; they
// come back in message.memory.learned (in a stream, in delta.memory), and
// the proxy keeps them. Older machines ignore the field.
//
// A request that sends "memory" itself is left alone: false keeps memory out
// (n-dexed takes false too), and an app that sends its own facts keeps its
// own memory. An account can turn memory off (PATCH /v1/account).

import type { AccountRepo } from '../db/accounts.js';
import { MAX_USER_LENGTH, type MemoryRepo } from '../db/memories.js';
import { badRequest } from '../errors.js';

/** What a request with memory learns, and whose it is. */
export interface Recall {
  accountId: string;
  user: string | undefined;
}

/** The "user" a request or a memories call names: a string of at most MAX_USER_LENGTH bytes, "" for none. */
export function userOf(v: unknown): string | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || Buffer.byteLength(v) > MAX_USER_LENGTH) {
    throw badRequest(`user: a string of at most ${MAX_USER_LENGTH} bytes, which names whose memory a request is`, 'invalid_user');
  }
  return v;
}

/**
 * Gives a chat request's payload the account's memory, unless the request
 * says "memory" itself or the account turned memory off. Returns whose the
 * facts the machine learns are, when it gave the request memory.
 */
export async function withMemory(
  deps: { accounts: Pick<AccountRepo, 'get'>; memories: Pick<MemoryRepo, 'list'> },
  accountId: string,
  payload: Record<string, unknown>,
): Promise<Recall | undefined> {
  if ('memory' in payload) return undefined;
  const account = await deps.accounts.get(accountId);
  if (account?.memory === false) return undefined;
  const user = userOf(payload.user);
  const facts = await deps.memories.list(accountId, user);
  payload.memory = { facts: facts.map((m) => m.fact), learn: true };
  return { accountId, user };
}

/** The facts in memory.learned of a reply's choices: under message, or delta in a stream chunk. */
export function learnedIn(choices: unknown, field: 'message' | 'delta'): string[] {
  if (!Array.isArray(choices)) return [];
  const out: string[] = [];
  for (const c of choices) {
    const learned = (c as Record<string, { memory?: { learned?: unknown } } | undefined> | null)?.[field]?.memory?.learned;
    if (Array.isArray(learned)) out.push(...learned.filter((f): f is string => typeof f === 'string'));
  }
  return out;
}
