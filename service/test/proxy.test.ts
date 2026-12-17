import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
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

const chat = (content = 'hi', extra: Record<string, unknown> = {}) => ({
  model: 'qwen2.5-0.5b',
  messages: [{ role: 'user', content }],
  ...extra,
});

async function usageOf(token: string, machineId: string) {
  await h.services.recorder.drain();
  return (await h.call('GET', `/v1/machines/${machineId}/usage`, { token })).body;
}

describe('machine registration', () => {
  it('registers a machine, checks it and discovers its model', async () => {
    const u = await h.signup();
    const n = await node({ model: 'llama3.2-1b' });
    const res = await h.call('POST', '/v1/machines', {
      token: u.token,
      body: { name: 'desk', endpoint: n.url, auth: { type: 'bearer', apiKey: n.opts.apiKey } },
    });
    expect(res.status).toBe(201);
    const m = res.body.machine;
    expect(m).toMatchObject({ name: 'desk', status: 'online', models: ['llama3.2-1b'], enabled: true, busy: false });
    expect(JSON.stringify(res.body)).not.toContain(n.opts.apiKey);
    expect(n.requests.at(-1)?.headers.authorization).toBe(`Bearer ${n.opts.apiKey}`);

    const listed = await h.call('GET', '/v1/machines', { token: u.token });
    expect(listed.body.data.map((x: { id: string }) => x.id)).toEqual([m.id]);
  });

  it('generates a machine key when none is given, shown once', async () => {
    const u = await h.signup();
    const n = await node({ apiKey: undefined });
    const res = await h.call('POST', '/v1/machines', {
      token: u.token,
      body: { name: 'gen', endpoint: n.url, auth: { type: 'bearer' } },
    });
    expect(res.status).toBe(201);
    expect(res.body.machineApiKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const got = await h.call('GET', `/v1/machines/${res.body.machine.id}`, { token: u.token });
    expect(JSON.stringify(got.body)).not.toContain(res.body.machineApiKey);
  });

  it('keeps an unreachable or misconfigured machine out of rotation and says why', async () => {
    const u = await h.signup();
    const n = await node();
    const wrongKey = await h.call('POST', '/v1/machines', {
      token: u.token,
      body: { name: 'bad-key', endpoint: n.url, auth: { type: 'bearer', apiKey: 'not-the-right-key-at-all' } },
    });
    expect(wrongKey.status).toBe(201);
    expect(wrongKey.body.machine.status).toBe('offline');
    expect(wrongKey.body.machine.health.lastError).toContain('rejected the credentials');

    const closed = await h.call('POST', '/v1/machines', {
      token: u.token,
      body: { name: 'gone', endpoint: 'http://127.0.0.1:1', auth: { type: 'bearer', apiKey: 'whatever-key-123456' } },
    });
    expect(closed.body.machine.status).toBe('offline');
    expect(closed.body.machine.health.lastError).toContain('connection refused');

    // Fixing the key brings it online.
    const fixed = await h.call('PATCH', `/v1/machines/${wrongKey.body.machine.id}`, {
      token: u.token,
      body: { auth: { type: 'bearer', apiKey: n.opts.apiKey } },
    });
    expect(fixed.status).toBe(200);
    expect(fixed.body.machine.status).toBe('online');
  });

  it('rejects bad endpoints and credentials', async () => {
    const u = await h.signup();
    const meta = await h.call('POST', '/v1/machines', {
      token: u.token,
      body: { name: 'x', endpoint: 'http://169.254.169.254', auth: { type: 'bearer', apiKey: 'whatever-key-123456' } },
    });
    expect(meta.status).toBe(400);
    const badPem = await h.call('POST', '/v1/machines', {
      token: u.token,
      body: { name: 'x', endpoint: 'https://example.com', auth: { type: 'mtls', clientCert: 'nope', clientKey: 'nope' } },
    });
    expect(badPem.status).toBe(400);
    expect(badPem.body.error.message).toContain('auth.clientCert');
  });

  it("hides other accounts' machines", async () => {
    const a = await h.signup();
    const b = await h.signup();
    const m = await h.registerMachine(a.token, await node());
    expect((await h.call('GET', `/v1/machines/${m.id}`, { token: b.token })).status).toBe(404);
    expect((await h.call('PATCH', `/v1/machines/${m.id}`, { token: b.token, body: { name: 'mine' } })).status).toBe(404);
    expect((await h.call('DELETE', `/v1/machines/${m.id}`, { token: b.token })).status).toBe(404);
    expect((await h.call('GET', `/v1/machines/${m.id}/usage`, { token: b.token })).status).toBe(404);
    expect((await h.call('GET', '/v1/machines', { token: b.token })).body.data).toEqual([]);
  });
});

describe('proxying', () => {
  it('forwards a chat completion and records its usage against the machine', async () => {
    const u = await h.signup();
    const n = await node({ promptTokens: 21, tokens: ['a', 'b', 'c'] });
    const m = await h.registerMachine(u.token, n);

    const res = await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat('hello') });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-ndexed-machine-id')).toBe(m.id);
    expect(res.body.choices[0].message.content).toBe('abc');
    expect(res.body.usage).toEqual({ prompt_tokens: 21, completion_tokens: 3, total_tokens: 24 });
    const sent = n.requests.find((r) => r.path === '/v1/chat/completions')!;
    // With the account's memory (memory.test.ts).
    expect(sent.body).toEqual({ ...chat('hello'), memory: { facts: [], learn: true } });
    expect(sent.headers.authorization).toBe(`Bearer ${n.opts.apiKey}`);

    const usage = await usageOf(u.token, m.id);
    expect(usage.totals).toMatchObject({ requests: 1, errors: 0, promptTokens: 21, completionTokens: 3, totalTokens: 24 });
    expect(usage.buckets).toHaveLength(1);

    const hourly = (await h.call('GET', `/v1/machines/${m.id}/usage?granularity=hour`, { token: u.token })).body;
    expect(hourly.totals.totalTokens).toBe(24);
    expect(hourly.buckets[0].period).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}$/);

    const reqs = (await h.call('GET', `/v1/machines/${m.id}/requests`, { token: u.token })).body;
    expect(reqs.data).toHaveLength(1);
    expect(reqs.data[0]).toMatchObject({
      route: 'chat.completions',
      outcome: 'completed',
      httpStatus: 200,
      promptTokens: 21,
      completionTokens: 3,
      usageReported: true,
      model: 'qwen2.5-0.5b',
    });

    const machine = (await h.call('GET', `/v1/machines/${m.id}`, { token: u.token })).body;
    expect(machine.usage).toMatchObject({ requests: 1, promptTokens: 21, completionTokens: 3, totalTokens: 24 });
    expect(machine.busy).toBe(false);
  });

  it('works with an API key and the legacy completions endpoint', async () => {
    const u = await h.signup();
    await h.registerMachine(u.token, await node());
    const key = (await h.call('POST', '/v1/account/api-keys', { token: u.token, body: { name: 'sdk' } })).body.key;
    const res = await h.call('POST', '/v1/completions', { token: key, body: { model: 'qwen2.5-0.5b', prompt: 'Once upon' } });
    expect(res.status).toBe(200);
    expect(res.body.choices[0].text).toBe('Hello, world!');
  });

  it('streams, asks the machine for usage, and hides the usage chunk the client did not ask for', async () => {
    const u = await h.signup();
    const n = await node({ tokens: ['one', ' two', ' three'], promptTokens: 5 });
    const m = await h.registerMachine(u.token, n);

    const res = await fetch(`${h.base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${u.token}` },
      body: JSON.stringify(chat('count', { stream: true })),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const events = await readEvents(res);
    expect(events.at(-1)).toBe('[DONE]');
    const chunks = events.slice(0, -1).map((e) => JSON.parse(e));
    expect(chunks.every((c) => c.choices.length > 0)).toBe(true);
    expect(chunks.map((c) => c.choices[0].delta.content ?? '').join('')).toBe('one two three');
    const sent = n.requests.find((r) => r.path === '/v1/chat/completions')!;
    expect(sent.body?.stream_options).toEqual({ include_usage: true });

    const usage = await usageOf(u.token, m.id);
    expect(usage.totals).toMatchObject({ requests: 1, promptTokens: 5, completionTokens: 3 });
  });

  it('passes the usage chunk through when the client asked for it', async () => {
    const u = await h.signup();
    await h.registerMachine(u.token, await node());
    const res = await fetch(`${h.base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${u.token}` },
      body: JSON.stringify(chat('x', { stream: true, stream_options: { include_usage: true } })),
    });
    const events = await readEvents(res);
    const last = JSON.parse(events.at(-2)!);
    expect(last.choices).toEqual([]);
    expect(last.usage.total_tokens).toBe(15);
  });

  it('relays machine errors as they are, and counts them', async () => {
    const u = await h.signup();
    const m = await h.registerMachine(u.token, await node());
    const res = await h.call('POST', '/v1/chat/completions', { token: u.token, body: { model: 'qwen2.5-0.5b' } });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toBe('messages is required');
    const usage = await usageOf(u.token, m.id);
    expect(usage.totals).toMatchObject({ requests: 1, errors: 1, totalTokens: 0 });
    const reqs = (await h.call('GET', `/v1/machines/${m.id}/requests`, { token: u.token })).body.data;
    expect(reqs[0]).toMatchObject({ outcome: 'upstream_error', httpStatus: 400 });
    // The machine is free again.
    expect((await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat() })).status).toBe(200);
  });
});

describe('scheduling', () => {
  it('gives each machine one request at a time and queues the rest', async () => {
    const u = await h.signup();
    const a = await node({ delayMs: 300 });
    const b = await node({ delayMs: 300 });
    await h.registerMachine(u.token, a);
    await h.registerMachine(u.token, b);

    const started = Date.now();
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) => h.call('POST', '/v1/chat/completions', { token: u.token, body: chat(`q${i}`) })),
    );
    const elapsed = Date.now() - started;
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(a.maxActive).toBe(1);
    expect(b.maxActive).toBe(1);
    expect(a.completed + b.completed).toBe(5);
    expect(a.completed).toBeGreaterThanOrEqual(2);
    expect(b.completed).toBeGreaterThanOrEqual(2);
    // Five 300 ms requests on two machines take at least three rounds.
    expect(elapsed).toBeGreaterThanOrEqual(850);
  });

  it('answers 503 when every machine stays busy past the queue timeout', async () => {
    const short = await startHarness({ queueTimeoutMs: 300 });
    try {
      const u = await short.signup();
      const n = await node({ delayMs: 1_000 });
      await short.registerMachine(u.token, n);
      const [first, second] = await Promise.all([
        short.call('POST', '/v1/chat/completions', { token: u.token, body: chat() }),
        new Promise((r) => setTimeout(r, 100)).then(() =>
          short.call('POST', '/v1/chat/completions', { token: u.token, body: chat() }),
        ),
      ]);
      expect(first.status).toBe(200);
      expect(second.status).toBe(503);
      expect(second.body.error.code).toBe('machines_busy');
      expect(second.headers.get('retry-after')).toBe('1');
      await short.services.recorder.drain();
    } finally {
      await short.close();
    }
  });

  it('routes by model and explains unknown models', async () => {
    const u = await h.signup();
    const small = await node({ model: 'smollm2-360m' });
    const big = await node({ model: 'llama3.2-3b' });
    const ms = await h.registerMachine(u.token, small);
    const mb = await h.registerMachine(u.token, big);

    const r1 = await h.call('POST', '/v1/chat/completions', { token: u.token, body: { ...chat(), model: 'llama3.2-3b' } });
    expect(r1.headers.get('x-ndexed-machine-id')).toBe(mb.id);
    const r2 = await h.call('POST', '/v1/chat/completions', { token: u.token, body: { ...chat(), model: 'smollm2-360m' } });
    expect(r2.headers.get('x-ndexed-machine-id')).toBe(ms.id);

    const missing = await h.call('POST', '/v1/chat/completions', { token: u.token, body: { ...chat(), model: 'gpt-9' } });
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('model_not_found');
    expect(missing.body.error.message).toContain('llama3.2-3b, smollm2-360m');

    // "auto" (or no model) takes any machine.
    const any = await h.call('POST', '/v1/chat/completions', { token: u.token, body: { ...chat(), model: 'auto' } });
    expect(any.status).toBe(200);

    const models = await h.call('GET', '/v1/models', { token: u.token });
    expect(models.body.data.map((m: { id: string }) => m.id)).toEqual(['llama3.2-3b', 'smollm2-360m']);
  });

  it("never sends one account's requests to another account's machines that do not serve the network", async () => {
    const a = await h.signup();
    const b = await h.signup();
    const n = await node();
    await h.registerMachine(a.token, n);
    const res = await h.call('POST', '/v1/chat/completions', { token: b.token, body: chat() });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('no_machines');
    expect(n.requests.filter((r) => r.method === 'POST')).toHaveLength(0);
  });

  it('fails over when a machine is down, and takes it out of rotation', async () => {
    const u = await h.signup();
    const dead = await node();
    const alive = await node();
    const md = await h.registerMachine(u.token, dead);
    const ma = await h.registerMachine(u.token, alive);
    await dead.stop();
    // Make the dead machine the scheduler's first choice.
    await h.services.machines.update(u.account.id, ma.id, { set: { lastLeasedAt: Date.now() } });

    const res = await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat() });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-ndexed-machine-id')).toBe(ma.id);
    const deadNow = (await h.call('GET', `/v1/machines/${md.id}`, { token: u.token })).body;
    expect(deadNow.status).toBe('offline');
    expect(deadNow.health.lastError).toContain('connection refused');
    expect(deadNow.busy).toBe(false);
  });

  it('tries another machine when one is busy with outside requests', async () => {
    const u = await h.signup();
    const busy = await node({ busy: true });
    const free = await node();
    const mb = await h.registerMachine(u.token, busy);
    const mf = await h.registerMachine(u.token, free);
    await h.services.machines.update(u.account.id, mf.id, { set: { lastLeasedAt: Date.now() } });

    const res = await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat() });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-ndexed-machine-id')).toBe(mf.id);
    // Busy is not broken: the machine stays online.
    expect((await h.call('GET', `/v1/machines/${mb.id}`, { token: u.token })).body.status).toBe('online');
  });

  it('answers 503, not 502, when the only machine is busy with outside requests', async () => {
    const u = await h.signup();
    await h.registerMachine(u.token, await node({ busy: true }));
    const res = await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat() });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('machines_busy');
    expect(res.headers.get('retry-after')).toBe('5');
  });

  it('does not blame the machine when its credentials cannot be decrypted', async () => {
    const u = await h.signup();
    const n = await node();
    const m = await h.registerMachine(u.token, n);
    await h.services.machines.update(u.account.id, m.id, { set: { encryptedSecret: 'local:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' } });
    h.services.upstream.forget(m.id);
    const res = await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat() });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('credentials_unavailable');
    const after = (await h.call('GET', `/v1/machines/${m.id}`, { token: u.token })).body;
    expect(after.status).toBe('online');
    expect(after.busy).toBe(false);
    expect(n.requests.filter((r) => r.method === 'POST')).toHaveLength(0);
  });

  it('answers 502 when the only machine fails', async () => {
    const u = await h.signup();
    const n = await node();
    await h.registerMachine(u.token, n);
    await n.stop();
    const res = await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat() });
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('machine_failed');
    expect(res.body.error.message).toContain('connection refused');
  });

  it('skips disabled machines', async () => {
    const u = await h.signup();
    const m = await h.registerMachine(u.token, await node());
    const off = await h.call('PATCH', `/v1/machines/${m.id}`, { token: u.token, body: { enabled: false } });
    expect(off.body.machine.enabled).toBe(false);
    expect((await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat() })).status).toBe(503);
    await h.call('PATCH', `/v1/machines/${m.id}`, { token: u.token, body: { enabled: true } });
    expect((await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat() })).status).toBe(200);
  });

  it('takes over a machine whose lease expired (its task died)', async () => {
    const u = await h.signup();
    const m = await h.registerMachine(u.token, await node());
    // A lease from a task that no longer exists, already expired.
    await h.services.machines.update(u.account.id, m.id, { set: { leaseId: 'lease_dead', leaseExpiresAt: Date.now() - 1 } });
    const res = await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat() });
    expect(res.status).toBe(200);
  });

  it('frees the machine when the client disconnects mid-stream', async () => {
    const u = await h.signup();
    const n = await node({ tokens: Array.from({ length: 50 }, (_, i) => `t${i} `), tokenDelayMs: 40 });
    const m = await h.registerMachine(u.token, n);
    const ctrl = new AbortController();
    const res = await fetch(`${h.base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${u.token}` },
      body: JSON.stringify(chat('long', { stream: true })),
      signal: ctrl.signal,
    });
    const reader = res.body!.getReader();
    await reader.read();
    await reader.read();
    ctrl.abort();

    await eventually(async () => n.aborted === 1);
    await eventually(async () => !(await h.call('GET', `/v1/machines/${m.id}`, { token: u.token })).body.busy);
    await h.services.recorder.drain();
    const reqs = (await h.call('GET', `/v1/machines/${m.id}/requests`, { token: u.token })).body.data;
    expect(reqs[0]).toMatchObject({ outcome: 'client_closed', usageReported: false });
    expect(reqs[0].completionTokens).toBeGreaterThan(0);
    // The machine takes the next request.
    expect((await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat() })).status).toBe(200);
  });
});

describe('usage', () => {
  it('reports account-wide usage, including deleted machines', async () => {
    const u = await h.signup();
    const m1 = await h.registerMachine(u.token, await node({ promptTokens: 10, tokens: ['x'] }));
    for (let i = 0; i < 3; i++) await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat() });
    await h.services.recorder.drain();
    expect((await h.call('DELETE', `/v1/machines/${m1.id}`, { token: u.token })).status).toBe(204);
    expect((await h.call('GET', `/v1/machines/${m1.id}`, { token: u.token })).status).toBe(404);

    const m2 = await h.registerMachine(u.token, await node({ promptTokens: 1, tokens: ['y', 'z'] }));
    await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat() });
    await h.services.recorder.drain();

    const usage = (await h.call('GET', '/v1/usage', { token: u.token })).body;
    expect(usage.totals).toMatchObject({ requests: 4, promptTokens: 31, completionTokens: 5, totalTokens: 36 });
    const byId = Object.fromEntries(usage.machines.map((x: { machineId: string }) => [x.machineId, x]));
    expect(byId[m1.id]).toMatchObject({ status: 'deleted', requests: 3, totalTokens: 33 });
    expect(byId[m2.id]).toMatchObject({ status: 'online', requests: 1, totalTokens: 3 });
    // A deleted machine's history stays readable.
    expect((await h.call('GET', `/v1/machines/${m1.id}/usage`, { token: u.token })).body.totals.requests).toBe(3);
  });

  it('pages through request records', async () => {
    const u = await h.signup();
    const m = await h.registerMachine(u.token, await node());
    for (let i = 0; i < 5; i++) await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat() });
    await h.services.recorder.drain();
    const p1 = (await h.call('GET', `/v1/machines/${m.id}/requests?limit=3`, { token: u.token })).body;
    expect(p1.data).toHaveLength(3);
    expect(p1.nextCursor).toBeTruthy();
    const p2 = (await h.call('GET', `/v1/machines/${m.id}/requests?limit=3&cursor=${p1.nextCursor}`, { token: u.token })).body;
    expect(p2.data).toHaveLength(2);
    const ids = [...p1.data, ...p2.data].map((r: { requestId: string }) => r.requestId);
    expect(new Set(ids).size).toBe(5);
  });

  it('validates date ranges', async () => {
    const u = await h.signup();
    const m = await h.registerMachine(u.token, await node());
    const bad = await h.call('GET', `/v1/machines/${m.id}/usage?from=2026-13-40`, { token: u.token });
    expect(bad.status).toBe(400);
    const tooLong = await h.call('GET', `/v1/machines/${m.id}/usage?granularity=hour&from=2026-01-01&to=2026-06-01`, {
      token: u.token,
    });
    expect(tooLong.status).toBe(400);
  });
});
