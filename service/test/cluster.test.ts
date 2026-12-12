// Several tasks of the service share one table. A machine must still serve
// only one request at a time, whichever task each request reaches, and each
// due health check must run once.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeNode } from './support/fakeNode.js';
import { type Harness, eventually, startHarness } from './support/harness.js';

let a: Harness;
let b: Harness;
beforeAll(async () => {
  a = await startHarness({ healthCheckIntervalMs: 50 });
  b = await startHarness({ healthCheckIntervalMs: 50 }, { dynamo: a.dynamo, config: a.config });
});
afterAll(async () => {
  await b.close();
  await a.close();
});

const chat = { model: 'qwen2.5-0.5b', messages: [{ role: 'user', content: 'hi' }] };

describe('several tasks', () => {
  it('a session from one task works on another', async () => {
    const u = await a.signup();
    expect((await b.call('GET', '/v1/account', { token: u.token })).status).toBe(200);
  });

  it('never runs two requests on one machine at once, across tasks', async () => {
    const u = await a.signup();
    const n1 = await FakeNode.start({ delayMs: 150 });
    const n2 = await FakeNode.start({ delayMs: 150 });
    try {
      await a.registerMachine(u.token, n1);
      await b.registerMachine(u.token, n2);
      const results = await Promise.all(
        Array.from({ length: 8 }, (_, i) => (i % 2 ? a : b).call('POST', '/v1/chat/completions', { token: u.token, body: chat })),
      );
      expect(results.every((r) => r.status === 200)).toBe(true);
      expect(n1.maxActive).toBe(1);
      expect(n2.maxActive).toBe(1);
      expect(n1.completed + n2.completed).toBe(8);
      await a.services.recorder.drain();
      await b.services.recorder.drain();
      const usage = (await a.call('GET', '/v1/usage', { token: u.token })).body;
      expect(usage.totals.requests).toBe(8);
    } finally {
      await n1.close();
      await n2.close();
    }
  });

  it('runs each due health check once, and tracks machines going down and coming back', async () => {
    const u = await a.signup();
    const n = await FakeNode.start();
    try {
      const m = await a.registerMachine(u.token, n);
      const probes = () => n.requests.filter((r) => r.path === '/v1/models').length;
      const before = probes();

      await new Promise((r) => setTimeout(r, 60)); // let the next check fall due
      await Promise.all([a.services.health.runDue(), b.services.health.runDue()]);
      expect(probes()).toBe(before + 1);

      // Down: the first failure keeps it online (one blip is tolerated), the second takes it out.
      await n.stop();
      const status = async () => (await a.call('GET', `/v1/machines/${m.id}`, { token: u.token })).body;
      await eventually(async () => {
        await Promise.all([a.services.health.runDue(), b.services.health.runDue()]);
        return (await status()).status === 'offline';
      });
      const down = await status();
      expect(down.health.lastError).toContain('connection refused');
      expect(down.health.consecutiveFailures).toBeGreaterThanOrEqual(2);
      expect((await a.call('POST', '/v1/chat/completions', { token: u.token, body: chat })).status).toBe(503);

      // Back up: the next check restores it.
      await n.restart();
      await eventually(async () => {
        await Promise.all([a.services.health.runDue(), b.services.health.runDue()]);
        return (await status()).status === 'online';
      });
      expect((await status()).health.lastError).toBeNull();
      expect((await a.call('POST', '/v1/chat/completions', { token: u.token, body: chat })).status).toBe(200);
    } finally {
      await n.close().catch(() => undefined);
    }
  });

  it('checks a machine on demand', async () => {
    const u = await a.signup();
    const n = await FakeNode.start({ model: 'tinyllama' });
    try {
      const m = await a.registerMachine(u.token, n);
      n.opts.model = 'qwen3-0.6b'; // the owner restarted n-dexed with another model
      const res = await b.call('POST', `/v1/machines/${m.id}/check`, { token: u.token });
      expect(res.body.models).toEqual(['qwen3-0.6b']);
    } finally {
      await n.close();
    }
  });
});
