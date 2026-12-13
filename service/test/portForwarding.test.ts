// Network details from `n-dexed install`, and telling a machine that could
// not be connected to at all (the usual sign of missing port forwarding)
// from one that answered wrongly.

import { createServer, type Server } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { FakeNode } from './support/fakeNode.js';
import { type Harness, startHarness } from './support/harness.js';
import { sampleNetwork } from './support/network.js';

let h: Harness;
const nodes: FakeNode[] = [];
const servers: Server[] = [];
async function node(opts: Parameters<typeof FakeNode.start>[0] = {}) {
  const n = await FakeNode.start({ apiKey: 'node-secret-key-0123456789', ...opts });
  nodes.push(n);
  return n;
}

/** A server that accepts connections and never answers. */
async function silent(): Promise<string> {
  const s = createServer(() => undefined);
  servers.push(s);
  await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve));
  const addr = s.address();
  if (!addr || typeof addr === 'string') throw new Error('no address');
  return `http://127.0.0.1:${addr.port}`;
}

beforeAll(async () => {
  h = await startHarness({ healthCheckTimeoutMs: 500 });
});
afterEach(async () => {
  await Promise.all(nodes.splice(0).map((n) => n.close().catch(() => undefined)));
  for (const s of servers.splice(0)) s.close();
});
afterAll(async () => {
  await h.close();
});

const closedPort = 'http://127.0.0.1:1';
const auth = { type: 'bearer', apiKey: 'whatever-key-123456' };

describe('network details', () => {
  it('are stored at registration and shown with the machine', async () => {
    const u = await h.signup();
    const n = await node();
    const before = Date.now();
    const res = await h.call('POST', '/v1/machines', {
      token: u.token,
      body: { name: 'home', endpoint: n.url, auth: { type: 'bearer', apiKey: n.opts.apiKey }, network: sampleNetwork() },
    });
    expect(res.status).toBe(201);
    const net = res.body.machine.network;
    expect(net).toMatchObject({ situation: 'double_nat', localAddress: '192.168.1.20', port: 9001, publicAddress: '203.0.113.7' });
    expect(Date.parse(net.reportedAt)).toBeGreaterThanOrEqual(before - 1000);
    expect(net.routers).toHaveLength(2);
    // Absent fields read as null or empty, never missing.
    expect(net.routers[0]).toMatchObject({ forwarding: 'automatic', methods: ['UPnP'], steps: [], note: null });
    expect(net.routers[1]).toMatchObject({
      forwarding: 'manual',
      methods: [],
      forwardTo: { address: '10.0.0.2', port: 9001 },
      steps: sampleNetwork().routers[1]!.steps,
    });
    expect(net.explanation).toHaveLength(1);

    const got = await h.call('GET', `/v1/machines/${res.body.machine.id}`, { token: u.token });
    expect(got.body.network).toEqual(net);
  });

  it('are null for a machine that sent none', async () => {
    const u = await h.signup();
    const m = await h.registerMachine(u.token, await node());
    expect(m.network).toBeNull();
    expect(m.health.couldNotConnect).toBe(false);
  });

  it('are replaced or removed by an update, which checks the machine again', async () => {
    const u = await h.signup();
    const n = await node();
    const m = await h.registerMachine(u.token, n);
    const checks = n.requests.length;

    const net = { ...sampleNetwork(), situation: 'behind_router', routers: [sampleNetwork().routers[0]], explanation: undefined };
    const set = await h.call('PATCH', `/v1/machines/${m.id}`, { token: u.token, body: { network: net } });
    expect(set.status).toBe(200);
    expect(set.body.machine.network).toMatchObject({ situation: 'behind_router', explanation: [] });
    expect(set.body.machine.network.routers).toHaveLength(1);
    expect(n.requests.length).toBeGreaterThan(checks);

    // Changing something else leaves them alone.
    const renamed = await h.call('PATCH', `/v1/machines/${m.id}`, { token: u.token, body: { name: 'den' } });
    expect(renamed.body.machine.network).toEqual(set.body.machine.network);

    const cleared = await h.call('PATCH', `/v1/machines/${m.id}`, { token: u.token, body: { network: null } });
    expect(cleared.status).toBe(200);
    expect(cleared.body.machine.network).toBeNull();
  });

  it('are removed along with disabling, in one update', async () => {
    const u = await h.signup();
    const m = await h.registerMachine(u.token, await node(), { network: sampleNetwork() });
    const res = await h.call('PATCH', `/v1/machines/${m.id}`, { token: u.token, body: { enabled: false, network: null } });
    expect(res.status).toBe(200);
    expect(res.body.machine).toMatchObject({ enabled: false, network: null });
  });

  it('are checked', async () => {
    const u = await h.signup();
    const register = (network: unknown) =>
      h.call('POST', '/v1/machines', { token: u.token, body: { name: 'x', endpoint: closedPort, auth, network } });
    const bad = (change: (n: ReturnType<typeof sampleNetwork>) => void) => {
      const n = sampleNetwork();
      change(n);
      return register(n);
    };
    expect((await bad((n) => (n.localAddress = 'my-laptop'))).status).toBe(400);
    expect((await bad((n) => (n.situation = 'unknown'))).status).toBe(400);
    expect((await bad((n) => (n.port = 70000))).status).toBe(400);
    expect((await bad((n) => (n.routers[0]!.adminUrl = 'javascript:alert(1)'))).status).toBe(400);
    expect((await bad((n) => (n.routers[0]!.vendor = 'Not An Id'))).status).toBe(400);
    expect((await bad((n) => n.routers.push(n.routers[0]!, n.routers[0]!))).status).toBe(400);
    expect((await bad((n) => (n.routers[1]!.steps = Array(13).fill('step')))).status).toBe(400);
    expect((await bad((n) => (n.routers[1]!.steps = ['x'.repeat(1001)]))).status).toBe(400);
    const res = await bad((n) => (n.routers[0]!.forwarding = 'sometimes'));
    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain('forwarding');

    // Fields it does not know are dropped, not stored.
    const extra = await register({ ...sampleNetwork(), password: 'hunter2', routers: [{ ...sampleNetwork().routers[0], mac: 'aa:bb' }] });
    expect(extra.status).toBe(201);
    expect(JSON.stringify(extra.body)).not.toContain('hunter2');
    expect(JSON.stringify(extra.body)).not.toContain('aa:bb');
  });

  it("are not shown to other accounts", async () => {
    const a = await h.signup();
    const b = await h.signup();
    const m = await h.registerMachine(a.token, await node(), { network: sampleNetwork() });
    expect((await h.call('GET', `/v1/machines/${m.id}`, { token: b.token })).status).toBe(404);
    expect(JSON.stringify((await h.call('GET', '/v1/machines', { token: b.token })).body)).not.toContain('192.168.1.20');
  });
});

describe('could not connect', () => {
  it('is set when the connection is refused, and cleared by a check that passes', async () => {
    const u = await h.signup();
    const res = await h.call('POST', '/v1/machines', { token: u.token, body: { name: 'shut', endpoint: closedPort, auth } });
    expect(res.body.machine.status).toBe('offline');
    expect(res.body.machine.health).toMatchObject({ couldNotConnect: true, lastError: expect.stringContaining('refused') });

    const n = await node();
    const fixed = await h.call('PATCH', `/v1/machines/${res.body.machine.id}`, {
      token: u.token,
      body: { endpoint: n.url, auth: { type: 'bearer', apiKey: n.opts.apiKey } },
    });
    expect(fixed.body.machine.status).toBe('online');
    expect(fixed.body.machine.health).toMatchObject({ couldNotConnect: false, lastError: null });
  });

  it('is set when nothing answers in time', async () => {
    const u = await h.signup();
    const res = await h.call('POST', '/v1/machines', { token: u.token, body: { name: 'mute', endpoint: await silent(), auth } });
    expect(res.body.machine.status).toBe('offline');
    expect(res.body.machine.health).toMatchObject({ couldNotConnect: true, lastError: expect.stringContaining('no answer') });
  });

  it('is not set when the machine answers but refuses the credentials', async () => {
    const u = await h.signup();
    const n = await node();
    const res = await h.call('POST', '/v1/machines', {
      token: u.token,
      body: { name: 'wrong-key', endpoint: n.url, auth: { type: 'bearer', apiKey: 'not-the-right-key-at-all' } },
    });
    expect(res.body.machine.status).toBe('offline');
    expect(res.body.machine.health).toMatchObject({ couldNotConnect: false, lastError: expect.stringContaining('rejected') });
  });

  it('follows the latest failure', async () => {
    const u = await h.signup();
    const n = await node();
    const res = await h.call('POST', '/v1/machines', { token: u.token, body: { name: 'flip', endpoint: closedPort, auth } });
    expect(res.body.machine.health.couldNotConnect).toBe(true);
    // Now it answers, but with the wrong key: a different problem.
    const moved = await h.call('PATCH', `/v1/machines/${res.body.machine.id}`, { token: u.token, body: { endpoint: n.url } });
    expect(moved.body.machine.health).toMatchObject({ couldNotConnect: false, lastError: expect.stringContaining('rejected') });
  });
});
