import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { MAX_FACTS } from '../src/db/memories.js';
import { FakeNode } from './support/fakeNode.js';
import { type Harness, eventually, readEvents, startHarness } from './support/harness.js';

let h: Harness;
const nodes: FakeNode[] = [];
async function node(opts: Parameters<typeof FakeNode.start>[0] = {}) {
  const n = await FakeNode.start({ apiKey: 'node-secret-key-0123456789', ...opts });
  nodes.push(n);
  return n;
}

beforeAll(async () => {
  h = await startHarness();
});
afterEach(async () => {
  await h.services.recorder.drain();
  await Promise.all(nodes.splice(0).map((n) => n.close().catch(() => undefined)));
});
afterAll(async () => {
  await h.close();
});

const chat = (extra: Record<string, unknown> = {}) => ({
  model: 'qwen2.5-0.5b',
  messages: [{ role: 'user', content: "I'm a nurse. Any tips for night shifts?" }],
  ...extra,
});

/** The memory the machine got with the last chat request. */
const sentMemory = (n: FakeNode) => n.requests.filter((r) => r.path === '/v1/chat/completions').at(-1)?.body?.memory;

const facts = async (token: string, query = '') =>
  ((await h.call('GET', `/v1/memories${query}`, { token })).body.data as { fact: string }[]).map((m) => m.fact);

describe('memory', () => {
  it('gives API chats the facts learned before, and keeps what the model learns', async () => {
    const u = await h.signup();
    const n = await node({ learned: ['The user is a nurse'] });
    await h.registerMachine(u.token, n);
    const key = (await h.call('POST', '/v1/account/api-keys', { token: u.token, body: { name: 'app' } })).body.key;

    const first = await h.call('POST', '/v1/chat/completions', { token: key, body: chat() });
    expect(first.status).toBe(200);
    expect(sentMemory(n)).toEqual({ facts: [], learn: true });
    // The reply says what was learned, as the machine sent it.
    expect(first.body.choices[0].message.memory).toEqual({ learned: ['The user is a nurse'] });

    await h.call('POST', '/v1/chat/completions', { token: key, body: chat() });
    expect(sentMemory(n)).toEqual({ facts: ['The user is a nurse'], learn: true });
    // The same fact is kept once.
    expect(await facts(key)).toEqual(['The user is a nurse']);
    const listed = await h.call('GET', '/v1/memories', { token: u.token });
    expect(listed.body).toMatchObject({ object: 'list', enabled: true, data: [{ object: 'memory', fact: 'The user is a nurse', user: null }] });
  });

  it("keeps each user's facts apart, and learns from streams", async () => {
    const u = await h.signup();
    const n = await node({ learned: ['The user prefers short answers'] });
    await h.registerMachine(u.token, n);

    const res = await fetch(`${h.base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${u.token}` },
      body: JSON.stringify(chat({ stream: true, user: 'alice' })),
    });
    const events = await readEvents(res);
    expect(events.some((e) => e.includes('"learned"'))).toBe(true);
    // Kept once the stream has ended.
    await eventually(async () => (await facts(u.token, '?user=alice')).length === 1);
    expect(await facts(u.token, '?user=alice')).toEqual(['The user prefers short answers']);
    expect(await facts(u.token)).toEqual([]);

    await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat({ user: 'bob' }) });
    expect(sentMemory(n)).toEqual({ facts: [], learn: true });
    await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat({ user: 'alice' }) });
    expect(sentMemory(n)).toEqual({ facts: ['The user prefers short answers'], learn: true });

    const all = await h.call('GET', '/v1/memories?all=true', { token: u.token });
    expect(all.body.data.map((m: { user: string | null }) => m.user).sort()).toEqual(['alice', 'bob']);

    // Another account sees none of them.
    const other = await h.signup();
    expect(await facts(other.token, '?all=true')).toEqual([]);

    const long = await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat({ user: 'x'.repeat(300) }) });
    expect(long.status).toBe(400);
    expect(long.body.error.code).toBe('invalid_user');
  });

  it('leaves a request that says "memory" itself alone', async () => {
    const u = await h.signup();
    const n = await node({ learned: ['The user has a cat'] });
    await h.registerMachine(u.token, n);

    await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat({ memory: false }) });
    expect(sentMemory(n)).toBe(false);
    const own = { facts: ['The user is a pilot'], learn: true };
    await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat({ memory: own }) });
    expect(sentMemory(n)).toEqual(own);
    expect(await facts(u.token, '?all=true')).toEqual([]);
    // Text completions get none.
    await h.call('POST', '/v1/completions', { token: u.token, body: { model: 'qwen2.5-0.5b', prompt: 'Once' } });
    expect(n.requests.at(-1)?.body?.memory).toBeUndefined();
  });

  it('can be turned off for the account', async () => {
    const u = await h.signup();
    const n = await node({ learned: ['The user is a nurse'] });
    await h.registerMachine(u.token, n);

    const off = await h.call('PATCH', '/v1/account', { token: u.token, body: { memory: false } });
    expect(off.status).toBe(200);
    expect(off.body.memory).toBe(false);
    await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat() });
    expect(sentMemory(n)).toBeUndefined();
    expect((await h.call('GET', '/v1/memories', { token: u.token })).body).toMatchObject({ enabled: false, data: [] });

    const on = await h.call('PATCH', '/v1/account', { token: u.token, body: { memory: true } });
    expect(on.body.memory).toBe(true);
    await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat() });
    expect(sentMemory(n)).toEqual({ facts: [], learn: true });
  });

  it('forgets one fact, a user\'s, or all of them', async () => {
    const u = await h.signup();
    const s = h.services.memories;
    const accountId = u.account.id as string;
    await s.remember(accountId, undefined, ['The user is a nurse', 'The user lives in Richmond']);
    await s.remember(accountId, 'alice', ['The user prefers short answers', 'The user has a cat']);

    const mine = (await h.call('GET', '/v1/memories', { token: u.token })).body.data;
    const gone = await h.call('DELETE', `/v1/memories/${mine[0].id}`, { token: u.token });
    expect(gone.body).toEqual({ id: mine[0].id, object: 'memory', deleted: true });
    expect(await facts(u.token)).toEqual(['The user lives in Richmond']);

    const other = await h.signup();
    expect((await h.call('DELETE', `/v1/memories/${mine[1].id}`, { token: other.token })).status).toBe(404);

    expect((await h.call('DELETE', '/v1/memories?user=alice', { token: u.token })).body).toEqual({ object: 'list', deleted: 2 });
    expect((await h.call('DELETE', '/v1/memories?all=true', { token: u.token })).body).toEqual({ object: 'list', deleted: 1 });
    expect(await facts(u.token, '?all=true')).toEqual([]);
  });

  it(`keeps a user's newest ${MAX_FACTS} facts`, async () => {
    const u = await h.signup();
    const s = h.services.memories;
    const accountId = u.account.id as string;
    await s.remember(accountId, undefined, Array.from({ length: MAX_FACTS + 3 }, (_, i) => `The user has fact ${i}`));
    await s.remember(accountId, 'bob', ['The user is Bob']);
    const kept = await s.list(accountId, undefined);
    expect(kept).toHaveLength(MAX_FACTS);
    expect(kept[0]!.fact).toBe('The user has fact 3');
    expect(await s.remember(accountId, undefined, ['the user has FACT 7', 'x'.repeat(400)])).toBe(0);
    expect(await s.list(accountId, 'bob')).toHaveLength(1);
  });
});
