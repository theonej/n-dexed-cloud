// The documentation at /docs: it is served, it is valid OpenAPI 3.1, it covers
// every route, and the API's real responses match what it documents.

import vm from 'node:vm';
import { Validator } from '@seriousme/openapi-schema-validator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { type Operation, buildOpenApiDocument, buildOperations } from '../src/docs/openapi.js';
import { ChatCompletionChunk } from '../src/docs/schemas.js';
import { FakeNode } from './support/fakeNode.js';
import { type Harness, type Response, startHarness } from './support/harness.js';
import { sampleNetwork } from './support/network.js';
import { FakePayments } from './support/payments.js';

let h: Harness;
let node: FakeNode;
let pay: FakePayments;
let operations: Map<string, Operation>;
const ADMIN = 'docs-admin@example.com';

beforeAll(async () => {
  pay = await FakePayments.start();
  h = await startHarness({ ...pay.config, adminEmails: [ADMIN], payouts: { day: 1, minimumUsd: 25, holdDays: 30 } });
  node = await FakeNode.start({ apiKey: 'node-secret-key-0123456789' });
  operations = new Map(buildOperations(h.config).map((op) => [`${op.method.toUpperCase()} ${op.path}`, op]));
});
afterAll(async () => {
  await node.close();
  await h.close();
  await pay.close();
});

describe('the docs page', () => {
  it('serves the page and its assets without credentials, under a strict content security policy', async () => {
    const page = await fetch(`${h.base}/docs`);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toMatch(/^text\/html/);
    const csp = page.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    const html = await page.text();
    expect(html).toContain('<title>n-dexed cloud API</title>');
    // No inline script or style for the policy to block.
    expect(html).not.toMatch(/<script>|<style|style="| on[a-z]+="/);

    const assets = [...html.matchAll(/(?:href|src)="(\/docs\/(?:style\.css|script\.js)\?v=\w+)"/g)].map((m) => m[1]!);
    expect(assets).toHaveLength(2);
    for (const asset of assets) {
      const res = await fetch(h.base + asset);
      expect(res.status, asset).toBe(200);
      expect(res.headers.get('cache-control')).toContain('max-age');
      const text = await res.text();
      if (asset.includes('.js')) new vm.Script(text); // throws on a syntax error
    }
    expect((await fetch(`${h.base}/docs/`, { redirect: 'manual' })).headers.get('location')).toBe('/docs');
  });

  it('shows every operation, with its fields and a form to try it', async () => {
    const html = await (await fetch(`${h.base}/docs`)).text();
    for (const op of operations.values()) {
      const start = html.indexOf(`<section class="op" id="${op.operationId}">`);
      expect(start, op.operationId).toBeGreaterThan(-1);
      const section = html.slice(start, html.indexOf('</section>', start));
      expect(section).toContain(`data-method="${op.method.toUpperCase()}" data-path="${op.path}"`);
      expect(section).toContain(`<h3>${op.summary}</h3>`);
      expect(html).toContain(`<li><a href="#${op.operationId}">${op.summary}</a></li>`);
      if (op.body) expect(section).toContain('<h4>Body</h4>');
      for (const name of Object.keys(op.pathParams ?? {})) expect(section).toContain(`name="${name}" data-in="path"`);
    }
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const link of html.matchAll(/href="#([^"]+)"/g)) expect(ids, link[1]).toContain(link[1]);
    expect(html).not.toMatch(/undefined|\[object Object\]|NaN/);
    // Fields come from the schemas: nested ones too, and the alternatives of a union.
    expect(html).toContain('<code>clientKey</code>');
    expect(html).toContain('When <code>type</code> is <code>&quot;mtls&quot;</code>');
    expect(html).toContain('<code>lastError</code>');
    // "or null" only for fields that can be null, not for a union of two objects.
    expect(html).toContain('<dt><code>auth</code><span class="type">object</span>');
    expect(html).not.toContain('<dt><code>auth</code><span class="type">object or null</span>');
    expect(html).toContain('<dt><code>lastUsedAt</code><span class="type">timestamp or null</span>');
  });

  it('serves the OpenAPI document as JSON and YAML', async () => {
    const json = await h.call('GET', '/docs/json');
    expect(json.status).toBe(200);
    expect(json.body).toEqual(JSON.parse(JSON.stringify(buildOpenApiDocument(h.config))));

    const yaml = await fetch(`${h.base}/docs/yaml`);
    expect(yaml.status).toBe(200);
    expect(await yaml.text()).toMatch(/^openapi: 3\.1\.0$/m);
  });

  it('is a valid OpenAPI 3.1 document', async () => {
    const validator = new Validator();
    const result = await validator.validate((await h.call('GET', '/docs/json')).body);
    expect(result.errors ?? []).toEqual([]);
    expect(result.valid).toBe(true);
    expect(validator.version).toBe('3.1');
  });

  it('quotes this deployment\'s limits', async () => {
    const custom = await startHarness({ queueTimeoutMs: 45_000, maxMachinesPerAccount: 7 });
    try {
      const doc = (await custom.call('GET', '/docs/json')).body;
      expect(doc.info.description).toContain('waits up to 45 seconds');
      expect(doc.info.description).toContain('7 machines and');
    } finally {
      await custom.close();
    }
  });

  it('documents every route, and no route that does not exist', () => {
    const served = h.routes
      .filter((r) => r.method !== 'HEAD' && !r.page)
      .map((r) => `${r.method} ${r.url.replace(/:(\w+)/g, '{$1}')}`)
      .sort();
    expect(served).toEqual([...operations.keys()].sort());
  });
});

describe('responses match the documentation', () => {
  // "METHOD /path {status}" for each response checked.
  const seen = new Set<string>();

  /** Checks a response against the documented status codes and body schema. */
  function check<T>(operation: string, res: Response<T>): Response<T> {
    const op = operations.get(operation);
    if (!op) throw new Error(`${operation} is not documented`);
    const doc = op.responses[String(res.status)] ?? op.responses.default;
    if (!doc) throw new Error(`${operation} answered ${res.status}, which is not documented: ${JSON.stringify(res.body)}`);
    const type = res.headers.get('content-type') ?? '';
    if (res.status === 204) {
      expect(res.body).toBeUndefined();
    } else if (res.status >= 300 && res.status < 400) {
      expect(res.headers.get('location'), `${operation} ${res.status}: location`).toBeTruthy();
    } else if (type.startsWith('application/json')) {
      if (!doc.schema) throw new Error(`${operation} ${res.status} has no documented JSON body`);
      const parsed = doc.schema.safeParse(res.body);
      if (!parsed.success) {
        throw new Error(`${operation} ${res.status} does not match its schema:\n${z.prettifyError(parsed.error)}\n${JSON.stringify(res.body)}`);
      }
    } else if (type.startsWith('text/event-stream')) {
      expect(doc.content?.['text/event-stream'], `${operation} ${res.status} documents no event stream`).toBeDefined();
    } else {
      throw new Error(`${operation} answered with an unexpected content type: ${type}`);
    }
    // Headers marked required: false are sent only sometimes (x-ndexed-network, for one).
    for (const [name, header] of Object.entries(doc.headers ?? {})) {
      if (res.status < 400 && name.startsWith('x-') && header.required !== false) {
        expect(res.headers.get(name), `${operation}: ${name}`).toBeTruthy();
      }
    }
    seen.add(`${operation} ${res.status}`);
    return res;
  }

  it('for every operation', async () => {
    const { call } = h;
    const password = 'correct horse battery';
    const email = `docs-${Date.now()}@example.com`;

    // service
    check('GET /', await call('GET', '/'));
    check('GET /healthz', await call('GET', '/healthz'));

    // auth
    check('GET /v1/forms/token', await call('GET', '/v1/forms/token'));
    const signup = check('POST /v1/auth/signup', await call('POST', '/v1/auth/signup', { body: { email, password, name: 'Ada' } }));
    expect(signup.status).toBe(201);
    check('POST /v1/auth/signup', await call('POST', '/v1/auth/signup', { body: { email, password } })); // 409
    check('POST /v1/auth/signup', await call('POST', '/v1/auth/signup', { body: { email: 'x@example.com', password: 'short' } }));
    check('POST /v1/auth/login', await call('POST', '/v1/auth/login', { body: { email, password } }));
    check('POST /v1/auth/login', await call('POST', '/v1/auth/login', { body: { email, password: 'wrong password!' } }));

    // email verification: until then, no API keys or machines
    let token: string = signup.body.session.token;
    check('POST /v1/account/api-keys', await call('POST', '/v1/account/api-keys', { token, body: { name: 'early' } }));
    check(
      'POST /v1/machines',
      await call('POST', '/v1/machines', { token, body: { name: 'early', endpoint: node.url, auth: { type: 'bearer' } } }),
    );
    check('POST /v1/account/verification-email', await call('POST', '/v1/account/verification-email', { token }));
    const verifyLink = await h.linkToken(email, 'verify-email');
    check('POST /v1/auth/verify-email', await call('POST', '/v1/auth/verify-email', { body: { token: verifyLink } }));
    check('POST /v1/auth/verify-email', await call('POST', '/v1/auth/verify-email', { body: { token: verifyLink } })); // used
    check('POST /v1/account/verification-email', await call('POST', '/v1/account/verification-email', { token })); // 409

    // account
    check('GET /v1/account', await call('GET', '/v1/account', { token }));
    check('GET /v1/account', await call('GET', '/v1/account'));
    check('PATCH /v1/account', await call('PATCH', '/v1/account', { token, body: { name: 'Ada Lovelace' } }));
    check('PATCH /v1/account', await call('PATCH', '/v1/account', { token, body: {} }));
    check('PATCH /v1/account', await call('PATCH', '/v1/account', { token, body: { email: 'new@example.com' } })); // 401
    const moving = check('PATCH /v1/account', await call('PATCH', '/v1/account', { token, body: { email: `new-${email}`, currentPassword: password } }));
    expect(moving.body.pendingEmail).toBe(`new-${email}`);
    check('PATCH /v1/account', await call('PATCH', '/v1/account', { token, body: { email } })); // cancels
    const changed = check(
      'POST /v1/account/password',
      await call('POST', '/v1/account/password', { token, body: { currentPassword: password, newPassword: `${password}!` } }),
    );
    token = changed.body.session.token;
    check(
      'POST /v1/account/password',
      await call('POST', '/v1/account/password', { token, body: { currentPassword: 'nope', newPassword: `${password}!` } }),
    );

    // API keys
    const created = check('POST /v1/account/api-keys', await call('POST', '/v1/account/api-keys', { token, body: { name: 'docs' } }));
    const apiKey: string = created.body.key;
    check('GET /v1/account/api-keys', await call('GET', '/v1/account/api-keys', { token }));
    check('GET /v1/account/api-keys', await call('GET', '/v1/account/api-keys', { token: apiKey })); // 403

    // machines, with the API key
    const registered = check(
      'POST /v1/machines',
      await call('POST', '/v1/machines', {
        token: apiKey,
        body: { name: 'studio', endpoint: node.url, auth: { type: 'bearer', apiKey: node.opts.apiKey } },
      }),
    );
    expect(registered.body.machine.status).toBe('online');
    const machineId: string = registered.body.machine.id;
    // A generated key: the node does not know it, so this machine fails its check.
    const generated = check(
      'POST /v1/machines',
      await call('POST', '/v1/machines', { token, body: { name: 'spare', endpoint: node.url, auth: { type: 'bearer' } } }),
    );
    expect(generated.body.machineApiKey).toBeTruthy();
    check('POST /v1/machines', await call('POST', '/v1/machines', { token, body: { name: 'bad', endpoint: 'ftp://x', auth: { type: 'bearer' } } }));
    check('GET /v1/machines', await call('GET', '/v1/machines', { token: apiKey }));
    check('GET /v1/machines/{id}', await call('GET', `/v1/machines/${machineId}`, { token }));
    check('GET /v1/machines/{id}', await call('GET', '/v1/machines/mach_missing', { token }));
    check('PATCH /v1/machines/{id}', await call('PATCH', `/v1/machines/${machineId}`, { token, body: { name: 'studio-2' } }));
    const withNetwork = check(
      'PATCH /v1/machines/{id}',
      await call('PATCH', `/v1/machines/${machineId}`, { token, body: { network: sampleNetwork() } }),
    );
    expect(withNetwork.body.machine.network.routers).toHaveLength(2);
    check('PATCH /v1/machines/{id}', await call('PATCH', `/v1/machines/${machineId}`, { token, body: {} }));
    check('POST /v1/machines/{id}/check', await call('POST', `/v1/machines/${machineId}/check`, { token }));
    check('POST /v1/machines/{id}/check', await call('POST', `/v1/machines/${generated.body.machine.id}/check`, { token }));
    const published = check(
      'PUT /v1/machines/{id}/models',
      await call('PUT', `/v1/machines/${machineId}/models`, {
        token: apiKey,
        body: { models: [{ id: node.opts.model, parameters: 494032768, contextLength: 32768, quantization: 'Q8_0' }, { id: 'unserved' }] },
      }),
    );
    expect(published.body.published.models.map((p: { confirmed: boolean }) => p.confirmed)).toEqual([true, false]);
    check('PUT /v1/machines/{id}/models', await call('PUT', `/v1/machines/${machineId}/models`, { token, body: { models: [{ id: 'a' }, { id: 'a' }] } }));
    check('PUT /v1/machines/{id}/models', await call('PUT', '/v1/machines/mach_missing/models', { token, body: { models: [] } }));

    // inference
    check('GET /v1/models', await call('GET', '/v1/models', { token: apiKey }));
    const messages = [{ role: 'user', content: 'hi' }];
    check('POST /v1/chat/completions', await call('POST', '/v1/chat/completions', { token: apiKey, body: { messages } }));
    const streamed = check(
      'POST /v1/chat/completions',
      await call<string>('POST', '/v1/chat/completions', {
        token: apiKey,
        body: { messages, stream: true, stream_options: { include_usage: true } },
      }),
    );
    const chunks = streamed.body
      .split('\n\n')
      .filter((e) => e.startsWith('data: ') && e !== 'data: [DONE]')
      .map((e) => JSON.parse(e.slice(6)));
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) ChatCompletionChunk.parse(c);
    expect(chunks.at(-1).usage).toBeDefined();
    check('POST /v1/completions', await call('POST', '/v1/completions', { token: apiKey, body: { prompt: 'Once' } }));
    check('POST /v1/chat/completions', await call('POST', '/v1/chat/completions', { token, body: { model: 'nope', messages } }));
    check('POST /v1/chat/completions', await call('POST', '/v1/chat/completions', { token, body: { model: 'auto' } })); // the machine's 400
    check('POST /v1/chat/completions', await call('POST', '/v1/chat/completions', { token, body: [1] }));

    // memory
    await h.services.memories.remember(signup.body.account.id, 'alice', ['The user is a nurse', 'The user has a cat']);
    const remembered = check('GET /v1/memories', await call('GET', '/v1/memories?user=alice', { token: apiKey }));
    check('GET /v1/memories', await call('GET', '/v1/memories?all=maybe', { token }));
    check('DELETE /v1/memories/{memoryId}', await call('DELETE', `/v1/memories/${remembered.body.data[0].id}`, { token: apiKey }));
    check('DELETE /v1/memories/{memoryId}', await call('DELETE', `/v1/memories/${remembered.body.data[0].id}`, { token }));
    check('DELETE /v1/memories', await call('DELETE', '/v1/memories?all=true', { token }));

    // playground
    const tried = check(
      'POST /v1/playground/chat/completions',
      await call<string>('POST', '/v1/playground/chat/completions', { token, body: { machine: machineId, messages } }),
    );
    const triedChunks = tried.body
      .split('\n\n')
      .filter((e) => e.startsWith('data: ') && e !== 'data: [DONE]')
      .map((e) => JSON.parse(e.slice(6)));
    for (const c of triedChunks) ChatCompletionChunk.parse(c);
    expect(triedChunks.at(-1).usage).toBeDefined();
    const playground = (body: unknown, as = token) => call('POST', '/v1/playground/chat/completions', { token: as, body });
    check('POST /v1/playground/chat/completions', await playground({ machine: machineId, messages: [] }));
    check('POST /v1/playground/chat/completions', await playground({ machine: machineId, messages }, apiKey));
    check('POST /v1/playground/chat/completions', await playground({ machine: 'mach_missing', messages }));

    // downloads
    check('GET /v1/downloads', await call('GET', '/v1/downloads', { token: apiKey }));
    check('GET /v1/downloads/link', await call('GET', '/v1/downloads/link?platform=linux-amd64', { token }));
    check('GET /v1/downloads/link', await call('GET', '/v1/downloads/link?path=0.1.0/SHA256SUMS', { token: apiKey }));
    check('GET /v1/downloads/link', await call('GET', '/v1/downloads/link', { token }));
    check('GET /v1/downloads/link', await call('GET', '/v1/downloads/link?platform=plan9-mips', { token }));
    const issued = check('POST /v1/downloads/code', await call('POST', '/v1/downloads/code', { token }));
    check('POST /v1/downloads/code', await call('POST', '/v1/downloads/code'));
    const file = (query: string, token?: string) => call('GET', `/v1/downloads/file?${query}`, { redirect: 'manual', ...(token ? { token } : {}) });
    check('GET /v1/downloads/file', await file(`platform=linux-amd64&code=${issued.body.code}`));
    check('GET /v1/downloads/file', await file('platform=darwin-arm64', apiKey));
    check('GET /v1/downloads/file', await file('platform=linux-amd64&code=0.AAAAAAAAAAAAAAAAAAAAAA'));
    check('GET /v1/downloads/file', await file('platform=linux-amd64'));
    check('GET /v1/downloads/file', await file(`code=${issued.body.code}`));
    check('GET /v1/downloads/file', await file(`platform=plan9-mips&code=${issued.body.code}`));
    const off = await startHarness({}, undefined, { releases: null });
    try {
      const offToken = (await off.signup()).token;
      check('GET /v1/downloads', await off.call('GET', '/v1/downloads', { token: offToken }));
      check('GET /v1/downloads/link', await off.call('GET', '/v1/downloads/link?platform=linux-amd64', { token: offToken }));
      check('POST /v1/downloads/code', await off.call('POST', '/v1/downloads/code', { token: offToken }));
    } finally {
      await off.close();
    }

    // usage
    await h.services.recorder.drain();
    const requests = check('GET /v1/machines/{id}/requests', await call('GET', `/v1/machines/${machineId}/requests?limit=2`, { token }));
    expect(requests.body.data).toHaveLength(2);
    expect(requests.body.nextCursor).toBeTruthy();
    check(
      'GET /v1/machines/{id}/requests',
      await call('GET', `/v1/machines/${machineId}/requests?cursor=${requests.body.nextCursor}`, { token }),
    );
    check('GET /v1/machines/{id}/requests', await call('GET', `/v1/machines/${machineId}/requests?limit=0`, { token }));

    // one request, and reported usage
    const all = (await call('GET', `/v1/machines/${machineId}/requests`, { token })).body.data as Record<string, any>[];
    const measured = all.find((r) => r.usageReported)!; // the machine sent its usage
    const estimated = all.find((r) => !r.usageReported)!; // the machine's 400 had none
    check('GET /v1/requests/{requestId}', await call('GET', `/v1/requests/${measured.requestId}`, { token: apiKey }));
    check('GET /v1/requests/{requestId}', await call('GET', '/v1/requests/req_missing', { token }));
    const report = (id: string, body: unknown) => call('POST', `/v1/requests/${id}/usage`, { token: apiKey, body });
    const reported = check('POST /v1/requests/{requestId}/usage', await report(estimated.requestId, { promptTokens: 9, completionTokens: 0 }));
    expect(reported.body).toMatchObject({ promptTokens: 9, usageReported: true });
    check('POST /v1/requests/{requestId}/usage', await report(measured.requestId, { promptTokens: 1, completionTokens: 1 })); // 409
    check('POST /v1/requests/{requestId}/usage', await report(measured.requestId, { promptTokens: -1, completionTokens: 1 }));
    check('GET /v1/machines/{id}/usage', await call('GET', `/v1/machines/${machineId}/usage`, { token: apiKey }));
    check('GET /v1/machines/{id}/usage', await call('GET', `/v1/machines/${machineId}/usage?granularity=hour`, { token }));
    check('GET /v1/machines/{id}/usage', await call('GET', `/v1/machines/${machineId}/usage?from=2026-13-01`, { token }));
    const usage = check('GET /v1/usage', await call('GET', '/v1/usage', { token }));
    // Five reached a machine, one of them from the playground, which is not
    // billable; model_not_found and the refused bodies did not.
    expect(usage.body.totals).toMatchObject({ requests: 5, nonBillableRequests: 1 });
    check('GET /v1/usage', await call('GET', '/v1/usage?from=2026-12-12&to=2026-01-01', { token }));
    const earnings = check('GET /v1/earnings', await call('GET', '/v1/earnings', { token: apiKey }));
    expect(earnings.body.months).toHaveLength(12);
    // Those requests went to the account's own machine: they earn nothing.
    expect(earnings.body.totals.requests).toBe(0);
    check('GET /v1/earnings', await call('GET', '/v1/earnings?from=2026-13', { token }));

    // billing
    check('GET /v1/billing', await call('GET', '/v1/billing', { token: apiKey }));
    const checkout = check('POST /v1/billing/checkout', await call('POST', '/v1/billing/checkout', { token, body: { method: 'card', amount: 25 } }));
    check('POST /v1/billing/checkout', await call('POST', '/v1/billing/checkout', { token, body: { method: 'bitcoin', amount: 50 } }));
    check('POST /v1/billing/checkout', await call('POST', '/v1/billing/checkout', { token, body: { method: 'card', amount: 1 } }));
    check('POST /v1/billing/checkout', await call('POST', '/v1/billing/checkout', { token: apiKey, body: { method: 'card', amount: 10 } }));
    check('GET /v1/billing/payments', await call('GET', '/v1/billing/payments', { token: apiKey }));
    check('GET /v1/billing/payments', await call('GET', '/v1/billing/payments?limit=500', { token }));
    check('GET /v1/billing/payments/{id}', await call('GET', `/v1/billing/payments/${checkout.body.payment.id}`, { token: apiKey }));
    check('GET /v1/billing/payments/{id}', await call('GET', '/v1/billing/payments/pay_00000000000000000000', { token }));
    const session = [...pay.sessions.values()].at(-1)!;
    session.status = 'complete';
    session.payment_status = 'paid';
    const stripe = pay.stripeEvent('checkout.session.completed', session);
    const stripeHook = (signature: string) =>
      call('POST', '/v1/billing/webhooks/stripe', { body: JSON.parse(stripe.body), headers: { 'stripe-signature': signature } });
    check('POST /v1/billing/webhooks/stripe', await stripeHook(stripe.headers['stripe-signature']));
    check('POST /v1/billing/webhooks/stripe', await stripeHook('t=1,v1=00'));
    const invoice = [...pay.invoices.values()].at(-1)!;
    invoice.status = 'Settled';
    const btcpay = pay.btcpayEvent('InvoiceSettled', invoice.id);
    const btcpayHook = (signature: string) =>
      call('POST', '/v1/billing/webhooks/btcpay', { body: JSON.parse(btcpay.body), headers: { 'btcpay-sig': signature } });
    check('POST /v1/billing/webhooks/btcpay', await btcpayHook(btcpay.headers['btcpay-sig']));
    check('POST /v1/billing/webhooks/btcpay', await btcpayHook('sha256=00'));
    const credited = check('GET /v1/billing', await call('GET', '/v1/billing', { token }));
    expect(credited.body.balance).toBe('75.000000');

    // payouts: set up with Stripe, then its dashboard
    check('GET /v1/payouts', await call('GET', '/v1/payouts', { token: apiKey }));
    check('GET /v1/payouts', await call('GET', '/v1/payouts'));
    check('POST /v1/payouts/dashboard', await call('POST', '/v1/payouts/dashboard', { token })); // 409: not set up
    check('POST /v1/payouts/onboarding', await call('POST', '/v1/payouts/onboarding', { token: apiKey }));
    const onboarding = check('POST /v1/payouts/onboarding', await call('POST', '/v1/payouts/onboarding', { token }));
    expect(onboarding.body.url).toMatch(/^https:\/\//);
    check('POST /v1/payouts/dashboard', await call('POST', '/v1/payouts/dashboard', { token: apiKey }));
    check('POST /v1/payouts/dashboard', await call('POST', '/v1/payouts/dashboard', { token }));
    const payouts = check('GET /v1/payouts', await call('GET', '/v1/payouts', { token }));
    expect(payouts.body.setup.status).toBe('needs_information');

    // admin: every machine, for the administrators only
    const admin = await h.signup(ADMIN);
    const fleet = check('GET /v1/admin/machines', await call('GET', '/v1/admin/machines', { token: admin.token }));
    expect(fleet.body.data.map((m: { id: string }) => m.id)).toContain(machineId);
    check('GET /v1/admin/machines', await call('GET', '/v1/admin/machines?includeRemoved=yes', { token: admin.token }));
    check('GET /v1/admin/machines', await call('GET', '/v1/admin/machines', { token })); // not an administrator
    check('GET /v1/admin/machines', await call('GET', '/v1/admin/machines'));
    const everyone = check('GET /v1/admin/users', await call('GET', '/v1/admin/users', { token: admin.token }));
    expect(everyone.body.data.map((u: { email: string }) => u.email)).toContain(ADMIN);
    check('GET /v1/admin/users', await call('GET', '/v1/admin/users', { token })); // not an administrator
    check('GET /v1/admin/users', await call('GET', '/v1/admin/users'));
    const sent = check('GET /v1/admin/emails', await call('GET', '/v1/admin/emails?days=90', { token: admin.token }));
    expect(sent.body.data.map((e: { kind: string }) => e.kind)).toContain('verify_email');
    check('GET /v1/admin/emails', await call('GET', '/v1/admin/emails?days=91', { token: admin.token }));
    check('GET /v1/admin/emails', await call('GET', '/v1/admin/emails', { token })); // not an administrator
    check('GET /v1/admin/emails', await call('GET', '/v1/admin/emails'));

    // the welcome email: counted, sent to yourself, then to every confirmed account
    // Accounts are welcomed as they confirm their address, so none waits here.
    const welcome = check('GET /v1/admin/welcome-email', await call('GET', '/v1/admin/welcome-email', { token: admin.token }));
    check('GET /v1/admin/welcome-email', await call('GET', '/v1/admin/welcome-email', { token })); // not an administrator
    check('GET /v1/admin/welcome-email', await call('GET', '/v1/admin/welcome-email'));
    check('POST /v1/admin/welcome-email/test', await call('POST', '/v1/admin/welcome-email/test', { token: admin.token }));
    check('POST /v1/admin/welcome-email/test', await call('POST', '/v1/admin/welcome-email/test', { token })); // not an administrator
    h.mailer.failing = true;
    check('POST /v1/admin/welcome-email/test', await call('POST', '/v1/admin/welcome-email/test', { token: admin.token }));
    h.mailer.failing = false;
    const sending = check('POST /v1/admin/welcome-email/send', await call('POST', '/v1/admin/welcome-email/send', { token: admin.token }));
    expect(sending.body.queued).toBe(welcome.body.waiting);
    check('POST /v1/admin/welcome-email/send', await call('POST', '/v1/admin/welcome-email/send', { token })); // not an administrator
    check('POST /v1/admin/welcome-email/send', await call('POST', '/v1/admin/welcome-email/send'));
    await h.services.outbox.idle();

    // unsubscribing, with the link in a welcome email: as the mail program's button does it, as the page does, and undone
    const oneClick = new URL(h.mailer.sent.findLast((m) => m.kind === 'welcome' && m.to === ADMIN)!.unsubscribeUrl!);
    const unsubscribeToken = oneClick.searchParams.get('token')!;
    check('POST /v1/email/unsubscribe', await call('POST', oneClick.pathname + oneClick.search));
    check('POST /v1/email/unsubscribe', await call('POST', '/v1/email/unsubscribe', { body: { token: unsubscribeToken } }));
    check('POST /v1/email/unsubscribe', await call('POST', '/v1/email/unsubscribe', { body: { token: `${unsubscribeToken}x` } }));
    check('POST /v1/email/resubscribe', await call('POST', '/v1/email/resubscribe', { body: { token: unsubscribeToken } }));
    check('POST /v1/email/resubscribe', await call('POST', '/v1/email/resubscribe', { body: {} }));

    // messages: an account writes to the administrators, who answer
    const noConversation = 'conv_00000000000000000000';
    check('GET /v1/conversations', await call('GET', '/v1/conversations', { token }));
    check('GET /v1/conversations', await call('GET', '/v1/conversations', { token: apiKey })); // 403: a session only
    check('GET /v1/conversations', await call('GET', '/v1/conversations'));
    check('POST /v1/conversations', await call('POST', '/v1/conversations', { token, body: { subject: 'Payouts', message: ' ' } }));
    const started = check(
      'POST /v1/conversations',
      await call('POST', '/v1/conversations', { token, body: { subject: 'Payouts to a bank in Canada', message: 'Can my earnings be paid there?' } }),
    );
    expect(started.status).toBe(201);
    const conversation = `/v1/conversations/${started.body.conversation.id}`;
    check('GET /v1/conversations/{id}', await call('GET', conversation, { token }));
    check('GET /v1/conversations/{id}', await call('GET', `/v1/conversations/${noConversation}`, { token }));
    check('POST /v1/conversations/{id}/messages', await call('POST', `${conversation}/messages`, { token, body: { message: 'It is a credit union.' } }));
    check('POST /v1/conversations/{id}/messages', await call('POST', `${conversation}/messages`, { token, body: {} }));
    check('POST /v1/conversations/{id}/messages', await call('POST', `/v1/conversations/${noConversation}/messages`, { token, body: { message: 'Hello' } }));
    const answered = `/v1/admin/conversations/${started.body.conversation.id}`;
    check('GET /v1/admin/conversations', await call('GET', '/v1/admin/conversations', { token: admin.token }));
    check('GET /v1/admin/conversations', await call('GET', '/v1/admin/conversations', { token })); // not an administrator
    check('GET /v1/admin/conversations/{id}', await call('GET', answered, { token: admin.token }));
    check('GET /v1/admin/conversations/{id}', await call('GET', `/v1/admin/conversations/${noConversation}`, { token: admin.token }));
    check('POST /v1/admin/conversations/{id}/messages', await call('POST', `${answered}/messages`, { token: admin.token, body: { message: 'Yes.' } }));
    check('POST /v1/admin/conversations/{id}/messages', await call('POST', `${answered}/messages`, { token: admin.token, body: { message: '' } }));
    check('POST /v1/admin/conversations/{id}/messages', await call('POST', `${answered}/messages`, { token, body: { message: 'Yes.' } })); // not an administrator
    const read = check('GET /v1/conversations/{id}', await call('GET', conversation, { token }));
    expect(read.body.conversation).toMatchObject({ messages: 3, lastFrom: 'admin', unread: false });

    // private AI: an admin adds a customer, whose router reports its machines and downloads with the license key
    check('GET /v1/admin/customers', await call('GET', '/v1/admin/customers', { token })); // 403: not an admin
    const added = check(
      'POST /v1/admin/customers',
      await call('POST', '/v1/admin/customers', { token: admin.token, body: { name: 'Analytical Engines', contactEmail: 'it@example.com' } }),
    );
    expect(added.status).toBe(201);
    check('POST /v1/admin/customers', await call('POST', '/v1/admin/customers', { token: admin.token, body: { name: ' ' } }));
    const customer = `/v1/admin/customers/${added.body.customer.id}`;
    const license: string = added.body.licenseKey;
    const routerReport = (body: unknown, token = license) => call('POST', '/v1/router/report', { token, body });
    check('POST /v1/router/report', await routerReport({ router_id: 'k3h8q2m4zt', machines: 5 }));
    check('POST /v1/router/report', await routerReport({ router_id: 'not an id', machines: 5 }));
    check('POST /v1/router/report', await routerReport({ router_id: 'k3h8q2m4zt', machines: 5 }, apiKey));
    check('GET /v1/downloads/link', await call('GET', '/v1/downloads/link?platform=linux-amd64', { token: license }));
    check('GET /v1/downloads/file', await file('platform=linux-amd64', license));
    check('GET /v1/admin/customers', await call('GET', '/v1/admin/customers', { token: admin.token }));
    check('GET /v1/admin/customers/{id}', await call('GET', customer, { token: admin.token }));
    check('GET /v1/admin/customers/{id}', await call('GET', '/v1/admin/customers/cust_00000000000000000000', { token: admin.token }));
    check('PATCH /v1/admin/customers/{id}', await call('PATCH', customer, { token: admin.token, body: { status: 'suspended' } }));
    check('PATCH /v1/admin/customers/{id}', await call('PATCH', customer, { token: admin.token, body: {} }));
    check('POST /v1/router/report', await routerReport({ router_id: 'k3h8q2m4zt', machines: 5 })); // 403: suspended
    check('POST /v1/admin/customers/{id}/license', await call('POST', `${customer}/license`, { token: admin.token }));
    check('DELETE /v1/admin/customers/{id}', await call('DELETE', customer, { token: admin.token }));
    check('DELETE /v1/admin/customers/{id}', await call('DELETE', customer, { token: admin.token }));

    // password reset, to the password set by the change above
    check('POST /v1/auth/password-reset', await call('POST', '/v1/auth/password-reset', { body: { email } }));
    check('POST /v1/auth/password-reset', await call('POST', '/v1/auth/password-reset', { body: { email: 'not an address' } }));
    const contact = { name: 'Ada', email: 'ada@example.com', company: 'Analytical Engines', machines: 40, message: 'Hello' };
    check('POST /v1/contact', await call('POST', '/v1/contact', { body: contact }));
    check('POST /v1/contact', await call('POST', '/v1/contact', { body: { ...contact, company: '' } }));
    const resetLink = await h.linkToken(email, 'reset-password');
    const confirmReset = (password: string) => call('POST', '/v1/auth/password-reset/confirm', { body: { token: resetLink, password } });
    check('POST /v1/auth/password-reset/confirm', await confirmReset('short'));
    token = check('POST /v1/auth/password-reset/confirm', await confirmReset(`${password}!`)).body.session.token;

    // removal
    check('DELETE /v1/machines/{id}', await call('DELETE', `/v1/machines/${machineId}`, { token }));
    check('DELETE /v1/machines/{id}', await call('DELETE', `/v1/machines/${machineId}`, { token }));
    check('GET /v1/machines/{id}/usage', await call('GET', `/v1/machines/${machineId}/usage`, { token })); // still readable
    check('DELETE /v1/account/api-keys/{keyId}', await call('DELETE', `/v1/account/api-keys/${created.body.apiKey.id}`, { token }));
    check('DELETE /v1/account/api-keys/{keyId}', await call('DELETE', `/v1/account/api-keys/${created.body.apiKey.id}`, { token }));
    check('DELETE /v1/account', await call('DELETE', '/v1/account', { token, body: { password } })); // 401: changed above
    check('DELETE /v1/account', await call('DELETE', '/v1/account', { token, body: { password: `${password}!` } }));

    // Every operation was seen succeeding (or redirecting, as GET /v1/downloads/file does).
    const succeeded = [...operations.keys()].filter((op) => ![...seen].some((s) => s.startsWith(`${op} 2`) || s.startsWith(`${op} 3`)));
    expect(succeeded).toEqual([]);
    // And the error cases above really were errors of the documented kinds.
    for (const expected of [
      'POST /v1/auth/signup 400',
      'POST /v1/auth/signup 409',
      'POST /v1/auth/login 401',
      'POST /v1/auth/verify-email 400',
      'POST /v1/auth/password-reset 400',
      'POST /v1/auth/password-reset/confirm 400',
      'POST /v1/contact 400',
      'POST /v1/account/verification-email 409',
      'POST /v1/account/api-keys 403',
      'POST /v1/machines 403',
      'GET /v1/account 401',
      'PATCH /v1/account 400',
      'PATCH /v1/account 401',
      'POST /v1/account/password 401',
      'GET /v1/account/api-keys 403',
      'POST /v1/machines 400',
      'GET /v1/machines/{id} 404',
      'PATCH /v1/machines/{id} 400',
      'PUT /v1/machines/{id}/models 400',
      'PUT /v1/machines/{id}/models 404',
      'POST /v1/chat/completions 404',
      'POST /v1/chat/completions 400',
      'GET /v1/memories 400',
      'DELETE /v1/memories/{memoryId} 404',
      'POST /v1/playground/chat/completions 400',
      'POST /v1/playground/chat/completions 403',
      'POST /v1/playground/chat/completions 404',
      'GET /v1/machines/{id}/requests 400',
      'GET /v1/machines/{id}/usage 400',
      'GET /v1/usage 400',
      'GET /v1/earnings 400',
      'GET /v1/requests/{requestId} 404',
      'GET /v1/downloads 503',
      'GET /v1/downloads/link 400',
      'GET /v1/downloads/link 404',
      'GET /v1/downloads/link 503',
      'GET /v1/downloads/file 302',
      'GET /v1/downloads/file 400',
      'GET /v1/downloads/file 401',
      'GET /v1/downloads/file 404',
      'POST /v1/downloads/code 401',
      'POST /v1/downloads/code 503',
      'POST /v1/requests/{requestId}/usage 400',
      'POST /v1/requests/{requestId}/usage 409',
      'DELETE /v1/machines/{id} 404',
      'DELETE /v1/account/api-keys/{keyId} 404',
      'DELETE /v1/account 401',
      'POST /v1/billing/checkout 400',
      'POST /v1/billing/checkout 403',
      'GET /v1/billing/payments 400',
      'GET /v1/billing/payments/{id} 404',
      'GET /v1/payouts 401',
      'POST /v1/payouts/onboarding 403',
      'POST /v1/payouts/dashboard 403',
      'POST /v1/payouts/dashboard 409',
      'POST /v1/billing/webhooks/stripe 400',
      'POST /v1/billing/webhooks/btcpay 400',
      'GET /v1/admin/machines 400',
      'GET /v1/admin/machines 401',
      'GET /v1/admin/machines 403',
      'GET /v1/admin/users 401',
      'GET /v1/admin/users 403',
      'GET /v1/admin/emails 400',
      'GET /v1/admin/emails 401',
      'GET /v1/admin/emails 403',
      'GET /v1/admin/welcome-email 401',
      'GET /v1/admin/welcome-email 403',
      'POST /v1/admin/welcome-email/test 403',
      'POST /v1/admin/welcome-email/test 503',
      'POST /v1/admin/welcome-email/send 401',
      'POST /v1/admin/welcome-email/send 403',
      'POST /v1/email/unsubscribe 400',
      'POST /v1/email/resubscribe 400',
      'GET /v1/conversations 401',
      'GET /v1/conversations 403',
      'POST /v1/conversations 400',
      'GET /v1/conversations/{id} 404',
      'POST /v1/conversations/{id}/messages 400',
      'POST /v1/conversations/{id}/messages 404',
      'GET /v1/admin/conversations 403',
      'GET /v1/admin/conversations/{id} 404',
      'POST /v1/admin/conversations/{id}/messages 400',
      'POST /v1/admin/conversations/{id}/messages 403',
      'GET /v1/admin/customers 403',
      'POST /v1/admin/customers 400',
      'GET /v1/admin/customers/{id} 404',
      'PATCH /v1/admin/customers/{id} 400',
      'DELETE /v1/admin/customers/{id} 404',
      'POST /v1/router/report 400',
      'POST /v1/router/report 401',
      'POST /v1/router/report 403',
    ]) {
      expect(seen, expected).toContain(expected);
    }
  });
});
