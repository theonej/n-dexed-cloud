// Starts the real app on a random port, backed by an in-process DynamoDB,
// with helpers for calling it over HTTP.

import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { buildApp } from '../../src/app.js';
import { type Config, loadConfig } from '../../src/config.js';
import { LocalCipher } from '../../src/crypto/cipher.js';
import { MemoryMailer } from '../../src/email/mailer.js';
import { ReleaseStore } from '../../src/releases/store.js';
import { type LocalDynamo, startLocalDynamo } from './dynamo.js';
import type { FakeNode } from './fakeNode.js';
import { MemoryReleaseSource } from './releases.js';

export interface Response<T = any> {
  status: number;
  headers: Headers;
  body: T;
}

export type Harness = Awaited<ReturnType<typeof startHarness>>;

/**
 * Starts the app. Pass another harness's dynamo to run a second "task" of the
 * service against the same table, as ECS would with several tasks. Downloads
 * come from a bucket in memory holding two versions, unless releases is given
 * (null turns them off).
 */
export async function startHarness(
  overrides: Partial<Config> = {},
  shared?: { dynamo: LocalDynamo; config: Config },
  opts: { releases?: ReleaseStore | null } = {},
) {
  const dynamo: LocalDynamo = shared?.dynamo ?? (await startLocalDynamo());
  const config: Config = {
    ...loadConfig({
      // Tasks of one deployment share their secrets.
      JWT_SECRET: shared?.config.jwtSecret ?? randomBytes(32).toString('hex'),
      LOCAL_SECRETS_KEY: shared?.config.localSecretsKey?.toString('base64') ?? randomBytes(32).toString('base64'),
      TABLE_NAME: dynamo.db.table,
      ALLOW_PRIVATE_UPSTREAMS: 'true',
      ALLOW_PLAINTEXT_UPSTREAMS: 'true',
      HEALTH_CHECK_ENABLED: 'false',
    }),
    queueTimeoutMs: 3_000,
    leaseTtlMs: 5_000,
    upstreamConnectTimeoutMs: 1_000,
    signupsPerHourPerIp: 10_000,
    loginsPerMinutePerIp: 10_000,
    // Tests send forms at once; test/forms.test.ts turns this back on.
    requireFormTokens: false,
    ...overrides,
  };
  const mailer = new MemoryMailer();
  const releases = opts.releases === undefined ? new ReleaseStore(MemoryReleaseSource.sample()) : opts.releases;
  const { app, services, routes } = buildApp({
    config,
    db: dynamo.db,
    cipher: new LocalCipher(config.localSecretsKey!),
    mailer,
    releases,
    logger: process.env.TEST_LOG ? { level: 'debug' } : false,
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;

  async function call<T = any>(
    method: string,
    path: string,
    opts: { token?: string; body?: unknown; headers?: Record<string, string>; redirect?: 'follow' | 'manual' | 'error' } = {},
  ): Promise<Response<T>> {
    const res = await fetch(base + path, {
      method,
      ...(opts.redirect ? { redirect: opts.redirect } : {}),
      headers: {
        ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...opts.headers,
      },
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    });
    const text = await res.text();
    let body: unknown = text;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      // not JSON (an event stream)
    }
    return { status: res.status, headers: res.headers, body: body as T };
  }

  /** The emails sent to an address so far, oldest first. Waits for those still being sent. */
  async function inbox(email: string) {
    await services.outbox.idle();
    return mailer.sent.filter((m) => m.to === email.toLowerCase());
  }

  /** The token of the newest link to this page sent to the address. */
  async function linkToken(email: string, page: 'verify-email' | 'reset-password'): Promise<string> {
    for (const m of (await inbox(email)).reverse()) {
      const match = m.text.match(new RegExp(`/${page}#([A-Za-z0-9_-]+)`));
      if (match) return match[1]!;
    }
    throw new Error(`no ${page} link was sent to ${email}`);
  }

  let n = 0;
  /** Signs up and, unless verify is false, verifies the address with the emailed link. */
  async function signup(
    email = `user${++n}-${randomBytes(3).toString('hex')}@example.com`,
    password = 'correct horse battery',
    opts: { verify?: boolean } = {},
  ) {
    const res = await call('POST', '/v1/auth/signup', { body: { email, password } });
    if (res.status !== 201) throw new Error(`signup failed: ${res.status} ${JSON.stringify(res.body)}`);
    if (opts.verify !== false) {
      const verified = await call('POST', '/v1/auth/verify-email', { body: { token: await linkToken(email, 'verify-email') } });
      if (verified.status !== 200) throw new Error(`verification failed: ${verified.status} ${JSON.stringify(verified.body)}`);
    }
    return { token: res.body.session.token as string, account: res.body.account, email, password };
  }

  async function registerMachine(token: string, node: FakeNode, extra: Record<string, unknown> = {}) {
    const res = await call('POST', '/v1/machines', {
      token,
      body: { name: `node-${++n}`, endpoint: node.url, auth: { type: 'bearer', apiKey: node.opts.apiKey }, ...extra },
    });
    if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.machine;
  }

  return {
    app,
    services,
    routes,
    config,
    base,
    dynamo,
    call,
    mailer,
    inbox,
    linkToken,
    signup,
    registerMachine,
    async close() {
      await app.close();
      // Emails still going out (a welcome on confirming, say), as on shutdown.
      await services.outbox.idle();
      if (!shared) await dynamo.close();
    },
  };
}

/** Polls until check returns a truthy value. */
export async function eventually<T>(check: () => Promise<T | undefined | false>, timeoutMs = 5_000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > until) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** Reads an SSE response into its data payloads. */
export async function readEvents(res: globalThis.Response): Promise<string[]> {
  const text = await res.text();
  return text
    .split('\n\n')
    .filter((e) => e.startsWith('data: '))
    .map((e) => e.slice(6));
}
