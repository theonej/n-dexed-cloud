// The playground (POST /v1/playground/chat/completions, for the /playground
// page): it streams a machine's answer to its owner. Its requests are counted
// and recorded like any other, but marked non-billable, since they run on
// the account's own machines: earnings never include them.

import { PutCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type UsageBucket, requestView } from '../src/db/usage.js';
import { ChatCompletionChunk } from '../src/docs/schemas.js';
import { buildEarnings } from '../src/earnings/earnings.js';
import { PLAYGROUND_DEFAULT_MAX_TOKENS, PLAYGROUND_REQUESTS_PER_MINUTE } from '../src/playground/playground.js';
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

const messages = [{ role: 'user', content: 'Say hello.' }];

function playground(token: string, body: unknown, harness = h) {
  return harness.call<any>('POST', '/v1/playground/chat/completions', { token, body });
}

/** The JSON chunks of an event stream. */
function chunks(body: string): any[] {
  return body
    .split('\n\n')
    .filter((e) => e.startsWith('data: ') && e !== 'data: [DONE]')
    .map((e) => JSON.parse(e.slice(6)));
}
const text = (body: string) => chunks(body).map((c) => c.choices[0]?.delta?.content ?? '').join('');

/** Waits until the service has finished with every request: leases released, usage written. */
async function settled(harness = h) {
  for (let i = 0; i < 100 && harness.services.scheduler.activeLeases > 0; i++) await new Promise((r) => setTimeout(r, 20));
  expect(harness.services.scheduler.activeLeases).toBe(0);
  await new Promise((r) => setImmediate(r));
  await harness.services.recorder.drain();
}

/** Every item in the table, by key, without the lease a request takes and gives back. */
async function table(harness = h): Promise<Map<string, Record<string, unknown>>> {
  await settled(harness);
  const items = new Map<string, Record<string, unknown>>();
  let start: Record<string, unknown> | undefined;
  do {
    const page = await harness.dynamo.db.doc.send(new ScanCommand({ TableName: harness.dynamo.db.table, ExclusiveStartKey: start }));
    for (const { leaseId: _l, leaseExpiresAt: _e, lastLeasedAt: _t, ...item } of page.Items ?? []) items.set(`${item.PK} ${item.SK}`, item);
    start = page.LastEvaluatedKey;
  } while (start);
  return items;
}

/** Everything an account's usage and earnings are read from, as the API shows it. */
async function figures(token: string, machineId: string) {
  await settled();
  const get = async (path: string) => {
    const res = await h.call('GET', path, { token });
    expect(res.status, path).toBe(200);
    return res.body;
  };
  const machine = await get(`/v1/machines/${machineId}`);
  return {
    lifetime: machine.usage,
    daily: await get(`/v1/machines/${machineId}/usage`),
    hourly: await get(`/v1/machines/${machineId}/usage?granularity=hour`),
    requests: await get(`/v1/machines/${machineId}/requests`),
    account: await get('/v1/usage'),
    earnings: await get('/v1/earnings'),
  };
}

async function apiKeyFor(token: string): Promise<string> {
  const res = await h.call('POST', '/v1/account/api-keys', { token, body: { name: 'test' } });
  expect(res.status).toBe(201);
  return res.body.key;
}

const NONE = { nonBillableRequests: 0, nonBillablePromptTokens: 0, nonBillableCompletionTokens: 0, nonBillableTokens: 0 };

describe('the playground', () => {
  it("streams the machine's answer, and counts it as usage marked non-billable, which earns nothing", async () => {
    const u = await h.signup();
    const n = await node();
    const m = await h.registerMachine(u.token, n);
    const apiKey = await apiKeyFor(u.token);

    // A request from a program first: billable, but served by the account's own machine, so it earns nothing either.
    expect((await h.call('POST', '/v1/chat/completions', { token: apiKey, body: { messages } })).status).toBe(200);
    const before = await figures(u.token, m.id);
    expect(before.daily.totals).toMatchObject({ requests: 1, totalTokens: 15, ...NONE });
    expect(before.earnings.totals).toMatchObject({ requests: 0, tokens: 0, earnings: '0.000000' });

    const res = await playground(u.token, { machine: m.id, messages });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/event-stream/);
    expect(res.headers.get('x-ndexed-machine-id')).toBe(m.id);
    const requestId = res.headers.get('x-request-id');
    expect(requestId).toMatch(/^req_/);
    expect(res.body.endsWith('data: [DONE]\n\n')).toBe(true);
    for (const c of chunks(res.body)) ChatCompletionChunk.parse(c);
    expect(text(res.body)).toBe('Hello, world!');
    expect(chunks(res.body).at(-1).usage).toEqual({ prompt_tokens: 11, completion_tokens: 4, total_tokens: 15 });

    // Counted everywhere usage is...
    const after = await figures(u.token, m.id);
    const playgroundPart = { nonBillableRequests: 1, nonBillablePromptTokens: 11, nonBillableCompletionTokens: 4, nonBillableTokens: 15 };
    expect(after.lifetime).toMatchObject({ requests: 2, totalTokens: 30, nonBillableRequests: 1, nonBillableTokens: 15 });
    expect(after.daily.totals).toMatchObject({ requests: 2, promptTokens: 22, completionTokens: 8, totalTokens: 30, ...playgroundPart });
    expect(after.hourly.totals).toMatchObject({ requests: 2, totalTokens: 30, ...playgroundPart });
    expect(after.account.totals).toMatchObject({ requests: 2, totalTokens: 30, ...playgroundPart });
    expect(after.account.machines[0]).toMatchObject({ machineId: m.id, requests: 2, ...playgroundPart });
    const [newest, oldest] = after.requests.data;
    expect(newest).toMatchObject({
      requestId,
      source: 'playground',
      billable: false,
      outcome: 'completed',
      promptTokens: 11,
      completionTokens: 4,
      usageReported: true,
      model: n.opts.model,
    });
    expect(newest.apiKeyId).toBeUndefined();
    expect(oldest).toMatchObject({ source: 'api', billable: true, apiKeyId: expect.any(String) });
    expect((await h.call('GET', `/v1/requests/${requestId}`, { token: u.token })).body).toMatchObject({ source: 'playground', billable: false });

    // ...and left out of earnings, which are exactly as they were.
    expect(after.earnings).toEqual(before.earnings);

    // The machine got the playground's fixed shape, with the request id it can report usage under.
    const sent = n.requests.filter((r) => r.path === '/v1/chat/completions').at(-1)!;
    expect(sent.headers['x-request-id']).toBe(requestId);
    expect(sent.headers['x-n-dexed-web']).toBe('1');
    expect(sent.body).toEqual({
      model: n.opts.model,
      messages,
      max_tokens: PLAYGROUND_DEFAULT_MAX_TOKENS,
      output_file: { format: 'auto' },
      stream: true,
      stream_options: { include_usage: true },
    });
  });

  it('passes on only what it accepts: the conversation, max_tokens, temperature and documents', async () => {
    const u = await h.signup();
    const n = await node();
    const m = await h.registerMachine(u.token, n);
    const conversation = [
      { role: 'system', content: 'You are terse.' },
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello.' },
      { role: 'user', content: 'Again?' },
    ];
    expect((await playground(u.token, { machine: m.id, messages: conversation, max_tokens: 64, temperature: 0.2 })).status).toBe(200);
    expect(n.requests.at(-1)!.body).toMatchObject({ messages: conversation, max_tokens: 64, temperature: 0.2, output_file: { format: 'auto' } });
    expect((await playground(u.token, { machine: m.id, messages, documents: false })).status).toBe(200);
    expect(n.requests.at(-1)!.body).not.toHaveProperty('output_file');

    for (const body of [
      { machine: m.id, messages, tools: [{ type: 'function' }] },
      { machine: m.id, messages, stream: false },
      { machine: m.id, messages, max_tokens: 4097 },
      { machine: m.id, messages, temperature: 3 },
      { machine: m.id, messages, documents: 'yes' },
      { machine: m.id, messages, output_file: { format: 'pdf' } },
      { machine: m.id, messages: [{ role: 'tool', content: 'x' }] },
      { machine: m.id, messages: [{ role: 'user', content: 'x', name: 'y' }] },
      { machine: m.id, messages: [] },
      { messages },
      [1],
    ]) {
      const res = await playground(u.token, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });

  it('passes text files on to the machine as they came, within its limits', async () => {
    const u = await h.signup();
    const n = await node();
    const m = await h.registerMachine(u.token, n);
    const notes = Buffer.from('Dana will finish the billing export by Friday.\n').toString('base64');
    const conversation = [
      {
        role: 'user',
        content: [
          { type: 'file', file: { filename: 'notes.txt', file_data: `data:text/plain;base64,${notes}` } },
          { type: 'file', file: { filename: 'notes.md', file_data: notes } },
          { type: 'text', text: 'List the action items.' },
        ],
      },
      { role: 'assistant', content: 'Dana: the billing export, by Friday.' },
      { role: 'user', content: [{ type: 'file', file: { filename: 'empty.txt', file_data: 'data:text/plain;base64,' } }] },
    ];
    const res = await playground(u.token, { machine: m.id, messages: conversation });
    expect(res.status).toBe(200);
    expect(text(res.body)).toBe('Hello, world!');
    expect(n.requests.at(-1)!.body?.messages).toEqual(conversation);
    const { daily } = await figures(u.token, m.id);
    expect(daily.totals).toMatchObject({ requests: 1, nonBillableRequests: 1, totalTokens: 15, nonBillableTokens: 15 });

    const file = (bytes: number, filename = 'big.txt') => ({ type: 'file', file: { filename, file_data: Buffer.alloc(bytes, 'a').toString('base64') } });
    const ask = (...content: unknown[]) => ({ machine: m.id, messages: [{ role: 'user', content }] });
    const MiB = 1 << 20;
    // The largest file, and as many files as a message takes, are accepted.
    expect((await playground(u.token, ask(file(MiB), { type: 'text', text: 'Summarise.' }))).status).toBe(200);
    expect((await playground(u.token, ask(...Array.from({ length: 10 }, (_, i) => file(10, `f${i}.txt`))))).status).toBe(200);
    // So are files adding up to the most a request takes, across the conversation.
    const fourMiB = {
      machine: m.id,
      messages: [
        { role: 'user', content: [file(MiB), file(MiB)] },
        { role: 'assistant', content: 'Read them.' },
        { role: 'user', content: [file(MiB), file(MiB)] },
      ],
    };
    expect((await playground(u.token, fourMiB)).status).toBe(200);
    const requests = n.requests.length;

    for (const [body, why] of [
      [ask(file(MiB + 1)), 'messages.0.content.0.file.file_data: is larger than 1 MB, or 4 MB for a PDF'],
      [{ ...fourMiB, messages: [...fourMiB.messages, { role: 'assistant', content: 'Yes.' }, { role: 'user', content: [file(1)] }] }, 'messages: hold more than 4 MB of files'],
      [ask(...Array.from({ length: 11 }, (_, i) => file(1, `f${i}.txt`))), 'messages.0.content: has more than 10 files'],
      [ask({ type: 'text', text: 'x'.repeat(32_000) }, { type: 'text', text: 'y' }), 'messages.0.content: has more than 32000 characters of text'],
      [ask({ type: 'file', file: { filename: 'x.txt', file_data: 'not base64!' } }), 'must be base64'],
      [ask({ type: 'file', file: { filename: 'x.txt', file_data: 'data:text/plain,hello' } }), 'must be base64'],
      [ask({ type: 'file', file: { filename: 'x.txt', file_data: 'QUJDR' } }), 'must be base64'],
      [ask({ type: 'file', file: { file_id: 'file-abc123' } }), ''],
      [ask({ type: 'file', file: { filename: '', file_data: notes } }), ''],
      [ask({ type: 'file', file: { filename: 'x.txt', file_data: notes, mime_type: 'text/plain' } }), ''],
      [ask({ type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } }), ''],
      [ask(), ''],
    ] as const) {
      const res = await playground(u.token, body);
      expect(res.status, why || JSON.stringify(body).slice(0, 200)).toBe(400);
      expect(res.body.error.message).toContain(why);
    }
    expect(n.requests.length).toBe(requests);
  });

  it('passes PDFs and spreadsheets on too, which may be larger than text files', async () => {
    const u = await h.signup();
    const n = await node();
    const m = await h.registerMachine(u.token, n);
    const MiB = 1 << 20;
    const ask = (...content: unknown[]) => ({ machine: m.id, messages: [{ role: 'user', content }] });
    const file = (bytes: number) => ({ type: 'file', file: { filename: 'notes.txt', file_data: Buffer.alloc(bytes, 'a').toString('base64') } });
    const pdf = (bytes: number, before = '') => {
      const data = Buffer.alloc(bytes, 'a');
      data.write(before + '%PDF-1.7\n');
      return { type: 'file', file: { filename: 'paper.pdf', file_data: `data:application/pdf;base64,${data.toString('base64')}` } };
    };
    // Up to all a request holds, as it came.
    const paper = ask(pdf(4 * MiB), { type: 'text', text: 'Summarise.' });
    expect((await playground(u.token, paper)).status).toBe(200);
    expect(n.requests.at(-1)!.body?.messages).toEqual(paper.messages);
    // With bytes before its header, which machines allow in the first kilobyte.
    expect((await playground(u.token, ask(pdf(2 * MiB, 'x'.repeat(1000))))).status).toBe(200);
    // Spreadsheets: .xlsx and .ods are zip files; .xls is a compound file.
    const sheet = (bytes: number, start: string, filename = 'budget.xlsx') => {
      const data = Buffer.alloc(bytes, 'a');
      data.write(start, 'latin1');
      return { type: 'file', file: { filename, file_data: data.toString('base64') } };
    };
    const books = ask(sheet(2 * MiB, 'PK\x03\x04'), sheet(2 * MiB, '\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1', 'old.xls'));
    expect((await playground(u.token, books)).status).toBe(200);
    expect(n.requests.at(-1)!.body?.messages).toEqual(books.messages);
    const requests = n.requests.length;

    for (const [body, why] of [
      [ask(pdf(4 * MiB + 1)), 'messages.0.content.0.file.file_data: is larger than 1 MB, or 4 MB for a PDF or spreadsheet'],
      [ask(pdf(2 * MiB, 'x'.repeat(1020))), 'is larger than 1 MB'], // a header past the first kilobyte is not one
      [ask(sheet(4 * MiB + 1, 'PK\x03\x04')), 'is larger than 1 MB, or 4 MB for a PDF or spreadsheet'],
      [ask(sheet(2 * MiB, ' PK\x03\x04')), 'is larger than 1 MB'], // a zip file starts with its signature
      [ask(pdf(3 * MiB), sheet(MiB, 'PK\x03\x04'), file(1)), 'messages: hold more than 4 MB of files'],
    ] as const) {
      const res = await playground(u.token, body);
      expect(res.status, why).toBe(400);
      expect(res.body.error.message).toContain(why);
    }
    expect(n.requests.length).toBe(requests);
  });

  it('sends the document a message asks for, as a file in the stream, and only then', async () => {
    const u = await h.signup();
    const n = await node();
    const m = await h.registerMachine(u.token, n);

    // How far the machine has got with the file, then the file, then a few words about it.
    const asked = await playground(u.token, { machine: m.id, messages: [{ role: 'user', content: 'Make it a PDF.' }] });
    expect(asked.status).toBe(200);
    const all = chunks(asked.body);
    for (const c of all) ChatCompletionChunk.parse(c);
    const progress = all.filter((c) => c.choices[0]?.delta?.file_progress);
    expect(progress.map((c) => c.choices[0].delta.file_progress)).toEqual(n.opts.tokens.map((_, i) => ({ format: 'pdf', tokens: i })).concat({ format: 'pdf', tokens: n.opts.tokens.length }));
    const files = all.filter((c) => c.choices[0]?.delta?.file);
    expect(files).toHaveLength(1);
    const words = all.findIndex((c) => c.choices[0]?.delta?.content);
    expect(all.indexOf(files[0])).toBe(all.indexOf(progress.at(-1)!) + 1);
    expect(words).toBe(all.indexOf(files[0]) + 1);
    const file = files[0].choices[0].delta.file;
    expect(file).toMatchObject({ filename: 'Hello.pdf', mime_type: 'application/pdf', bytes: 14, text: 'Hello, world!' });
    expect(Buffer.from(file.file_data, 'base64').toString()).toBe('%PDF-1.4 hello');
    expect(text(asked.body)).toBe('Here is the PDF document "Hello.pdf".');

    // Not asked for, or not wanted: no file.
    for (const body of [
      { machine: m.id, messages },
      { machine: m.id, messages: [{ role: 'user', content: 'Make it a PDF.' }], documents: false },
    ]) {
      const res = await playground(u.token, body);
      expect(res.status).toBe(200);
      expect(chunks(res.body).some((c) => c.choices[0]?.delta?.file)).toBe(false);
    }
  });

  it('shows what a machine too old for documents says, so that the page can send without them; older ones ignore them', async () => {
    const u = await h.signup();
    const n = await node({ documents: 'formats' });
    const m = await h.registerMachine(u.token, n);
    const res = await playground(u.token, { machine: m.id, messages });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/^output_file\.format "auto" is not one of/);
    expect((await playground(u.token, { machine: m.id, messages, documents: false })).status).toBe(200);

    const old = await node({ documents: 'ignores' });
    const o = await h.registerMachine(u.token, old);
    const answer = await playground(u.token, { machine: o.id, messages: [{ role: 'user', content: 'Make it a PDF.' }] });
    expect(answer.status).toBe(200);
    expect(text(answer.body)).toBe('Hello, world!');
    expect(chunks(answer.body).some((c) => c.choices[0]?.delta?.file)).toBe(false);
  });

  it('shows what a machine too old to read files says, and still counts the request as non-billable', async () => {
    const u = await h.signup();
    const n = await node({ readsFiles: false });
    const m = await h.registerMachine(u.token, n);
    const withFile = [
      {
        role: 'user',
        content: [
          { type: 'file', file: { filename: 'notes.txt', file_data: Buffer.from('hi').toString('base64') } },
          { type: 'text', text: 'Read this.' },
        ],
      },
    ];
    const res = await playground(u.token, { machine: m.id, messages: withFile });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toBe('messages[0]: content of type "file" is not supported; this model reads text only');
    expect((await playground(u.token, { machine: m.id, messages })).status).toBe(200);

    const { requests } = await figures(u.token, m.id);
    expect(requests.data.map((r: any) => [r.httpStatus, r.source, r.billable])).toEqual([
      [200, 'playground', false],
      [400, 'playground', false],
    ]);

    // One that reads text files but not PDFs says so, in words the page knows.
    const o = await h.registerMachine(u.token, await node({ readsPdfs: false }));
    const paper = Buffer.from('%PDF-1.7\n%\xe2\xe3\n1 0 obj', 'latin1').toString('base64');
    const withPdf = [{ role: 'user', content: [{ type: 'text', text: 'Read this.' }, { type: 'file', file: { filename: 'paper.pdf', file_data: `data:application/pdf;base64,${paper}` } }] }];
    const refused = await playground(u.token, { machine: o.id, messages: withPdf });
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toBe('messages[0]: content[1]: file "paper.pdf" is a PDF; only text files can be read for now');
    expect((await playground(u.token, { machine: o.id, messages: withFile })).status).toBe(200);

    // And one that reads PDFs but not spreadsheets.
    const s = await h.registerMachine(u.token, await node({ readsSpreadsheets: false }));
    const book = Buffer.from('PK\x03\x04 xl/workbook.xml', 'latin1').toString('base64');
    const withBook = [{ role: 'user', content: [{ type: 'file', file: { filename: 'budget.xlsx', file_data: book } }, { type: 'text', text: 'Total it.' }] }];
    const zip = await playground(u.token, { machine: s.id, messages: withBook });
    expect(zip.status).toBe(400);
    expect(zip.body.error.message).toBe(
      'messages[0]: content[0]: file "budget.xlsx" is a zip file, as Word, Excel and PowerPoint files are; only text files and PDFs can be read for now',
    );
  });

  it('tries a paused machine, which programs still cannot reach', async () => {
    const u = await h.signup();
    const n = await node();
    const m = await h.registerMachine(u.token, n);
    expect((await h.call('PATCH', `/v1/machines/${m.id}`, { token: u.token, body: { enabled: false } })).status).toBe(200);

    const res = await playground(u.token, { machine: m.id, messages });
    expect(res.status).toBe(200);
    expect(text(res.body)).toBe('Hello, world!');
    const after = await figures(u.token, m.id);
    expect(after.daily.totals).toMatchObject({ requests: 1, nonBillableRequests: 1, nonBillableTokens: 15 });
    expect(after.earnings.totals).toMatchObject({ requests: 0, tokens: 0, earnings: '0.000000' });

    const real = await h.call('POST', '/v1/chat/completions', { token: u.token, body: { messages } });
    expect(real.status).toBe(503);
    expect(real.body.error.code).toBe('no_machines');
  });

  it('needs a session token, and reaches only your own machines while they are online', async () => {
    const u = await h.signup();
    const other = await h.signup();
    const n = await node();
    const m = await h.registerMachine(u.token, n);

    expect((await h.call('POST', '/v1/playground/chat/completions', { body: { machine: m.id, messages } })).status).toBe(401);
    // Programs, which use API keys, cannot send their traffic here to avoid being billed.
    const byKey = await playground(await apiKeyFor(u.token), { machine: m.id, messages });
    expect(byKey.status).toBe(403);
    const elsewhere = await playground(other.token, { machine: m.id, messages });
    expect(elsewhere.status).toBe(404);
    expect(elsewhere.body.error.code).toBe('not_found');

    await n.stop();
    // Two failed checks in a row take a machine offline.
    await h.call('POST', `/v1/machines/${m.id}/check`, { token: u.token });
    expect((await h.call('POST', `/v1/machines/${m.id}/check`, { token: u.token })).body.status).toBe('offline');
    const offline = await playground(u.token, { machine: m.id, messages });
    expect(offline.status).toBe(503);
    expect(offline.body.error).toMatchObject({ code: 'machine_offline', message: expect.stringContaining('is offline') });
    expect(n.requests.filter((r) => r.path === '/v1/chat/completions')).toHaveLength(0);
  });

  it("says when the machine cannot be reached, recording nothing and leaving the machine's health alone", async () => {
    const u = await h.signup();
    const n = await node();
    const m = await h.registerMachine(u.token, n);
    await n.stop();
    const items = await table();

    const res = await playground(u.token, { machine: m.id, messages });
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('machine_unreachable');
    expect(res.body.error.message).toContain(m.name);
    // Nothing reached the machine, so there is no usage; and it is still online: the background checks decide that.
    expect(await table()).toEqual(items);
  });

  it('waits while the machine serves another request, then runs, one at a time', async () => {
    const u = await h.signup();
    const n = await node({ delayMs: 400 });
    const m = await h.registerMachine(u.token, n);
    const apiKey = await apiKeyFor(u.token);

    const real = h.call('POST', '/v1/chat/completions', { token: apiKey, body: { messages } });
    await new Promise((r) => setTimeout(r, 100));
    const tried = await playground(u.token, { machine: m.id, messages });
    expect(tried.status).toBe(200);
    expect((await real).status).toBe(200);
    expect(n.maxActive).toBe(1);
    expect(n.completed).toBe(2);
  });

  it('gives up on a busy machine after the queue timeout, or at once when the machine says it is busy', async () => {
    const short = await startHarness({ queueTimeoutMs: 300 });
    try {
      const u = await short.signup();
      const n = await node({ delayMs: 1_500 });
      const m = await short.registerMachine(u.token, n);
      const held = short.call('POST', '/v1/chat/completions', { token: u.token, body: { messages } });
      await new Promise((r) => setTimeout(r, 100));
      const res = await playground(u.token, { machine: m.id, messages }, short);
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('machine_busy');
      expect(res.headers.get('retry-after')).toBe('1');
      expect((await held).status).toBe(200);

      n.opts.busy = true;
      const elsewhere = await playground(u.token, { machine: m.id, messages }, short);
      expect(elsewhere.status).toBe(503);
      expect(elsewhere.body.error).toMatchObject({ code: 'machine_busy', message: expect.stringContaining('from elsewhere') });
    } finally {
      await short.close();
    }
  });

  it('stops the machine when the page stops; the estimate, and a later report, stay non-billable', async () => {
    const u = await h.signup();
    const n = await node({ tokenDelayMs: 150, tokens: Array.from({ length: 40 }, () => ' word') });
    const m = await h.registerMachine(u.token, n);

    const stop = new AbortController();
    const res = await fetch(`${h.base}/v1/playground/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${u.token}` },
      body: JSON.stringify({ machine: m.id, messages }),
      signal: stop.signal,
    });
    const requestId = res.headers.get('x-request-id')!;
    const reader = res.body!.getReader();
    await reader.read();
    stop.abort();
    await expect(async () => {
      for (;;) if ((await reader.read()).done) break;
    }).rejects.toThrow();
    for (let i = 0; i < 50 && n.aborted === 0; i++) await new Promise((r) => setTimeout(r, 50));
    expect(n.aborted).toBe(1);

    const stopped = await figures(u.token, m.id);
    expect(stopped.requests.data[0]).toMatchObject({ requestId, outcome: 'client_closed', usageReported: false, billable: false });
    const estimate = stopped.requests.data[0].completionTokens;
    expect(stopped.daily.totals).toMatchObject({ completionTokens: estimate, nonBillableCompletionTokens: estimate, nonBillableTokens: estimate });

    // The machine reports the real counts later, with an API key of the account.
    const apiKey = await apiKeyFor(u.token);
    const report = await h.call('POST', `/v1/requests/${requestId}/usage`, { token: apiKey, body: { promptTokens: 20, completionTokens: 30 } });
    expect(report.status).toBe(200);
    expect(report.body).toMatchObject({ promptTokens: 20, completionTokens: 30, billable: false, source: 'playground' });
    const reported = await figures(u.token, m.id);
    expect(reported.daily.totals).toMatchObject({
      promptTokens: 20,
      completionTokens: 30,
      totalTokens: 50,
      nonBillablePromptTokens: 20,
      nonBillableCompletionTokens: 30,
      nonBillableTokens: 50,
    });
    expect(reported.lifetime).toMatchObject({ totalTokens: 50, nonBillableTokens: 50 });
    expect(reported.earnings.totals).toMatchObject({ requests: 0, tokens: 0, earnings: '0.000000' });

    // The lease was given back: the machine takes the next request at once.
    n.opts.tokenDelayMs = 0;
    expect((await playground(u.token, { machine: m.id, messages })).status).toBe(200);
  });

  it(`takes up to ${PLAYGROUND_REQUESTS_PER_MINUTE} requests a minute from an account`, async () => {
    const u = await h.signup();
    const other = await h.signup();
    // Refused bodies count too, and cost the machine nothing.
    for (let i = 0; i < PLAYGROUND_REQUESTS_PER_MINUTE; i++) expect((await playground(u.token, { messages })).status).toBe(400);
    const limited = await playground(u.token, { messages });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await playground(other.token, { messages })).status).toBe(400);
  });
});

describe('non-billable usage', () => {
  const bucket = (period: string, total: [number, number], nonBillable: [number, number], requests = 2, free = 1): UsageBucket => ({
    period,
    requests,
    errors: 0,
    promptTokens: total[0],
    completionTokens: total[1],
    totalTokens: total[0] + total[1],
    durationMs: 0,
    nonBillableRequests: free,
    nonBillablePromptTokens: nonBillable[0],
    nonBillableCompletionTokens: nonBillable[1],
    nonBillableTokens: nonBillable[0] + nonBillable[1],
    networkRequests: 0,
    networkTokens: 0,
    costMicros: 0,
  });

  it('earns nothing: only requests served for other accounts earn, and a playground request never is one', () => {
    const result = buildEarnings('2026-12', '2026-12', [
      {
        machine: { machineId: 'm1', name: 'studio', status: 'online', createdAt: '2026-12-01T00:00:00.000Z' },
        days: [bucket('2026-12-03', [1_000, 500], [200, 300]), bucket('2026-12-04', [50, 50], [50, 50], 1, 1)],
      },
    ]);
    expect(result.totals).toMatchObject({ requests: 0, tokens: 0, earnings: '0.000000' });
    expect(result.months[0]!.machines[0]).toMatchObject({ name: 'studio', requests: 0, earnings: '0.000000' });
  });

  it('reads records and rollups from before it existed as billable requests from programs', async () => {
    expect(requestView({ PK: 'MACHINE#m', SK: 'REQ#x', type: 'request', requestId: 'req_old', promptTokens: 1 })).toEqual({
      requestId: 'req_old',
      promptTokens: 1,
      source: 'api',
      billable: true,
    });
    // A daily rollup written before the nonBillable counters existed.
    await h.dynamo.db.doc.send(
      new PutCommand({
        TableName: h.dynamo.db.table,
        Item: { PK: 'MACHINE#mach_old', SK: 'USAGE#D#2026-11-02', type: 'usage', period: '2026-11-02', requests: 3, totalTokens: 90 },
      }),
    );
    const [day] = await h.services.usage.machineBuckets('mach_old', 'day', '2026-11-01', '2026-11-30');
    expect(day).toMatchObject({ requests: 3, totalTokens: 90, ...NONE });
  });
});
