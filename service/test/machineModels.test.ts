// PUT /v1/machines/{id}/models: a machine says which models it runs. What it
// publishes is stored and shown, but requests follow what the control plane
// finds on the machine, so publishing also checks the machine at once.

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { FakeNode } from './support/fakeNode.js';
import { type Harness, startHarness } from './support/harness.js';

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

/** An account with one online machine, and an API key as the machine would hold. */
async function setup(model = 'qwen2.5-0.5b') {
  const u = await h.signup();
  const n = await node({ model });
  const m = await h.registerMachine(u.token, n);
  const key = await h.call('POST', '/v1/account/api-keys', { token: u.token, body: { name: 'machine' } });
  return { u, n, m, apiKey: key.body.key as string };
}

const publish = (token: string, id: string, body: unknown) => h.call('PUT', `/v1/machines/${id}/models`, { token, body });
const chat = (model: string) => ({ model, messages: [{ role: 'user', content: 'hi' }] });

describe('publishing models', () => {
  it('stores what the machine publishes, with its details, and confirms what it serves', async () => {
    const { m, n, apiKey } = await setup();
    expect(m.published).toBeNull();
    const checksBefore = n.requests.filter((r) => r.path === '/v1/models').length;

    const res = await publish(apiKey, m.id, {
      models: [{ id: 'qwen2.5-0.5b', parameters: 494032768, contextLength: 32768, quantization: 'Q8_0' }],
    });
    expect(res.status).toBe(200);
    expect(res.body.models).toEqual(['qwen2.5-0.5b']);
    expect(res.body.published.models).toEqual([
      { id: 'qwen2.5-0.5b', parameters: 494032768, contextLength: 32768, quantization: 'Q8_0', confirmed: true },
    ]);
    expect(Date.parse(res.body.published.publishedAt)).toBeGreaterThan(Date.now() - 60_000);
    // It checked the machine at once.
    expect(n.requests.filter((r) => r.path === '/v1/models').length).toBe(checksBefore + 1);

    // Optional details come back as null; the machine view shows the same.
    await publish(apiKey, m.id, { models: [{ id: 'qwen2.5-0.5b' }] });
    const got = await h.call('GET', `/v1/machines/${m.id}`, { token: apiKey });
    expect(got.body.published.models).toEqual([
      { id: 'qwen2.5-0.5b', parameters: null, contextLength: null, quantization: null, confirmed: true },
    ]);
  });

  it('never routes by what is published: a model the machine does not serve stays unconfirmed', async () => {
    const { u, m, apiKey } = await setup('smollm2-360m');
    const res = await publish(apiKey, m.id, {
      models: [{ id: 'smollm2-360m' }, { id: 'llama3.1-70b', parameters: 70_553_706_496 }],
    });
    expect(res.status).toBe(200);
    expect(res.body.models).toEqual(['smollm2-360m']);
    expect(res.body.published.models.map((p: { id: string; confirmed: boolean }) => [p.id, p.confirmed])).toEqual([
      ['smollm2-360m', true],
      ['llama3.1-70b', false],
    ]);

    const claimed = await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat('llama3.1-70b') });
    expect(claimed.status).toBe(404);
    expect(claimed.body.error.code).toBe('model_not_found');
    const listed = await h.call('GET', '/v1/models', { token: u.token });
    expect(listed.body.data.map((x: { id: string }) => x.id)).toEqual(['smollm2-360m']);
  });

  it('routes the new model at once when a machine switches models and publishes', async () => {
    const { u, n, m, apiKey } = await setup('llama3.2-1b');
    n.opts.model = 'llama3.2-3b'; // n-dexed restarted with another model

    // Until it publishes (or its next check), the control plane still has the old model.
    const before = await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat('llama3.2-3b') });
    expect(before.status).toBe(404);

    const res = await publish(apiKey, m.id, { models: [{ id: 'llama3.2-3b' }] });
    expect(res.body.models).toEqual(['llama3.2-3b']);
    expect(res.body.published.models[0].confirmed).toBe(true);
    const after = await h.call('POST', '/v1/chat/completions', { token: u.token, body: chat('llama3.2-3b') });
    expect(after.status).toBe(200);
    expect(after.headers.get('x-ndexed-machine-id')).toBe(m.id);
  });

  it('replaces the list each time, and accepts an empty one', async () => {
    const { m, apiKey } = await setup();
    await publish(apiKey, m.id, { models: [{ id: 'qwen2.5-0.5b' }, { id: 'other' }] });
    const empty = await publish(apiKey, m.id, { models: [] });
    expect(empty.status).toBe(200);
    expect(empty.body.published.models).toEqual([]);
    // What it serves is still what the check finds.
    expect(empty.body.models).toEqual(['qwen2.5-0.5b']);
  });

  it('keeps the published list through health checks and a change of endpoint', async () => {
    const { u, n, m, apiKey } = await setup();
    await publish(apiKey, m.id, { models: [{ id: 'qwen2.5-0.5b', parameters: 494032768 }] });

    const checked = await h.call('POST', `/v1/machines/${m.id}/check`, { token: u.token });
    expect(checked.body.published.models[0]).toMatchObject({ id: 'qwen2.5-0.5b', parameters: 494032768, confirmed: true });

    const moved = await h.call('PATCH', `/v1/machines/${m.id}`, { token: u.token, body: { endpoint: n.url.replace('127.0.0.1', 'localhost') } });
    expect(moved.status).toBe(200);
    expect(moved.body.machine.published.models[0]).toMatchObject({ id: 'qwen2.5-0.5b', parameters: 494032768 });
  });

  it('stores the list even when the check fails, and says why', async () => {
    const { m, n, apiKey } = await setup();
    await n.stop();
    const res = await publish(apiKey, m.id, { models: [{ id: 'qwen2.5-0.5b' }] });
    expect(res.status).toBe(200);
    expect(res.body.health.lastError).toContain('connection refused');
    expect(res.body.health.consecutiveFailures).toBe(1);
    expect(res.body.published.models.map((p: { id: string }) => p.id)).toEqual(['qwen2.5-0.5b']);
  });

  it('rejects invalid lists', async () => {
    const { m, apiKey } = await setup();
    const bad = async (body: unknown) => {
      const res = await publish(apiKey, m.id, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      return res.body.error.message as string;
    };
    expect(await bad({})).toContain('models');
    expect(await bad({ models: [{}] })).toContain('models.0.id');
    expect(await bad({ models: [{ id: '  ' }] })).toContain('models.0.id');
    expect(await bad({ models: [{ id: 'a' }, { id: 'b' }, { id: 'a' }] })).toBe('models.2.id: "a" is listed twice');
    expect(await bad({ models: [{ id: 'a', parameters: 1.5 }] })).toContain('models.0.parameters');
    expect(await bad({ models: [{ id: 'a', parameters: 0 }] })).toContain('models.0.parameters');
    expect(await bad({ models: [{ id: 'a', contextLength: -1 }] })).toContain('models.0.contextLength');
    expect(await bad({ models: [{ id: 'a', quantization: 'x'.repeat(33) }] })).toContain('models.0.quantization');
    expect(await bad({ models: Array.from({ length: 17 }, (_, i) => ({ id: `m${i}` })) })).toContain('models');
    expect(await bad({ models: [{ id: 'x'.repeat(257) }] })).toContain('models.0.id');

    // Nothing was stored.
    const got = await h.call('GET', `/v1/machines/${m.id}`, { token: apiKey });
    expect(got.body.published).toBeNull();
  });

  it("needs credentials, and hides other accounts' and deleted machines", async () => {
    const { u, m } = await setup();
    const body = { models: [{ id: 'qwen2.5-0.5b' }] };
    expect((await h.call('PUT', `/v1/machines/${m.id}/models`, { body })).status).toBe(401);

    const other = await h.signup();
    const theirs = await publish(other.token, m.id, body);
    expect(theirs.status).toBe(404);
    expect(theirs.body.error.code).toBe('not_found');
    expect((await publish(u.token, 'mach_missing', body)).status).toBe(404);

    await h.call('DELETE', `/v1/machines/${m.id}`, { token: u.token });
    expect((await publish(u.token, m.id, body)).status).toBe(404);
  });
});
