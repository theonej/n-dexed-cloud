// Requests over the network: an account whose own machines cannot answer a
// request has it served by another account's machine that serves the
// network, for a model id or a size, and pays for it from its credit.

import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { key as tableKey } from '../src/db/table.js';
import { TIERS, dollars, requestCost } from '../src/pricing/rates.js';
import { PAGE_SCRIPTS } from '../src/web/account/scripts.js';
import { FakeNode } from './support/fakeNode.js';
import { type Harness, eventually, readEvents, startHarness } from './support/harness.js';

let h: Harness;
const nodes: FakeNode[] = [];
async function node(opts: Parameters<typeof FakeNode.start>[0] = {}) {
  const n = await FakeNode.start({ apiKey: 'node-secret-key-0123456789', ...opts });
  nodes.push(n);
  return n;
}

// A fresh service and table for each test: machines left online by another
// test would be candidates on the network.
beforeEach(async () => {
  h = await startHarness();
});
afterEach(async () => {
  await h.services.recorder.drain();
  await Promise.all(nodes.splice(0).map((n) => n.close().catch(() => undefined)));
  await h.close();
});

const LARGE = TIERS.find((t) => t.id === 'large')!;
const chat = (model: string, extra: Record<string, unknown> = {}) => ({ model, messages: [{ role: 'user', content: 'hi' }], ...extra });

/** An account with a machine serving model, published with this many parameters, and its switch as given; node sets how the machine behaves. */
async function host(opts: { model?: string; parameters?: number | null; serveNetwork?: boolean; node?: Parameters<typeof FakeNode.start>[0] } = {}) {
  const model = opts.model ?? 'llama3.3-70b';
  const u = await h.signup();
  const n = await node({ ...opts.node, model });
  const m = await h.registerMachine(u.token, n);
  const key = (await h.call('POST', '/v1/account/api-keys', { token: u.token, body: { name: 'machine' } })).body.key as string;
  const published = opts.parameters === null ? { id: model } : { id: model, parameters: opts.parameters ?? 70_553_706_496 };
  expect((await h.call('PUT', `/v1/machines/${m.id}/models`, { token: key, body: { models: [published] } })).status).toBe(200);
  if (opts.serveNetwork !== false) {
    const res = await h.call('PATCH', `/v1/machines/${m.id}`, { token: u.token, body: { serveNetwork: true } });
    expect(res.body.machine.serveNetwork).toBe(true);
  }
  h.services.networkPool.invalidate();
  return { u, n, m, key };
}

/** An account without machines, with an API key and this much credit (micros). */
async function consumer(credit = 5_000_000) {
  const u = await h.signup();
  const key = (await h.call('POST', '/v1/account/api-keys', { token: u.token, body: { name: 'app' } })).body.key as string;
  if (credit) {
    await h.dynamo.db.doc.send(
      new UpdateCommand({
        TableName: h.dynamo.db.table,
        Key: tableKey.account(u.account.id),
        UpdateExpression: 'ADD balanceMicros :c',
        ExpressionAttributeValues: { ':c': credit },
      }),
    );
  }
  return { u, key };
}

const balance = async (token: string) => (await h.call('GET', '/v1/billing', { token })).body.balanceMicros as number;

describe('routing over the network', () => {
  it('serves a size with another account\'s machine, and charges the caller for it', async () => {
    const owner = await host();
    const c = await consumer();
    const res = await h.call('POST', '/v1/chat/completions', { token: c.key, body: chat('large') });
    expect(res.status).toBe(200);
    expect(res.body.choices[0].message.content).toBe('Hello, world!');
    expect(res.headers.get('x-ndexed-network')).toBe('true');
    expect(res.headers.get('x-ndexed-tier')).toBe('large');
    expect(res.headers.get('x-ndexed-model')).toBe('llama3.3-70b');
    // The caller is not told whose machine it was.
    expect(res.headers.get('x-ndexed-machine-id')).toBeNull();
    // The machine was asked for its own model, not for "large".
    const sent = owner.n.requests.find((r) => r.method === 'POST')!;
    expect(sent.body?.model).toBe('llama3.3-70b');
    // Another account's request may have the model read the web too.
    expect(sent.headers['x-n-dexed-web']).toBe('1');

    await h.services.recorder.drain();
    const cost = Math.round(requestCost(LARGE, 11, 4));
    expect(cost).toBe(112);
    expect(await balance(c.key)).toBe(5_000_000 - cost);

    // The caller's record has the cost and size, not the machine.
    const id = res.headers.get('x-request-id')!;
    const record = await h.call('GET', `/v1/requests/${id}`, { token: c.key });
    expect(record.body).toMatchObject({ network: true, tier: 'large', costMicros: cost, model: 'llama3.3-70b', billable: true, promptTokens: 11 });
    expect(record.body.machineId).toBeUndefined();
    expect(record.body.accountId).toBe(c.u.account.id);
    // The owner's list shows the request, not who sent it.
    const list = await h.call('GET', `/v1/machines/${owner.m.id}/requests`, { token: owner.u.token });
    const seen = list.body.data.find((r: { requestId: string }) => r.requestId === id);
    expect(seen).toMatchObject({ network: true, tier: 'large', costMicros: cost, machineId: owner.m.id });
    expect(seen.accountId).toBeUndefined();
    expect(seen.apiKeyId).toBeUndefined();
    expect(seen.ownerAccountId).toBeUndefined();
    // Neither can look up the request as the other.
    expect((await h.call('GET', `/v1/requests/${id}`, { token: owner.u.token })).status).toBe(404);

    // Usage: the caller's account counts what it spent; the machine counts what it served.
    const usage = await h.call('GET', '/v1/usage', { token: c.key });
    expect(usage.body.totals).toMatchObject({ requests: 1, networkRequests: 1, networkTokens: 15, costMicros: cost });
    expect(usage.body.machines).toEqual([]);
    const served = await h.call('GET', `/v1/machines/${owner.m.id}/usage`, { token: owner.u.token });
    expect(served.body.totals).toMatchObject({ requests: 1, networkRequests: 1, costMicros: cost });
    const ownerUsage = await h.call('GET', '/v1/usage', { token: owner.u.token });
    expect(ownerUsage.body.totals.requests).toBe(0);
    expect(await balance(owner.u.token)).toBe(0);
  });

  it('serves an exact model id too, streaming, and charges for it', async () => {
    const owner = await host({ model: 'qwen2.5-14b', parameters: 14_770_033_664 });
    const c = await consumer();
    const res = await fetch(`${h.base}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${c.key}`, 'content-type': 'application/json' },
      body: JSON.stringify(chat('qwen2.5-14b', { stream: true })),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-ndexed-tier')).toBe('medium');
    const events = await readEvents(res);
    expect(events.at(-1)).toBe('[DONE]');
    // The model id was sent as it was.
    expect(owner.n.requests.find((r) => r.method === 'POST')!.body?.model).toBe('qwen2.5-14b');
    // The stream's usage is recorded just after its last byte.
    const medium = TIERS.find((t) => t.id === 'medium')!;
    const expected = 5_000_000 - Math.round(requestCost(medium, 11, 4));
    await eventually(async () => (await balance(c.key)) === expected);
  });

  it('refuses with 402 when the caller has no credit, sending nothing to the machine', async () => {
    const owner = await host();
    const c = await consumer(0);
    const res = await h.call('POST', '/v1/chat/completions', { token: c.key, body: chat('large') });
    expect(res.status).toBe(402);
    expect(res.body.error).toMatchObject({ type: 'billing_error', code: 'insufficient_credit' });
    expect(res.body.error.message).toContain('/billing');
    expect(owner.n.requests.filter((r) => r.method === 'POST')).toHaveLength(0);
  });

  it('keeps to machines whose owners opted in, that are not paused, with a parameter count', async () => {
    const off = await host({ serveNetwork: false });
    const c = await consumer();
    const missing = await h.call('POST', '/v1/chat/completions', { token: c.key, body: chat('large') });
    expect(missing.status).toBe(503);
    expect(missing.body.error.code).toBe('no_machines');
    expect(missing.body.error.message).toContain('; and no machine on the network takes requests now');
    // Someone else's model is on offer: the message says so.
    await host({ model: 'qwen2.5-14b', parameters: 14_770_033_664 });
    const other = await h.call('POST', '/v1/chat/completions', { token: c.key, body: chat('large') });
    expect(other.body.error.message).toContain('nor does any machine on the network, which serves medium models now (qwen2.5-14b)');

    // Turned on, then paused: still not used.
    await h.call('PATCH', `/v1/machines/${off.m.id}`, { token: off.u.token, body: { serveNetwork: true, enabled: false } });
    h.services.networkPool.invalidate();
    expect((await h.call('POST', '/v1/chat/completions', { token: c.key, body: chat('large') })).status).toBe(503);

    // Without a published parameter count a model cannot be priced, so it is not offered.
    await host({ model: 'mystery-model', parameters: null });
    const unpriced = await h.call('POST', '/v1/chat/completions', { token: c.key, body: chat('mystery-model') });
    expect(unpriced.status).toBe(503);
    expect(unpriced.body.error.code).toBe('no_machines');
    expect(unpriced.body.error.message).toContain('nor does any machine on the network, which serves medium models now (qwen2.5-14b)');

    // Resumed: used.
    await h.call('PATCH', `/v1/machines/${off.m.id}`, { token: off.u.token, body: { enabled: true } });
    h.services.networkPool.invalidate();
    expect((await h.call('POST', '/v1/chat/completions', { token: c.key, body: chat('large') })).status).toBe(200);
    expect(off.n.requests.filter((r) => r.method === 'POST')).toHaveLength(1);

    // Switched off again: a lease checks the switch, so even a stale list does not send it requests.
    await h.call('PATCH', `/v1/machines/${off.m.id}`, { token: off.u.token, body: { serveNetwork: false } });
    expect((await h.call('POST', '/v1/chat/completions', { token: c.key, body: chat('large') })).status).not.toBe(200);
    expect(off.n.requests.filter((r) => r.method === 'POST')).toHaveLength(1);
  });

  it('prefers the caller\'s own machines, which cost nothing, sizes included', async () => {
    const owner = await host();
    const c = await consumer();
    const mine = await node({ model: 'llama3.3-70b' });
    const m = await h.registerMachine(c.u.token, mine);
    const res = await h.call('POST', '/v1/chat/completions', { token: c.key, body: chat('llama3.3-70b') });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-ndexed-machine-id')).toBe(m.id);
    expect(res.headers.get('x-ndexed-network')).toBeNull();

    // A size: their machine has published no parameter count, so it is not known to be large; the network's is.
    expect((await h.call('POST', '/v1/chat/completions', { token: c.key, body: chat('large') })).headers.get('x-ndexed-network')).toBe('true');
    await h.call('PUT', `/v1/machines/${m.id}/models`, { token: c.key, body: { models: [{ id: 'llama3.3-70b', parameters: 70_553_706_496 }] } });
    const sized = await h.call('POST', '/v1/chat/completions', { token: c.key, body: chat('large') });
    expect(sized.headers.get('x-ndexed-machine-id')).toBe(m.id);
    expect(mine.requests.filter((r) => r.method === 'POST').at(-1)!.body?.model).toBe('llama3.3-70b');

    await h.services.recorder.drain();
    expect(await balance(c.key)).toBe(5_000_000 - 112);
    expect(owner.n.requests.filter((r) => r.method === 'POST')).toHaveLength(1);
  });

  it('never sends an account\'s requests to its own machines as network requests', async () => {
    const owner = await host();
    const res = await h.call('POST', '/v1/chat/completions', { token: owner.key, body: chat('large') });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-ndexed-network')).toBeNull();
    expect(res.headers.get('x-ndexed-machine-id')).toBe(owner.m.id);
  });

  it('turns down usage reports for network requests', async () => {
    await host();
    const c = await consumer();
    const res = await h.call('POST', '/v1/chat/completions', { token: c.key, body: chat('large') });
    const report = await h.call('POST', `/v1/requests/${res.headers.get('x-request-id')}/usage`, {
      token: c.key,
      body: { promptTokens: 1, completionTokens: 1 },
    });
    expect(report.status).toBe(409);
    expect(report.body.error.code).toBe('network_request');
  });

  it('needs a model or a size to go to the network', async () => {
    await host();
    const c = await consumer();
    const res = await h.call('POST', '/v1/chat/completions', { token: c.key, body: chat('auto') });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('no_machines');
    expect(res.body.error.message).toContain('name a model or a size');
  });
});

describe('the models list', () => {
  it('lists the network\'s models with their sizes, beside the account\'s own', async () => {
    const owner = await host();
    const c = await consumer();
    const theirs = (await h.call('GET', '/v1/models', { token: c.key })).body.data;
    expect(theirs).toContainEqual(
      expect.objectContaining({ id: 'llama3.3-70b', object: 'model', owned_by: 'n-dexed', machines: 0, networkMachines: 1, tier: 'large' }),
    );
    const mine = (await h.call('GET', '/v1/models', { token: owner.u.token })).body.data;
    expect(mine.find((m: { id: string }) => m.id === 'llama3.3-70b')).toMatchObject({ machines: 1, tier: 'large' });
  });
});

describe('the machine switch', () => {
  it('is off unless turned on', async () => {
    const u = await h.signup();
    const m = await h.registerMachine(u.token, await node());
    expect(m.serveNetwork).toBe(false);
    const on = await h.call('PATCH', `/v1/machines/${m.id}`, { token: u.token, body: { serveNetwork: true } });
    expect(on.body.machine.serveNetwork).toBe(true);
    expect((await h.call('GET', `/v1/machines/${m.id}`, { token: u.token })).body.serveNetwork).toBe(true);
    expect((await h.call('PATCH', `/v1/machines/${m.id}`, { token: u.token, body: { serveNetwork: 'yes' } })).status).toBe(400);
  });
});

// The chat page (web/account/pages.ts) asks the network as the signed-in
// person, with the API's own endpoints and the session token.
describe('what the chat page relies on', () => {
  const script = PAGE_SCRIPTS.chat;

  it('lists the network\'s models with their sizes, and the credit', async () => {
    await host();
    const c = await consumer();
    expect(script).toContain('api("GET", "/v1/models", undefined, token)');
    expect(script).toContain('api("GET", "/v1/billing", undefined, token)');
    const models = await h.call('GET', '/v1/models', { token: c.u.token });
    expect(models.status).toBe(200);
    expect(models.body.data).toEqual([expect.objectContaining({ id: 'llama3.3-70b', tier: 'large', networkMachines: 1, machines: 0 })]);
    expect((await h.call('GET', '/v1/billing', { token: c.u.token })).body.balanceMicros).toBe(5_000_000);
    // The prices it shows are the tiers' own.
    for (const t of TIERS) expect(script).toContain(`"${t.id}":{"name":"${t.name}","input":"${dollars(t.input)}","output":"${dollars(t.output)}"}`);
  });

  it("lists the account's own models too, which the network's count leaves out", async () => {
    // The only machine online is the account's own: the network has none for it.
    const owner = await host();
    const own = await h.call('GET', '/v1/models', { token: owner.u.token });
    expect(own.body.data).toEqual([expect.objectContaining({ id: 'llama3.3-70b', tier: 'large', machines: 1, networkMachines: 0 })]);
    // A model of its own with no size published, kept off the network, is listed without a size.
    const other = await host({ model: 'mistral', parameters: null, serveNetwork: false });
    const unsized = await h.call('GET', '/v1/models', { token: other.u.token });
    expect(unsized.body.data).toContainEqual(expect.objectContaining({ id: 'mistral', tier: null, machines: 1, networkMachines: 0 }));
    // The page keeps both, and asks the machine for them.
    expect(script).toContain('.filter((x) => x.machines > 0 || (x.networkMachines > 0 && SIZES[x.tier]))');
    expect(script).toContain('(SIZES[x.tier] ? SIZES[x.tier].name : "your machine")');
    const res = await h.call('POST', '/v1/chat/completions', { token: owner.u.token, body: chat('llama3.3-70b') });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-ndexed-network')).toBeNull();
  });

  it('streams an answer for the session, and finds what it cost by the request id', async () => {
    await host();
    const c = await consumer();
    expect(script).toContain('fetch("/v1/chat/completions"');
    expect(script).toContain('stream_options: { include_usage: true }');
    const res = await fetch(`${h.base}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${c.u.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(chat('llama3.3-70b', { stream: true, stream_options: { include_usage: true } })),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/event-stream/);
    expect(res.headers.get('x-ndexed-network')).toBe('true');
    const id = res.headers.get('x-request-id')!;
    expect(id).toBeTruthy();
    const events = await readEvents(res);
    const chunks = events.filter((e) => e !== '[DONE]').map((e) => JSON.parse(e));
    expect(chunks.map((ch) => ch.choices?.[0]?.delta?.content ?? '').join('')).toBe('Hello, world!');
    expect(chunks.at(-1).usage).toMatchObject({ prompt_tokens: 11, completion_tokens: 4 });

    const cost = Math.round(requestCost(LARGE, 11, 4));
    await eventually(async () => (await h.call('GET', `/v1/requests/${id}`, { token: c.u.token })).status === 200);
    expect((await h.call('GET', `/v1/requests/${id}`, { token: c.u.token })).body).toMatchObject({ network: true, costMicros: cost });
    await eventually(async () => (await balance(c.u.token)) === 5_000_000 - cost);
  });

  it('is refused with 402 without credit, which the page explains', async () => {
    await host();
    const c = await consumer(0);
    const res = await h.call('POST', '/v1/chat/completions', { token: c.u.token, body: chat('llama3.3-70b', { stream: true }) });
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('insufficient_credit');
    expect(script).toContain('if (status === 402) return "Your credit has run out.');
    // The page offers no way to send without credit, but to the account's own machine.
    expect(script).toContain('const ready = Boolean(x) && (balance > 0 || free);');
  });

  it("answers from the account's own machine without credit, which the page allows", async () => {
    const owner = await host();
    expect(await balance(owner.u.token)).toBe(0);
    const res = await fetch(`${h.base}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${owner.u.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(chat('llama3.3-70b', { stream: true, stream_options: { include_usage: true } })),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-ndexed-network')).toBeNull();
    const events = await readEvents(res);
    const text = events.filter((e) => e !== '[DONE]').map((e) => JSON.parse(e).choices?.[0]?.delta?.content ?? '').join('');
    expect(text).toBe('Hello, world!');
    await h.services.recorder.drain();
    expect(await balance(owner.u.token)).toBe(0);
    expect(script).toContain('const free = Boolean(x && x.machines > 0);');
    expect(script).toContain('$("no-credit").hidden = balance > 0 || free;');
  });

  it('sends files to the network, and gets back a document to download and the web pages read', async () => {
    const sources = [{ title: 'Example', url: 'https://example.com/a' }];
    const owner = await host({ node: { sources } });
    const c = await consumer();
    // As the page sends a conversation: its files, again with every message, and a document asked for.
    const file = { type: 'file', file: { filename: 'notes.txt', file_data: `data:text/plain;base64,${Buffer.from('Meet at noon.').toString('base64')}` } };
    const messages = [
      { role: 'user', content: [file, { type: 'text', text: 'When do we meet?' }] },
      { role: 'assistant', content: 'At noon.' },
      { role: 'user', content: 'Make it a PDF' },
    ];
    const res = await fetch(`${h.base}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${c.u.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'llama3.3-70b', messages, stream: true, stream_options: { include_usage: true }, output_file: { format: 'auto' } }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-ndexed-network')).toBe('true');
    const chunks = (await readEvents(res)).filter((e) => e !== '[DONE]').map((e) => JSON.parse(e));
    const deltas = chunks.map((ch) => ch.choices?.[0]?.delta ?? {});
    expect(deltas.some((d) => d.file_progress)).toBe(true);
    expect(deltas.find((d) => d.file)?.file).toMatchObject({ filename: 'Hello.pdf', mime_type: 'application/pdf', text: 'Hello, world!' });
    expect(deltas.find((d) => d.sources)?.sources).toEqual(sources);
    expect(deltas.map((d) => d.content ?? '').join('')).toBe('Here is the PDF document "Hello.pdf".');
    // The machine got the file and the request for a document as sent.
    const sent = owner.n.requests.find((r) => r.method === 'POST')!;
    expect(sent.body?.messages).toEqual(messages);
    expect(sent.body?.output_file).toEqual({ format: 'auto' });
    // The page sends them so, and reads what comes back.
    expect(script).toContain('files.map((f) => ({ type: "file", file: { filename: f.name, file_data: f.data } }))');
    expect(script).toContain('body.output_file = { format: "auto" };');
    expect(script).toContain('return readAnswer(res, signal, on, out);');
    for (const part of ['function attachments(o)', 'function made(f, downloads)', 'function cited(list)', 'delta.file_progress', 'delta.sources']) {
      expect(script).toContain(part);
    }
  });

  it("says when a machine on the network can't take files or be asked for a document", async () => {
    await host({ node: { readsFiles: false, documents: 'formats' } });
    const c = await consumer();
    const file = { type: 'file', file: { filename: 'notes.txt', file_data: Buffer.from('hi').toString('base64') } };
    // Too old to be asked for a document: the page sends again without asking.
    const asked = await h.call('POST', '/v1/chat/completions', { token: c.u.token, body: chat('llama3.3-70b', { stream: true, output_file: { format: 'auto' } }) });
    expect(asked.status).toBe(400);
    expect(asked.body.error.message).toMatch(/output_file/);
    expect(script).toContain('out.noDocuments = res.status === 400 && /output_file/.test(error.message || "");');
    expect((await h.call('POST', '/v1/chat/completions', { token: c.u.token, body: chat('llama3.3-70b') })).status).toBe(200);
    // Too old to read files: the page says so, as a machine on the network's.
    const res = await h.call('POST', '/v1/chat/completions', {
      token: c.u.token,
      body: { model: 'llama3.3-70b', messages: [{ role: 'user', content: [file, { type: 'text', text: 'Read it' }] }] },
    });
    expect(res.status).toBe(400);
    expect(res.headers.get('x-ndexed-network')).toBe('true');
    expect(res.body.error.message).toMatch(/content of type "file" is not supported/);
    expect(script).toContain('if (/content of type "file" is not supported/.test(said)) return "files";');
    expect(script).toContain('problem(res.status, error, Number(res.headers.get("retry-after")) || 0, out.network)');
    // Neither refusal is charged.
    await h.services.recorder.drain();
    expect(await balance(c.u.token)).toBe(5_000_000 - Math.round(requestCost(LARGE, 11, 4)));
  });
});
