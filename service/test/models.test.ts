// The public models page at /models: how many servers run each published
// model across the network, and their token capacity (network/models.ts).

import type { FastifyBaseLogger } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Machine, MachineRepo } from '../src/db/machines.js';
import type { UsageEvent, UsageRepo } from '../src/db/usage.js';
import {
  MIN_MEASURED_TOKENS,
  NetworkModels,
  buildSnapshot,
  measuredSpeed,
  runningModels,
} from '../src/network/models.js';
import { newId } from '../src/util.js';
import { parameterCount, renderModelsPage, tokenRate, tokensPerDay } from '../src/web/models/page.js';
import { FakeNode } from './support/fakeNode.js';
import { type Harness, startHarness } from './support/harness.js';

/** A machine as the figures see it. */
function machine(over: Partial<Machine> = {}): Machine {
  return {
    machineId: newId('mach'),
    accountId: 'acct_1',
    name: 'm',
    endpoint: 'https://m.example.com',
    auth: { type: 'bearer' },
    credentialVersion: 1,
    status: 'online',
    enabled: true,
    models: ['qwen2.5-0.5b'],
    publishedModels: [{ id: 'qwen2.5-0.5b' }],
    modelsPublishedAt: '2026-12-12T00:00:00.000Z',
    consecutiveFailures: 0,
    totalRequests: 0,
    totalPromptTokens: 0,
    totalCompletionTokens: 0,
    totalTokens: 0,
    totalNonBillableRequests: 0,
    totalNonBillableTokens: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-12T00:00:00.000Z',
    ...over,
  };
}

const quietLog = { error: () => undefined } as unknown as FastifyBaseLogger;

describe('the network figures', () => {
  it('count a server for a published model only while it is enabled, online and confirmed', () => {
    const ids = (m: Machine) => runningModels(m).map((p) => p.id);
    expect(ids(machine())).toEqual(['qwen2.5-0.5b']);
    expect(ids(machine({ publishedModels: [{ id: 'qwen2.5-0.5b' }, { id: 'claimed-only' }] }))).toEqual(['qwen2.5-0.5b']);
    expect(ids(machine({ publishedModels: undefined }))).toEqual([]); // never published
    expect(ids(machine({ status: 'offline' }))).toEqual([]);
    expect(ids(machine({ status: 'pending', models: [] }))).toEqual([]);
    expect(ids(machine({ enabled: false }))).toEqual([]);
  });

  it("measure a server's speed from its tokens and request time, once there are enough tokens", () => {
    expect(measuredSpeed([{ completionTokens: 6_000, durationMs: 120_000 }])).toBe(50);
    expect(measuredSpeed([{ completionTokens: 2_000, durationMs: 10_000 }, { completionTokens: 1_000, durationMs: 20_000 }])).toBe(100);
    expect(measuredSpeed([{ completionTokens: MIN_MEASURED_TOKENS - 1, durationMs: 1_000 }])).toBeNull();
    expect(measuredSpeed([{ completionTokens: 5_000, durationMs: 0 }])).toBeNull();
    expect(measuredSpeed([])).toBeNull();
  });

  it('add up servers and capacity per model, counting each server once in the totals', () => {
    const snap = buildSnapshot(
      [
        { machine: machine({ publishedModels: [{ id: 'qwen2.5-0.5b', parameters: 494032768, quantization: 'Q8_0' }] }), speed: 50 },
        { machine: machine({ publishedModels: [{ id: 'qwen2.5-0.5b', parameters: 494032768, quantization: 'Q4_K_M' }] }), speed: 100 },
        { machine: machine({ publishedModels: [{ id: 'qwen2.5-0.5b', parameters: 500000000 }] }), speed: null },
        // One server confirmed for two models: both rows count it; the totals count it once.
        {
          machine: machine({ models: ['a-model', 'b-model'], publishedModels: [{ id: 'b-model' }, { id: 'a-model' }] }),
          speed: 20,
        },
        { machine: machine({ status: 'offline' }), speed: 999 },
      ],
      '2026-12-12T19:58:00.000Z',
    );
    expect(snap).toMatchObject({ takenAt: '2026-12-12T19:58:00.000Z', servers: 4, measured: 3, tokensPerSecond: 170 });
    expect(snap.models).toEqual([
      { id: 'qwen2.5-0.5b', servers: 3, measured: 2, tokensPerSecond: 150, parameters: 494032768, quantizations: ['Q4_K_M', 'Q8_0'] },
      // Equal servers and capacity: by id.
      { id: 'a-model', servers: 1, measured: 1, tokensPerSecond: 20, parameters: null, quantizations: [] },
      { id: 'b-model', servers: 1, measured: 1, tokensPerSecond: 20, parameters: null, quantizations: [] },
    ]);
  });

  it('are taken once for callers at the same time, kept for a while, and kept when taking them fails', async () => {
    let takes = 0;
    let fail = false;
    const machines = {
      listEnabled: async () => {
        takes++;
        if (fail) throw new Error('DynamoDB is down');
        return [machine()];
      },
    } as unknown as MachineRepo;
    const usage = { machineBuckets: async () => [{ completionTokens: 6_000, durationMs: 60_000 }] } as unknown as UsageRepo;

    const kept = new NetworkModels(machines, usage, 60_000, quietLog);
    const [a, b] = await Promise.all([kept.snapshot(), kept.snapshot()]);
    expect(takes).toBe(1);
    expect(a).toBe(b);
    expect(a.tokensPerSecond).toBe(100);
    await kept.snapshot();
    expect(takes).toBe(1);

    const fresh = new NetworkModels(machines, usage, 0, quietLog);
    const first = await fresh.snapshot();
    fail = true;
    expect(await fresh.snapshot()).toBe(first); // the last figures stand in
    expect(takes).toBe(3);
    await expect(new NetworkModels(machines, usage, 0, quietLog).snapshot()).rejects.toThrow('DynamoDB is down');
  });

  it('are written for people', () => {
    expect([494032768, 1235814400, 8030261248, 70553706496, 671e9, 1.8e12, 950_000].map(parameterCount)).toEqual([
      '494M', '1.24B', '8.03B', '70.6B', '671B', '1.8T', '950,000',
    ]);
    expect([0.42, 7.45, 50, 1234.4].map(tokenRate)).toEqual(['0.4', '7.5', '50', '1,234']);
    expect([150, 1, 12.5].map(tokensPerDay)).toEqual(['13M', '86.4K', '1.08M']);
    const note = (refreshSeconds: number) =>
      renderModelsPage({
        siteCss: '/s.css',
        css: '/m.css',
        year: 2026,
        refreshSeconds,
        snapshot: { takenAt: '2026-12-12T19:58:00.000Z', servers: 0, measured: 0, tokensPerSecond: 0, models: [] },
      }).match(/<p class="as-of">([\s\S]*?)<\/p>/)?.[1]?.replace(/<[^>]+>/g, '');
    expect(note(60)).toBe('As of 19:58 UTC, December 12, 2026. The figures are taken again every minute.');
    expect(note(300)).toBe('As of 19:58 UTC, December 12, 2026. The figures are taken again every 5 minutes.');
    expect(note(30)).toBe('As of 19:58 UTC, December 12, 2026. The figures are taken again every 30 seconds.');
    expect(note(0)).toBe('As of 19:58 UTC, December 12, 2026.');
  });
});

describe('the /models page', () => {
  let h: Harness;
  const nodes: FakeNode[] = [];
  async function node(model: string) {
    const n = await FakeNode.start({ apiKey: 'node-secret-key-0123456789', model });
    nodes.push(n);
    return n;
  }
  const page = async () => {
    const res = await fetch(`${h.base}/models`);
    return { res, html: await res.text() };
  };
  const publish = (token: string, id: string, models: object[]) =>
    h.call('PUT', `/v1/machines/${id}/models`, { token, body: { models } });
  /** Usage at a known speed: tokens generated over seconds of request time, today. */
  const served = (accountId: string, machineId: string, completionTokens: number, seconds: number) => {
    const e: UsageEvent = {
      requestId: newId('req'),
      accountId,
      machineId,
      route: 'chat.completions',
      stream: false,
      source: 'api',
      billable: true,
      outcome: 'completed',
      httpStatus: 200,
      promptTokens: 10,
      completionTokens,
      usageReported: true,
      startedAt: Date.now(),
      durationMs: seconds * 1000,
    };
    return h.services.usage.record(e);
  };
  /** The row of a model, as HTML. */
  const rowOf = (html: string, id: string) =>
    html.match(new RegExp(`<tr>\\s*<th scope="row"><span class="model-id">${id}</span>[\\s\\S]*?</tr>`))?.[0] ?? '';

  beforeAll(async () => {
    h = await startHarness({ networkStatsCacheSeconds: 0 });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await Promise.all(nodes.map((n) => n.close().catch(() => undefined)));
    await h.close();
  });

  it('is served under the strict policy, with the website stylesheet and its own, and no script', async () => {
    const { res, html } = await page();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/html/);
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(html).not.toMatch(/<script|<style|style="| on[a-z]+="/);
    const assets = [...html.matchAll(/(?:href|src)="(\/static\/[\w-]+\.(?:css|js)\?v=\w+)"/g)].map((m) => m[1]!);
    expect(assets).toEqual([expect.stringMatching(/^\/static\/site\.css\?/), expect.stringMatching(/^\/static\/models\.css\?/)]);
    for (const asset of assets) expect((await fetch(h.base + asset)).status).toBe(200);
    expect((await fetch(`${h.base}/models/`, { redirect: 'manual' })).headers.get('location')).toBe('/models');
  });

  it('says so when no server runs a model yet', async () => {
    const { html } = await page();
    expect(html).toContain('No models are running yet');
    expect(html).toMatch(/<dt>Servers running models<\/dt><dd><strong>0<\/strong>/);
    expect(html).not.toContain('<table');
  });

  it('counts the servers running each published model across accounts, and adds up their measured capacity', async () => {
    const a = await h.signup();
    const b = await h.signup();

    // Account A: qwen at 50 tokens/s, also claiming a model it does not serve.
    const a1 = await h.registerMachine(a.token, await node('qwen2.5-0.5b'));
    await publish(a.token, a1.id, [{ id: 'qwen2.5-0.5b', parameters: 494032768, quantization: 'Q8_0' }, { id: 'phantom-70b' }]);
    await served(a.account.id, a1.id, 6_000, 120);
    // Account B: qwen at 100 tokens/s, and llama with no usage yet.
    const b1 = await h.registerMachine(b.token, await node('qwen2.5-0.5b'));
    await publish(b.token, b1.id, [{ id: 'qwen2.5-0.5b', parameters: 494032768, quantization: 'Q4_K_M' }]);
    await served(b.account.id, b1.id, 3_000, 30);
    const b2 = await h.registerMachine(b.token, await node('llama3.2-1b'));
    await publish(b.token, b2.id, [{ id: 'llama3.2-1b', parameters: 1235814400, contextLength: 131072 }]);

    // Not counted: a server that never published, a disabled one, an offline one.
    await h.registerMachine(a.token, await node('silent-model'));
    const off = await h.registerMachine(a.token, await node('disabled-model'));
    await publish(a.token, off.id, [{ id: 'disabled-model' }]);
    await h.call('PATCH', `/v1/machines/${off.id}`, { token: a.token, body: { enabled: false } });
    const downNode = await node('offline-model');
    const down = await h.registerMachine(b.token, downNode);
    await publish(b.token, down.id, [{ id: 'offline-model' }]);
    await downNode.stop();
    await h.call('POST', `/v1/machines/${down.id}/check`, { token: b.token });
    const checked = await h.call('POST', `/v1/machines/${down.id}/check`, { token: b.token });
    expect(checked.body.status).toBe('offline');

    const { html } = await page();
    expect(html).toMatch(/<dt>Servers running models<\/dt><dd><strong>3<\/strong>/);
    expect(html).toMatch(/<dt>Models<\/dt><dd><strong>2<\/strong>/);
    expect(html).toContain('<dd><strong>150</strong> <span>tokens/s</span></dd><dd class="sub">about 13M a day, from 2 of 3 servers</dd>');

    const qwen = rowOf(html, 'qwen2.5-0.5b');
    expect(qwen).toContain('<span class="model-meta">494M parameters · Q4_K_M, Q8_0</span>');
    expect(qwen).toContain('<td class="col-num servers">2</td>');
    expect(qwen).toContain('<span class="model-servers">2 servers</span>'); // on phones, in place of the column
    expect(qwen).toContain('<strong>150</strong> tokens/s<span class="sub">about 13M a day</span>');
    const llama = rowOf(html, 'llama3.2-1b');
    expect(llama).toContain('<span class="model-meta">1.24B parameters</span>');
    expect(llama).toContain('<td class="col-num servers">1</td>');
    expect(llama).toContain('Not measured yet');
    // Most servers first.
    expect(html.indexOf('qwen2.5-0.5b')).toBeLessThan(html.indexOf('llama3.2-1b'));
    for (const hidden of ['phantom-70b', 'silent-model', 'disabled-model', 'offline-model']) expect(html, hidden).not.toContain(hidden);
    // No machine names, ids or accounts.
    for (const m of [a1, b1, b2]) {
      expect(html).not.toContain(m.id);
      expect(html).not.toContain(m.name);
    }
    expect(html).toMatch(/As of <time datetime="\d{4}-\d{2}-\d{2}T[\d:.]+Z">\d{2}:\d{2} UTC, \w+ \d{1,2}, \d{4}<\/time>/);
  });

  it('says how many servers were measured when only some were', async () => {
    const u = await h.signup();
    const one = await h.registerMachine(u.token, await node('mistral-7b'));
    const two = await h.registerMachine(u.token, await node('mistral-7b'));
    await publish(u.token, one.id, [{ id: 'mistral-7b' }]);
    await publish(u.token, two.id, [{ id: 'mistral-7b' }]);
    await served(u.account.id, one.id, 4_000, 500);
    expect(rowOf((await page()).html, 'mistral-7b')).toContain(
      '<strong>8.0</strong> tokens/s<span class="sub">about 691K a day · measured on 1 of 2 servers</span>',
    );
  });

  it('escapes what servers publish', async () => {
    const u = await h.signup();
    const id = '<img src=x onerror=alert(1)>';
    const m = await h.registerMachine(u.token, await node(id));
    await publish(u.token, m.id, [{ id, quantization: '<b>Q4</b>' }]);
    const { html } = await page();
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('&lt;b&gt;Q4&lt;/b&gt;');
    expect(html).not.toContain('<img src=x');
  });

  it('answers 503, with a message, when the figures cannot be taken', async () => {
    vi.spyOn(h.services.networkModels, 'snapshot').mockRejectedValueOnce(new Error('DynamoDB is down'));
    const { res, html } = await page();
    expect(res.status).toBe(503);
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(html).toContain("The figures can't be loaded right now");
    expect(html).not.toContain('DynamoDB');
  });

  it('is linked from every page of the website, and from the service information', async () => {
    for (const path of ['/pricing', '/downloads', '/models']) {
      const html = await (await fetch(h.base + path)).text();
      expect(html, path).toContain('<a href="/models">Models</a>');
      expect(html.match(/<nav aria-label="Footer">[\s\S]*?<\/nav>/)?.[0], path).toContain('<a href="/models">Models</a>');
    }
    expect((await h.call('GET', '/')).body.models).toBe('/models');
  });
});
