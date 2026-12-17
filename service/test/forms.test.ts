// The form tokens and the trap field of the forms that send email or create
// accounts (auth/forms.ts): sign-up, password reset and the message to sales
// are refused without a token, or sooner than a person could fill them in,
// and a form with the trap filled in sends nothing.

import { randomBytes } from 'node:crypto';
import vm from 'node:vm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FormTokens } from '../src/auth/forms.js';
import { loadConfig } from '../src/config.js';
import { FORM_CHECK_JS } from '../src/web/shared.js';
import { type Harness, startHarness } from './support/harness.js';

const SECRET = 'x'.repeat(32);
const OPTS = { waitSeconds: 3, ttlSeconds: 3600, required: true };
const NOW = Date.UTC(2026, 11, 17, 12);

describe('FormTokens', () => {
  const forms = new FormTokens(SECRET, OPTS);

  it('takes a token once it is old enough, until it runs out', () => {
    const { token, waitSeconds, expiresInSeconds } = forms.issue(NOW);
    expect(token).toMatch(/^[0-9a-z]+\.[A-Za-z0-9_-]{22}$/);
    expect([waitSeconds, expiresInSeconds]).toEqual([3, 3600]);
    expect(forms.check(token, NOW)).toBe('early');
    expect(forms.check(token, NOW + 2_999)).toBe('early');
    expect(forms.check(token, NOW + 3_000)).toBe('ok');
    expect(forms.check(token, NOW + 3_599_999)).toBe('ok');
    expect(forms.check(token, NOW + 3_600_000)).toBe('expired');
  });

  it('refuses tokens it did not issue', () => {
    const { token } = forms.issue(NOW);
    const [stamp, mac] = token.split('.') as [string, string];
    expect(forms.check(undefined, NOW + 10_000)).toBe('missing');
    expect(forms.check('', NOW + 10_000)).toBe('missing');
    expect(forms.check(42, NOW + 10_000)).toBe('invalid');
    expect(forms.check('nonsense', NOW + 10_000)).toBe('invalid');
    // An earlier time, with the same signature.
    expect(forms.check(`${(NOW - 60_000).toString(36)}.${mac}`, NOW + 10_000)).toBe('invalid');
    expect(forms.check(`${stamp}.${mac.slice(0, -1)}${mac.endsWith('A') ? 'B' : 'A'}`, NOW + 10_000)).toBe('invalid');
    // Another deployment's.
    expect(new FormTokens('y'.repeat(32), OPTS).check(token, NOW + 10_000)).toBe('invalid');
  });

  it('is required, after 3 seconds, for 2 hours, unless configured otherwise', () => {
    const base = { JWT_SECRET: SECRET, LOCAL_SECRETS_KEY: randomBytes(32).toString('base64'), TABLE_NAME: 't' };
    const config = loadConfig(base);
    expect([config.requireFormTokens, config.formWaitSeconds, config.formTokenTtlSeconds]).toEqual([true, 3, 7200]);
    const custom = loadConfig({ ...base, REQUIRE_FORM_TOKENS: 'false', FORM_WAIT_SECONDS: '5', FORM_TOKEN_TTL_SECONDS: '600' });
    expect([custom.requireFormTokens, custom.formWaitSeconds, custom.formTokenTtlSeconds]).toEqual([false, 5, 600]);
  });
});

describe('the forms', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness({ requireFormTokens: true, formWaitSeconds: 1 });
  });
  afterAll(async () => {
    await h.close();
  });

  /** A token that can be sent now, as if the page had been open for a minute. */
  const ripe = () => h.services.forms.issue(Date.now() - 60_000).token;
  const contact = (email: string) => ({ name: 'Ada', email, company: 'Analytical Engines', machines: 3 });
  /** The messages to sales from this address so far. */
  const toSales = async (from: string) => (await h.inbox(h.config.salesEmailTo)).filter((m) => m.replyTo === from);

  it('get a token that is not cached, and is good after waitSeconds', async () => {
    const res = await h.call('GET', '/v1/forms/token');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.body).toEqual({ token: expect.any(String), waitSeconds: 1, expiresInSeconds: 7200 });

    const body = { ...contact('wait@example.com'), formToken: res.body.token };
    const early = await h.call('POST', '/v1/contact', { body });
    expect(early.status).toBe(400);
    expect(early.body.error.code).toBe('form_too_soon');
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    expect((await h.call('POST', '/v1/contact', { body })).status).toBe(200);
    expect(await toSales('wait@example.com')).toHaveLength(1);
  });

  it('refuse a request without a token, or with a made-up or old one', async () => {
    const old = h.services.forms.issue(Date.now() - 7201_000).token;
    for (const formToken of [undefined, 'made.up', old]) {
      for (const [path, body] of [
        ['/v1/contact', contact('nobody@example.com')],
        ['/v1/auth/signup', { email: 'nobody@example.com', password: 'correct horse battery' }],
        ['/v1/auth/password-reset', { email: 'nobody@example.com' }],
      ] as const) {
        const res = await h.call('POST', path, { body: { ...body, formToken } });
        expect(res.status, `${path} ${formToken}`).toBe(400);
        expect(res.body.error.code).toBe('invalid_form_token');
        expect(res.body.error.message).toMatch(formToken ? /invalid or has expired/ : /required/);
      }
    }
    expect(await toSales('nobody@example.com')).toEqual([]);
    expect(await h.inbox('nobody@example.com')).toEqual([]);
  });

  it('take a request with a token', async () => {
    const email = `ripe-${Date.now()}@example.com`;
    expect((await h.call('POST', '/v1/auth/signup', { body: { email, password: 'correct horse battery', formToken: ripe() } })).status).toBe(201);
    expect((await h.call('POST', '/v1/auth/password-reset', { body: { email, formToken: ripe() } })).status).toBe(202);
    expect((await h.inbox(email)).map((m) => m.subject)).toEqual([expect.stringMatching(/verify/i), expect.stringMatching(/password/i)]);
  });

  it('send nothing when the trap is filled in, and do not say so', async () => {
    const email = `trap-${Date.now()}@example.com`;
    const sent = await h.call('POST', '/v1/contact', { body: { ...contact(email), formToken: ripe(), trap: 'https://spam.example' } });
    expect(sent.status).toBe(200);
    expect(sent.body).toEqual({ status: 'sent' });
    expect(await toSales(email)).toEqual([]);

    // A trapped sign-up is told what an old token is told, and makes no account.
    const signup = await h.call('POST', '/v1/auth/signup', { body: { email, password: 'correct horse battery', formToken: ripe(), trap: 'x' } });
    expect(signup.status).toBe(400);
    expect(signup.body.error.code).toBe('invalid_form_token');
    expect((await h.call('POST', '/v1/auth/login', { body: { email, password: 'correct horse battery' } })).status).toBe(401);
    expect(await h.inbox(email)).toEqual([]);

    // A trapped reset request for an address in use is accepted, and nothing is sent.
    expect((await h.call('POST', '/v1/auth/signup', { body: { email, password: 'correct horse battery', formToken: ripe(), trap: ' ' } })).status).toBe(201);
    const reset = await h.call('POST', '/v1/auth/password-reset', { body: { email, formToken: ripe(), trap: 'x' } });
    expect(reset.status).toBe(202);
    expect(reset.body).toEqual({ status: 'accepted' });
    expect((await h.inbox(email)).map((m) => m.subject)).toEqual([expect.stringMatching(/verify/i)]);
  });
});

describe("the pages' script", () => {
  /** Runs FORM_CHECK_JS with a fetch that answers each call with the next of these (an Error: out of reach). */
  function page(answers: (object | Error)[]) {
    const asked: string[] = [];
    const fetch = async (url: string) => {
      asked.push(url);
      const next = answers.shift();
      if (!next || next instanceof Error) throw next ?? new Error('no answer');
      return { ok: true, json: async () => next };
    };
    const context = vm.createContext({ fetch, setTimeout, Date, Promise });
    vm.runInContext(`${FORM_CHECK_JS}; globalThis.formCheck = formCheck;`, context);
    const form = (trap: string | null) => ({ elements: { namedItem: () => (trap === null ? null : { value: trap }) } });
    return { asked, formCheck: (trap: string | null = '') => context.formCheck(form(trap)) as Promise<{ formToken: string; trap: string }> };
  }

  it('gets a token when the page opens, and gives it once waitSeconds have passed', async () => {
    const { asked, formCheck } = page([{ token: 'a.b', waitSeconds: 0.2, expiresInSeconds: 7200 }]);
    expect(asked).toEqual(['/v1/forms/token']);
    const started = Date.now();
    expect(await formCheck('')).toEqual({ formToken: 'a.b', trap: '' });
    expect(Date.now() - started).toBeGreaterThanOrEqual(150);
    // Later forms on the page use it again, at once.
    const again = Date.now();
    expect(await formCheck('filled by a bot')).toEqual({ formToken: 'a.b', trap: 'filled by a bot' });
    expect(Date.now() - again).toBeLessThan(100);
    expect(asked).toHaveLength(1);
  });

  it('tries again when the page could not get one, and sends none if it still cannot', async () => {
    const { asked, formCheck } = page([new Error('offline'), { token: 'c.d', waitSeconds: 0, expiresInSeconds: 7200 }, new Error('offline')]);
    expect(await formCheck(null)).toEqual({ formToken: 'c.d', trap: '' });
    expect(asked).toHaveLength(2);

    const offline = page([new Error('offline'), new Error('offline')]);
    expect(await offline.formCheck()).toEqual({ formToken: '', trap: '' });
  });

  it('gets another when its token is about to run out', async () => {
    const { asked, formCheck } = page([
      { token: 'old', waitSeconds: 0, expiresInSeconds: 30 },
      { token: 'new', waitSeconds: 0, expiresInSeconds: 7200 },
    ]);
    expect((await formCheck()).formToken).toBe('new');
    expect(asked).toHaveLength(2);
  });
});
