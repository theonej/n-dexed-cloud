// Unsubscribing from the emails an account can do without (email/unsubscribe.ts,
// routes/unsubscribe.ts): the links in the welcome email, the mail program's
// one-click button (RFC 8058), the /unsubscribe page, and the welcome email
// skipping an account that unsubscribed.

import { randomBytes } from 'node:crypto';
import { SESv2Client, type SendEmailCommand } from '@aws-sdk/client-sesv2';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SesMailer } from '../src/email/mailer.js';
import { UnsubscribeTokens } from '../src/email/unsubscribe.js';
import { PAGE_SCRIPTS } from '../src/web/account/scripts.js';
import { type Harness, startHarness } from './support/harness.js';

const ADMIN = 'root@example.com';

const harnesses: Harness[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const h of harnesses.splice(0)) await h.close();
});

async function fresh(overrides: Parameters<typeof startHarness>[0] = {}) {
  const h = await startHarness({ adminEmails: [ADMIN], ...overrides });
  harnesses.push(h);
  return h;
}

const unique = (name: string) => `${name}-${randomBytes(3).toString('hex')}@example.com`;

/** The welcome email an account would get, as the administrators' test sends it. */
const welcomeFor = (h: Harness, account: { id: string }, email: string) => h.services.welcome.email({ accountId: account.id, email });

/** Posts to a link as a mail program's Unsubscribe button does (RFC 8058). */
function oneClick(url: string, form: 'urlencoded' | 'multipart' = 'urlencoded') {
  if (form === 'multipart') {
    const body = new FormData();
    body.set('List-Unsubscribe', 'One-Click');
    return fetch(url, { method: 'POST', body });
  }
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
}

const unsubscribedAt = async (h: Harness, accountId: string) => (await h.services.accounts.get(accountId))?.unsubscribedAt;

describe('unsubscribe tokens', () => {
  it('name the account, and only this service can make one', () => {
    const tokens = new UnsubscribeTokens('the secret');
    const token = tokens.issue('acct_0123456789abcdef0123');
    expect(token).toMatch(/^acct_0123456789abcdef0123\.[\w-]{32}$/);
    expect(tokens.verify(token)).toBe('acct_0123456789abcdef0123');
    expect(new UnsubscribeTokens('the secret').verify(token)).toBe('acct_0123456789abcdef0123');

    expect(new UnsubscribeTokens('another secret').verify(token)).toBeNull();
    const signature = token.split('.')[1]!;
    expect(tokens.verify(`acct_00000000000000000000.${signature}`)).toBeNull(); // another account's
    expect(tokens.verify(`${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`)).toBeNull();
    expect(tokens.verify(token.slice(0, -1))).toBeNull();
    for (const bad of ['', '.', 'acct_1', `.${signature}`]) expect(tokens.verify(bad), bad).toBeNull();
  });
});

describe('the welcome email', () => {
  it('ends with a link to unsubscribe, and has the one-click headers for mail programs', async () => {
    const h = await fresh({ publicUrl: 'https://cloud.example.org' });
    const ada = await h.signup(unique('ada'));
    const email = welcomeFor(h, ada.account, ada.email);

    const token = h.services.unsubscribes.issue(ada.account.id);
    expect(email.unsubscribeUrl).toBe(`https://cloud.example.org/v1/email/unsubscribe?token=${token}`);
    const page = `https://cloud.example.org/unsubscribe#${token}`;
    expect(email.text).toContain(`Don't want emails like this one? Unsubscribe: ${page}`);
    expect(email.html).toMatch(new RegExp(`Don&#39;t want emails like this one\\? <a href="${page.replace(/[.?]/g, '\\$&')}"[^>]*>Unsubscribe</a>`));
    expect(h.services.unsubscribes.verify(token)).toBe(ada.account.id);
  });

  it('is sent through SES with List-Unsubscribe and List-Unsubscribe-Post headers', async () => {
    const send = vi.spyOn(SESv2Client.prototype, 'send').mockImplementation(async () => ({}));
    const mailer = new SesMailer({ from: 'n-dexed cloud <no-reply@example.com>', region: 'us-east-1' });
    const base = { to: 'ada@example.com', subject: 'Hi', text: 'Hi', html: '<p>Hi</p>' };
    await mailer.send({ ...base, kind: 'welcome', unsubscribeUrl: 'https://cloud.example.org/v1/email/unsubscribe?token=t0k' });
    await mailer.send({ ...base, kind: 'verify_email' });
    mailer.close();

    const [withLink, without] = send.mock.calls.map(([command]) => (command as SendEmailCommand).input.Content!.Simple!);
    expect(withLink!.Headers).toEqual([
      { Name: 'List-Unsubscribe', Value: '<https://cloud.example.org/v1/email/unsubscribe?token=t0k>' },
      { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
    ]);
    expect(without!.Headers).toBeUndefined();
  });

  it('is not sent to an account that unsubscribed, on confirming or from the Emails page, which counts it', async () => {
    const h = await fresh();
    const root = await h.signup(ADMIN); // welcomed on confirming
    const ada = await h.signup(unique('ada'), undefined, { verify: false });
    const link = welcomeFor(h, ada.account, ada.email).unsubscribeUrl!.replace(/^https?:\/\/[^/]+/, h.base);
    expect((await oneClick(link)).status).toBe(200);

    const verify = await h.call('POST', '/v1/auth/verify-email', { body: { token: await h.linkToken(ada.email, 'verify-email') } });
    expect(verify.status).toBe(200);
    await h.services.outbox.idle();
    const welcomedAda = () => h.mailer.sent.filter((m) => m.kind === 'welcome' && m.to === ada.email);
    expect(welcomedAda()).toHaveLength(0);
    const counts = (await h.call('GET', '/v1/admin/welcome-email', { token: root.token })).body;
    expect(counts).toMatchObject({ confirmed: 2, welcomed: 1, waiting: 0, unsubscribed: 1 });
    expect((await h.call('POST', '/v1/admin/welcome-email/send', { token: root.token })).body.queued).toBe(0);
    expect(await h.services.accounts.claimWelcome(ada.account.id, ada.email)).toBeNull();

    // Subscribed again, it is waiting again, and the Emails page reaches it.
    const token = new URL(link).searchParams.get('token');
    expect((await h.call('POST', '/v1/email/resubscribe', { body: { token } })).status).toBe(200);
    expect((await h.call('GET', '/v1/admin/welcome-email', { token: root.token })).body).toMatchObject({ waiting: 1, unsubscribed: 0 });
    expect((await h.call('POST', '/v1/admin/welcome-email/send', { token: root.token })).body.queued).toBe(1);
    await h.services.outbox.idle();
    expect(welcomedAda()).toHaveLength(1);
  });
});

describe('unsubscribing', () => {
  it('works from the mail program, with the form body as urlencoded or multipart, and changes nothing the second time', async () => {
    const h = await fresh();
    const ada = await h.signup(unique('ada'));
    const link = welcomeFor(h, ada.account, ada.email).unsubscribeUrl!.replace(/^https?:\/\/[^/]+/, h.base);

    const res = await oneClick(link);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ object: 'email_subscription', email: ada.email, subscribed: false });
    const first = await unsubscribedAt(h, ada.account.id);
    expect(first).toEqual(expect.any(String));

    const again = await oneClick(link, 'multipart');
    expect(again.status).toBe(200);
    expect(await unsubscribedAt(h, ada.account.id)).toBe(first);
    // No body at all, as some mail programs send it.
    expect((await fetch(link, { method: 'POST' })).status).toBe(200);
  });

  it('works from the page, with the token in a JSON body, and can be undone', async () => {
    const h = await fresh();
    const bob = await h.signup(unique('bob'));
    const token = h.services.unsubscribes.issue(bob.account.id);

    const off = await h.call('POST', '/v1/email/unsubscribe', { body: { token } });
    expect(off.status).toBe(200);
    expect(off.body).toEqual({ object: 'email_subscription', email: bob.email, subscribed: false });
    const on = await h.call('POST', '/v1/email/resubscribe', { body: { token } });
    expect(on.body).toEqual({ object: 'email_subscription', email: bob.email, subscribed: true });
    expect(await unsubscribedAt(h, bob.account.id)).toBeUndefined();
    // Without logging in, and with no session needed.
    expect(off.headers.get('set-cookie')).toBeNull();
  });

  it('refuses a token that is missing, altered or for an account that is gone', async () => {
    const h = await fresh();
    const cy = await h.signup(unique('cy'));
    const token = h.services.unsubscribes.issue(cy.account.id);

    const missing = await h.call('POST', '/v1/email/unsubscribe');
    expect(missing.status).toBe(400);
    for (const bad of [`${token}x`, 'acct_00000000000000000000.nope', 'x'.repeat(201)]) {
      const res = await h.call('POST', '/v1/email/unsubscribe', { body: { token: bad } });
      expect(res.status, bad).toBe(400);
      expect((await h.call('POST', '/v1/email/resubscribe', { body: { token: bad } })).status, bad).toBe(400);
    }
    expect((await h.call('POST', `/v1/email/unsubscribe?token=${encodeURIComponent(`${token}x`)}`)).body.error.code).toBe('invalid_token');
    expect(await unsubscribedAt(h, cy.account.id)).toBeUndefined();

    expect((await h.call('DELETE', '/v1/account', { token: cy.token, body: { password: cy.password } })).status).toBe(204);
    const gone = await h.call('POST', '/v1/email/unsubscribe', { body: { token } });
    expect(gone.status).toBe(400);
    expect(gone.body.error.code).toBe('invalid_token');
    // Nothing was written for the account that is gone.
    expect(await h.services.accounts.get(cy.account.id)).toBeNull();
  });

  it('has a page that unsubscribes as it opens, from the token after "#", and offers to undo it', async () => {
    const h = await fresh();
    const page = await fetch(`${h.base}/unsubscribe`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('<title>Unsubscribe · n-dexed cloud</title>');
    expect(html).toContain('id="toggle"');
    const script = PAGE_SCRIPTS.unsubscribe;
    expect(script).toContain('const token = linkToken();');
    expect(script).toContain('if (token) change("/v1/email/unsubscribe");');
    expect(script).toContain('api("POST", path, { token })');
    expect(script).toContain('change("/v1/email/resubscribe")');
  });
});
