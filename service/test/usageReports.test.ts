// GET /v1/requests/:id and POST /v1/requests/:id/usage: finding a request by
// the id in its x-request-id header, and reporting the tokens it used.

import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { key } from '../src/db/table.js';
import { newId } from '../src/util.js';
import { FakeNode } from './support/fakeNode.js';
import { type Harness, eventually, startHarness } from './support/harness.js';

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

const chat = (extra: Record<string, unknown> = {}) => ({ messages: [{ role: 'user', content: 'hi' }], ...extra });

/** Streams a long answer and disconnects after the first chunks; returns the request id. */
async function leaveStreamEarly(token: string, n: FakeNode): Promise<string> {
  const ctrl = new AbortController();
  const res = await fetch(`${h.base}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(chat({ stream: true })),
    signal: ctrl.signal,
  });
  const requestId = res.headers.get('x-request-id')!;
  const reader = res.body!.getReader();
  await reader.read();
  await reader.read();
  ctrl.abort();
  await eventually(async () => n.aborted === 1);
  return requestId;
}

/** Every total that counts a machine's tokens: lifetime, by day, by hour, and the account's day. */
async function totals(token: string, machineId: string) {
  const machine = (await h.call('GET', `/v1/machines/${machineId}`, { token })).body.usage;
  const days = (await h.call('GET', `/v1/machines/${machineId}/usage`, { token })).body.totals;
  const hours = (await h.call('GET', `/v1/machines/${machineId}/usage?granularity=hour`, { token })).body.totals;
  const account = (await h.call('GET', '/v1/usage', { token })).body.totals;
  const pick = (t: Record<string, number>) => ({
    requests: t.requests,
    promptTokens: t.promptTokens,
    completionTokens: t.completionTokens,
    totalTokens: t.totalTokens,
  });
  return { machine: pick(machine), days: pick(days), hours: pick(hours), account: pick(account) };
}

function expectTotals(t: Awaited<ReturnType<typeof totals>>, expected: { requests: number; promptTokens: number; completionTokens: number }) {
  const all = { ...expected, totalTokens: expected.promptTokens + expected.completionTokens };
  expect(t).toEqual({ machine: all, days: all, hours: all, account: all });
}

describe('GET /v1/requests/:id', () => {
  it('finds a request by the id the response carried, which the machine was given too', async () => {
    const u = await h.signup();
    const n = await node();
    const m = await h.registerMachine(u.token, n);
    const res = await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat() });
    const requestId = res.headers.get('x-request-id');
    expect(requestId).toMatch(/^req_[0-9a-f]{20}$/);
    expect(n.requests.at(-1)!.headers['x-request-id']).toBe(requestId);
    // The account's own machine may have the model read the web for it.
    expect(n.requests.at(-1)!.headers['x-n-dexed-web']).toBe('1');

    // Asked for at once: the lookup waits for the record to be written.
    const got = await h.call('GET', `/v1/requests/${requestId}`, { token: u.token });
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({ requestId, machineId: m.id, outcome: 'completed', usageReported: true, promptTokens: 11 });
    expect(got.body.reportedAt).toBeUndefined();
  });

  it('waits for a record that is still being written, on this task or another', async () => {
    const u = await h.signup();
    const m = await h.registerMachine(u.token, await node());
    const other = await startHarness({}, { dynamo: h.dynamo, config: h.config });
    const usage = h.services.usage;
    const record = usage.record.bind(usage);
    usage.record = async (e) => {
      await new Promise((r) => setTimeout(r, 400));
      return record(e);
    };
    const event = () => ({
      requestId: newId('req'),
      accountId: u.account.id,
      machineId: m.id,
      route: 'chat.completions' as const,
      stream: false,
      source: 'api' as const,
      billable: true,
      outcome: 'completed' as const,
      httpStatus: 200,
      promptTokens: 3,
      completionTokens: 4,
      usageReported: true,
      startedAt: Date.now(),
      durationMs: 50,
    });
    try {
      const a = event();
      h.services.recorder.record(a);
      // This task waits for its own pending write.
      expect((await h.call('GET', `/v1/requests/${a.requestId}`, { token: u.token })).status).toBe(200);

      const b = event();
      h.services.recorder.record(b);
      // Another task cannot see the write coming, so it polls for it.
      expect((await other.call('GET', `/v1/requests/${b.requestId}`, { token: u.token })).status).toBe(200);
    } finally {
      usage.record = record;
      await h.services.recorder.drain();
      await other.close();
    }
  });

  it('shows only the account\'s own requests', async () => {
    const owner = await h.signup();
    const other = await h.signup();
    await h.registerMachine(owner.token, await node());
    const res = await h.call('POST', '/v1/chat/completions', { token: owner.token, body: chat() });
    const requestId = res.headers.get('x-request-id')!;
    await h.services.recorder.drain();

    expect((await h.call('GET', `/v1/requests/${requestId}`, { token: other.token })).status).toBe(404);
    const report = await h.call('POST', `/v1/requests/${requestId}/usage`, {
      token: other.token,
      body: { promptTokens: 1, completionTokens: 1 },
    });
    expect(report.status).toBe(404);
    expect((await h.call('GET', '/v1/requests/not-an-id', { token: owner.token })).status).toBe(404);
    expect((await h.call('GET', `/v1/requests/${requestId}`)).status).toBe(401);

    const started = Date.now();
    const unknown = await h.call('GET', `/v1/requests/${newId('req')}`, { token: owner.token });
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('not_found');
    expect(Date.now() - started).toBeLessThan(3_000);
  });
});

describe('POST /v1/requests/:id/usage', () => {
  it('fills in the usage of a stream the client left, and corrects every total', async () => {
    const u = await h.signup();
    const n = await node({ tokens: Array.from({ length: 50 }, (_, i) => `t${i} `), tokenDelayMs: 40 });
    const m = await h.registerMachine(u.token, n);
    const requestId = await leaveStreamEarly(u.token, n);
    await h.services.recorder.drain();

    const before = (await h.call('GET', `/v1/requests/${requestId}`, { token: u.token })).body;
    expect(before).toMatchObject({ outcome: 'client_closed', usageReported: false, promptTokens: 0 });
    expectTotals(await totals(u.token, m.id), { requests: 1, promptTokens: 0, completionTokens: before.completionTokens });

    const res = await h.call('POST', `/v1/requests/${requestId}/usage`, {
      token: u.token,
      body: { promptTokens: 30, completionTokens: 7 },
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ requestId, promptTokens: 30, completionTokens: 7, totalTokens: 37, usageReported: true });
    expect(Date.parse(res.body.reportedAt)).toBeGreaterThan(0);
    expect((await h.call('GET', `/v1/requests/${requestId}`, { token: u.token })).body).toEqual(res.body);
    expectTotals(await totals(u.token, m.id), { requests: 1, promptTokens: 30, completionTokens: 7 });

    // A second report replaces the first; it is not added to it.
    const again = await h.call('POST', `/v1/requests/${requestId}/usage`, {
      token: u.token,
      body: { promptTokens: 31, completionTokens: 9 },
    });
    expect(again.status).toBe(200);
    expectTotals(await totals(u.token, m.id), { requests: 1, promptTokens: 31, completionTokens: 9 });

    // Repeating it changes nothing.
    const repeat = await h.call('POST', `/v1/requests/${requestId}/usage`, {
      token: u.token,
      body: { promptTokens: 31, completionTokens: 9 },
    });
    expect(repeat.status).toBe(200);
    expect(repeat.body.reportedAt).toBe(again.body.reportedAt);
    expectTotals(await totals(u.token, m.id), { requests: 1, promptTokens: 31, completionTokens: 9 });
  });

  it('keeps the counts the machine reported, but accepts the same counts', async () => {
    const u = await h.signup();
    const m = await h.registerMachine(u.token, await node({ promptTokens: 11 }));
    const res = await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat() });
    const requestId = res.headers.get('x-request-id')!;
    const usage = res.body.usage;

    const same = await h.call('POST', `/v1/requests/${requestId}/usage`, {
      token: u.token,
      body: { promptTokens: usage.prompt_tokens, completionTokens: usage.completion_tokens },
    });
    expect(same.status).toBe(200);
    expect(same.body.reportedAt).toBeUndefined();

    const different = await h.call('POST', `/v1/requests/${requestId}/usage`, {
      token: u.token,
      body: { promptTokens: 99, completionTokens: 99 },
    });
    expect(different.status).toBe(409);
    expect(different.body.error.code).toBe('usage_already_reported');
    expect(different.body.error.message).toContain(`${usage.prompt_tokens} prompt`);
    expectTotals(await totals(u.token, m.id), {
      requests: 1,
      promptTokens: usage.prompt_tokens,
      completionTokens: usage.completion_tokens,
    });
  });

  it('can be called with an API key, and validates the counts', async () => {
    const u = await h.signup();
    const n = await node({ tokens: Array.from({ length: 50 }, (_, i) => `t${i} `), tokenDelayMs: 40 });
    await h.registerMachine(u.token, n);
    const requestId = await leaveStreamEarly(u.token, n);
    const apiKey = (await h.call('POST', '/v1/account/api-keys', { token: u.token, body: { name: 'reporter' } })).body.key;
    const report = (body: unknown) => h.call('POST', `/v1/requests/${requestId}/usage`, { token: apiKey, body });

    for (const bad of [
      {},
      { promptTokens: 1 },
      { promptTokens: -1, completionTokens: 1 },
      { promptTokens: 1.5, completionTokens: 1 },
      { promptTokens: '1', completionTokens: 1 },
      { promptTokens: 1, completionTokens: 10_000_001 },
    ]) {
      expect((await report(bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await report({ promptTokens: 5, completionTokens: 6 })).status).toBe(200);
  });

  it('counts concurrent reports once, whichever lands last', async () => {
    const u = await h.signup();
    const m = await h.registerMachine(u.token, await node());
    // An estimated record, still being written when the reports arrive.
    const requestId = newId('req');
    h.services.recorder.record({
      requestId,
      accountId: u.account.id,
      machineId: m.id,
      route: 'chat.completions',
      stream: true,
      source: 'api',
      billable: true,
      outcome: 'client_closed',
      httpStatus: 499,
      promptTokens: 0,
      completionTokens: 5,
      usageReported: false,
      startedAt: Date.now(),
      durationMs: 100,
    });

    const results = await Promise.all(
      [1, 2, 3, 4, 5].map((i) =>
        h.call('POST', `/v1/requests/${requestId}/usage`, { token: u.token, body: { promptTokens: i * 10, completionTokens: i } }),
      ),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    const final = (await h.call('GET', `/v1/requests/${requestId}`, { token: u.token })).body;
    expect(final.completionTokens * 10).toBe(final.promptTokens);
    expectTotals(await totals(u.token, m.id), {
      requests: 1,
      promptTokens: final.promptTokens,
      completionTokens: final.completionTokens,
    });
  });

  it('works for requests of deleted machines, and the lookups go with the account', async () => {
    const u = await h.signup();
    const n = await node({ tokens: Array.from({ length: 50 }, (_, i) => `t${i} `), tokenDelayMs: 40 });
    const m = await h.registerMachine(u.token, n);
    const requestId = await leaveStreamEarly(u.token, n);
    await h.services.recorder.drain();
    expect((await h.call('DELETE', `/v1/machines/${m.id}`, { token: u.token })).status).toBe(204);

    const res = await h.call('POST', `/v1/requests/${requestId}/usage`, {
      token: u.token,
      body: { promptTokens: 3, completionTokens: 4 },
    });
    expect(res.status).toBe(200);
    expect((await h.call('GET', `/v1/machines/${m.id}/usage`, { token: u.token })).body.totals.totalTokens).toBe(7);

    const lookup = () =>
      h.dynamo.db.doc.send(new GetCommand({ TableName: h.dynamo.db.table, Key: key.request(requestId), ConsistentRead: true }));
    expect((await lookup()).Item).toBeDefined();
    expect((await h.call('DELETE', '/v1/account', { token: u.token, body: { password: u.password } })).status).toBe(204);
    expect((await lookup()).Item).toBeUndefined();
  });
});
