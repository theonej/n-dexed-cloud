// The welcome email (email/welcome.ts): once to each account with a confirmed
// address, as soon as it is confirmed, or when an administrator sends it from
// the Emails page to those that have not had it; and the local preview of the
// emails the dev server would send (scripts/devEmails.ts).

import { randomBytes } from 'node:crypto';
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { DEV_MAILBOX_SIZE, DevMailbox, devEmailRoutes } from '../scripts/devEmails.js';
import { key } from '../src/db/table.js';
import { welcomeEmail } from '../src/email/messages.js';
import { PAGE_SCRIPTS } from '../src/web/account/scripts.js';
import { type Harness, startHarness } from './support/harness.js';

const ADMIN = 'root@example.com';

const harnesses: Harness[] = [];
afterEach(async () => {
  // A second task of the service closes before the first, which owns the table.
  for (const h of harnesses.splice(0).reverse()) await h.close();
});

/** A service of its own, so that the accounts each test counts are its own. */
async function fresh(overrides: Parameters<typeof startHarness>[0] = {}) {
  const h = await startHarness({ adminEmails: [ADMIN], ...overrides });
  harnesses.push(h);
  return h;
}

const unique = (name: string) => `${name}-${randomBytes(3).toString('hex')}@example.com`;
const welcomes = (h: Harness) => h.mailer.sent.filter((m) => m.kind === 'welcome');
const status = async (h: Harness, token: string) => (await h.call('GET', '/v1/admin/welcome-email', { token })).body;
/** Sends it, and waits until every email is out. */
async function send(h: Harness, token: string) {
  const res = await h.call('POST', '/v1/admin/welcome-email/send', { token });
  await h.services.outbox.idle();
  return res;
}

/**
 * An account confirmed before the welcome was sent on confirming, which has
 * not had it: it signs up, is confirmed and welcomed, and then forgets it.
 */
async function legacy(h: Harness, email?: string) {
  const a = await h.signup(email);
  await h.services.outbox.idle();
  await h.dynamo.db.doc.send(
    new UpdateCommand({ TableName: h.dynamo.db.table, Key: key.account(a.account.id), UpdateExpression: 'REMOVE welcomedAt' }),
  );
  return a;
}
/** Forgets the emails sent so far, so that a test counts only its own. */
const forget = (h: Harness) => void h.mailer.sent.splice(0);

const LINKS = {
  faqUrl: 'https://cloud.example.org/#faq',
  messagesUrl: 'https://cloud.example.org/messages',
  unsubscribe: { page: 'https://cloud.example.org/unsubscribe#t0k', oneClick: 'https://cloud.example.org/v1/email/unsubscribe?token=t0k' },
};

describe('the welcome email', () => {
  it('shows their address, and links to the FAQ and to their Messages page', () => {
    const email = welcomeEmail({ to: 'ada@example.com', accountId: 'acct_1', ...LINKS });
    expect(email).toMatchObject({ kind: 'welcome', to: 'ada@example.com', accountId: 'acct_1', subject: 'Welcome to n-dexed cloud' });
    for (const body of [email.text, email.html]) {
      expect(body).toContain('you sign in with ada@example.com');
      expect(body).toContain(LINKS.faqUrl);
      expect(body).toContain(LINKS.messagesUrl);
    }
    expect(email.text).toContain(`Read the FAQ: ${LINKS.faqUrl}`);
    expect(email.html).toMatch(new RegExp(`<a href="${LINKS.faqUrl}"[^>]*>Read the FAQ&nbsp;&rarr;</a>`));
    expect(email.html).toMatch(new RegExp(`<a href="${LINKS.messagesUrl}"[^>]*>Write to us&nbsp;&rarr;</a>`));
    // Styled like the website: its label above the title, and the name kept on one line.
    expect(email.html).toContain('text-transform:uppercase;line-height:1.4">Getting started</p>');
    expect(email.html).toContain('Welcome to <span style="white-space:nowrap">n-dexed</span> cloud</h1>');
    expect(email.html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">');
    expect(email.html).not.toMatch(/<svg|<style|<link/);
    // An address is text, never markup.
    expect(welcomeEmail({ to: '"<b>"@example.com', accountId: 'acct_1', ...LINKS }).html).not.toContain('<b>');
  });
});

describe('on confirming an address', () => {
  it('welcomes a new account once its address is confirmed, and never again', async () => {
    const h = await fresh({ publicUrl: 'https://cloud.example.org' });
    const root = await h.signup(ADMIN);
    const ada = await h.signup(unique('ada'), undefined, { verify: false });
    expect((await h.inbox(ada.email)).filter((m) => m.kind === 'welcome')).toHaveLength(0);

    const verified = await h.call('POST', '/v1/auth/verify-email', { body: { token: await h.linkToken(ada.email, 'verify-email') } });
    expect(verified.status).toBe(200);
    const mine = (await h.inbox(ada.email)).filter((m) => m.kind === 'welcome');
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ accountId: ada.account.id, subject: 'Welcome to n-dexed cloud' });
    expect(mine[0]!.text).toContain(`you sign in with ${ada.email}`);
    expect(mine[0]!.text).toContain(LINKS.faqUrl);
    expect(await status(h, root.token)).toMatchObject({ confirmed: 2, welcomed: 2, waiting: 0 });

    // A new address, confirmed, and a password reset: still the one welcome.
    const moved = unique('ada-new');
    await h.call('PATCH', '/v1/account', { token: ada.token, body: { email: moved, currentPassword: ada.password } });
    expect((await h.call('POST', '/v1/auth/verify-email', { body: { token: await h.linkToken(moved, 'verify-email') } })).status).toBe(200);
    await h.call('POST', '/v1/auth/password-reset', { body: { email: moved } });
    const reset = await h.call('POST', '/v1/auth/password-reset/confirm', {
      body: { token: await h.linkToken(moved, 'reset-password'), password: 'another horse battery' },
    });
    expect(reset.status).toBe(200);
    await h.services.outbox.idle();
    expect(welcomes(h).filter((m) => m.accountId === ada.account.id)).toHaveLength(1);
    // Nor does sending it from the Emails page reach it.
    expect((await send(h, root.token)).body.queued).toBe(0);
  });

  it('welcomes an account that confirms a new address before it confirmed the first, at the new one', async () => {
    const h = await fresh();
    const bob = await h.signup(unique('bob'), undefined, { verify: false });
    const moved = unique('bob-new');
    await h.call('PATCH', '/v1/account', { token: bob.token, body: { email: moved, currentPassword: bob.password } });
    expect((await h.call('POST', '/v1/auth/verify-email', { body: { token: await h.linkToken(moved, 'verify-email') } })).status).toBe(200);
    await h.services.outbox.idle();
    expect(welcomes(h).map((m) => m.to)).toEqual([moved]);
  });

  it('welcomes an account whose address a password-reset link confirms', async () => {
    const h = await fresh();
    const cy = await h.signup(unique('cy'), undefined, { verify: false });
    await h.call('POST', '/v1/auth/password-reset', { body: { email: cy.email } });
    const reset = await h.call('POST', '/v1/auth/password-reset/confirm', {
      body: { token: await h.linkToken(cy.email, 'reset-password'), password: 'another horse battery' },
    });
    expect(reset.body.account.emailVerified).toBe(true);
    await h.services.outbox.idle();
    expect(welcomes(h).map((m) => m.to)).toEqual([cy.email]);
  });

  it('leaves an account waiting when its welcome fails, for the Emails page to send it', async () => {
    const h = await fresh();
    const root = await h.signup(ADMIN);
    const dee = await h.signup(unique('dee'), undefined, { verify: false });
    const token = await h.linkToken(dee.email, 'verify-email');
    h.mailer.failing = true;
    expect((await h.call('POST', '/v1/auth/verify-email', { body: { token } })).status).toBe(200);
    await h.services.outbox.idle();
    h.mailer.failing = false;
    expect(welcomes(h).filter((m) => m.to === dee.email)).toHaveLength(0);
    expect(await status(h, root.token)).toMatchObject({ confirmed: 2, welcomed: 1, waiting: 1 });
    expect((await send(h, root.token)).body.queued).toBe(1);
    expect(welcomes(h).filter((m) => m.to === dee.email)).toHaveLength(1);
  });
});

describe('sending it from the Emails page', () => {
  it('counts the confirmed accounts, then sends it once to each that has not had it, and records each', async () => {
    const h = await fresh({ publicUrl: 'https://cloud.example.org' });
    const root = await legacy(h, ADMIN);
    const ada = await legacy(h, unique('ada'));
    const bob = await legacy(h, unique('bob'));
    await h.signup(unique('eve'), undefined, { verify: false });
    const cy = await h.signup(unique('cy')); // welcomed on confirming
    await h.services.outbox.idle();
    forget(h);

    const before = await status(h, root.token);
    expect(before).toEqual({ object: 'welcome_email', subject: 'Welcome to n-dexed cloud', confirmed: 4, welcomed: 1, waiting: 3, unsubscribed: 0, sending: false });
    const res = await send(h, root.token);
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ ...before, sending: true, queued: 3 });

    const sent = welcomes(h);
    expect(sent.map((m) => m.to).sort()).toEqual([ADMIN, ada.email, bob.email].sort());
    expect(sent.map((m) => m.to)).not.toContain(cy.email);
    const toAda = sent.find((m) => m.to === ada.email)!;
    expect(toAda).toMatchObject({ accountId: ada.account.id, subject: 'Welcome to n-dexed cloud' });
    expect(toAda.text).toContain(`you sign in with ${ada.email}`);
    expect(toAda.text).toContain(LINKS.faqUrl);
    expect(toAda.text).toContain(LINKS.messagesUrl);

    expect(await status(h, root.token)).toMatchObject({ confirmed: 4, welcomed: 4, waiting: 0, sending: false });
    const log = await h.call('GET', '/v1/admin/emails', { token: root.token });
    const recorded = log.body.data.filter((e: { kind: string }) => e.kind === 'welcome');
    // Each account's, on confirming or sent from here.
    expect(recorded.map((e: { to: string }) => e.to).sort()).toEqual([ADMIN, ADMIN, ada.email, ada.email, bob.email, bob.email, cy.email].sort());
    expect(recorded.every((e: { status: string }) => e.status === 'sent')).toBe(true);
    const item = await h.dynamo.db.doc.send(new GetCommand({ TableName: h.dynamo.db.table, Key: key.account(ada.account.id) }));
    expect(item.Item?.welcomedAt).toEqual(expect.any(String));
  });

  it('never sends an account a second one', async () => {
    const h = await fresh();
    const root = await legacy(h, ADMIN);
    await legacy(h, unique('ada'));
    forget(h);
    await send(h, root.token);
    expect(welcomes(h)).toHaveLength(2);

    const again = await send(h, root.token);
    expect(again.body).toMatchObject({ waiting: 0, queued: 0 });
    expect(welcomes(h)).toHaveLength(2);
  });

  it('sends each account one, even when two tasks of the service send it at once', async () => {
    const h = await fresh();
    const other = await startHarness({ adminEmails: [ADMIN] }, { dynamo: h.dynamo, config: h.config });
    harnesses.push(other);
    const root = await legacy(h, ADMIN);
    const others: Awaited<ReturnType<typeof legacy>>[] = [];
    for (const n of ['ada', 'bob', 'cy', 'dee']) others.push(await legacy(h, unique(n)));
    forget(h);

    const [a, b] = await Promise.all([
      h.call('POST', '/v1/admin/welcome-email/send', { token: root.token }),
      other.call('POST', '/v1/admin/welcome-email/send', { token: root.token }),
    ]);
    expect([a.status, b.status]).toEqual([202, 202]);
    await Promise.all([h.services.outbox.idle(), other.services.outbox.idle()]);
    const sent = [...welcomes(h), ...welcomes(other)].map((m) => m.to).sort();
    expect(sent).toEqual([ADMIN, ...others.map((o) => o.email)].sort());
  });

  it('gives an account back when its email fails, so that the next send tries it again', async () => {
    const h = await fresh();
    const root = await legacy(h, ADMIN);
    await legacy(h, unique('ada'));
    forget(h);
    h.mailer.failing = true;
    expect((await send(h, root.token)).body.queued).toBe(2);
    expect(welcomes(h)).toHaveLength(0);
    expect(await status(h, root.token)).toMatchObject({ welcomed: 0, waiting: 2 });
    const log = await h.call('GET', '/v1/admin/emails', { token: root.token });
    expect(log.body.data.filter((e: { kind: string; status: string }) => e.kind === 'welcome' && e.status === 'failed')).toHaveLength(2);

    h.mailer.failing = false;
    expect((await send(h, root.token)).body.queued).toBe(2);
    expect(welcomes(h)).toHaveLength(2);
    expect(await status(h, root.token)).toMatchObject({ welcomed: 2, waiting: 0 });
  });

  it('stops before its next email when the service shuts down, and leaves the rest waiting', async () => {
    const h = await fresh();
    await legacy(h, ADMIN);
    await legacy(h, unique('ada'));
    await legacy(h, unique('bob'));
    forget(h);
    const started = await h.services.welcome.start();
    expect(started.queued).toBe(3);
    // The first email is on its way.
    h.services.state.draining = true;
    await h.services.outbox.idle();
    h.services.state.draining = false;
    expect(welcomes(h)).toHaveLength(1);
    expect(await h.services.welcome.status()).toMatchObject({ welcomed: 1, waiting: 2, sending: false });
  });

  it('claims an account only while it has that address, confirmed, and only once', async () => {
    const h = await fresh();
    const accounts = h.services.accounts;
    const ada = await legacy(h, unique('ada'));
    const eve = await h.signup(unique('eve'), undefined, { verify: false });
    expect(await accounts.claimWelcome(ada.account.id, unique('other'))).toBeNull();
    expect(await accounts.claimWelcome(eve.account.id, eve.email)).toBeNull();
    expect(await accounts.claimWelcome('acct_00000000000000000000', ada.email)).toBeNull();

    const at = await accounts.claimWelcome(ada.account.id, ada.email.toUpperCase());
    expect(at).toEqual(expect.any(String));
    expect(await accounts.claimWelcome(ada.account.id, ada.email)).toBeNull();
    await accounts.releaseWelcome(ada.account.id, '2000-01-01T00:00:00.000Z'); // not its claim
    expect(await accounts.claimWelcome(ada.account.id, ada.email)).toBeNull();
    await accounts.releaseWelcome(ada.account.id, at!);
    expect(await accounts.claimWelcome(ada.account.id, ada.email)).toEqual(expect.any(String));
  });
});

describe('sending yourself one', () => {
  it('emails your own address, without counting it as your welcome', async () => {
    const h = await fresh();
    const root = await legacy(h, ADMIN);
    forget(h);
    const res = await h.call('POST', '/v1/admin/welcome-email/test', { token: root.token });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ object: 'welcome_email_test', to: ADMIN });
    const mine = (await h.inbox(ADMIN)).filter((m) => m.kind === 'welcome');
    expect(mine).toHaveLength(1);
    expect(mine[0]!.text).toContain(`you sign in with ${ADMIN}`);
    expect(await status(h, root.token)).toMatchObject({ confirmed: 1, welcomed: 0, waiting: 1 });

    h.mailer.failing = true;
    const failed = await h.call('POST', '/v1/admin/welcome-email/test', { token: root.token });
    expect(failed.status).toBe(503);
    expect(failed.body.error.code).toBe('email_unavailable');
  });
});

describe('access', () => {
  it('is for the administrators only, signed in with a session', async () => {
    const h = await fresh();
    const root = await legacy(h, ADMIN);
    const ada = await legacy(h, unique('ada'));
    const apiKey = (await h.call('POST', '/v1/account/api-keys', { token: root.token, body: { name: 'cli' } })).body.key as string;
    forget(h);
    for (const [method, path] of [
      ['GET', '/v1/admin/welcome-email'],
      ['POST', '/v1/admin/welcome-email/test'],
      ['POST', '/v1/admin/welcome-email/send'],
    ] as const) {
      expect((await h.call(method, path)).status, `${method} ${path}`).toBe(401);
      const notAdmin = await h.call(method, path, { token: ada.token });
      expect(notAdmin.status, `${method} ${path}`).toBe(403);
      expect(notAdmin.body.error.code).toBe('admin_only');
      expect((await h.call(method, path, { token: apiKey })).status, `${method} ${path}`).toBe(403);
    }
    await h.services.outbox.idle();
    expect(welcomes(h)).toHaveLength(0);
  });
});

describe('the Emails page', () => {
  it('offers it, asks before sending it, and calls the documented endpoints', async () => {
    const h = await fresh();
    const page = await h.call('GET', '/emails', { headers: { accept: 'text/html' } });
    expect(page.body).toContain('“Welcome to n-dexed cloud” goes once to each account with a confirmed address');
    expect(page.body).toContain('id="welcome-send"');
    expect(page.body).toContain('id="welcome-test"');
    expect(page.body).toContain('<dialog id="confirm-dialog"');
    expect(page.body).toContain('<option value="welcome">Welcome</option>');
    expect(PAGE_SCRIPTS.emails).toContain('api("GET", "/v1/admin/welcome-email", undefined, token)');
    expect(PAGE_SCRIPTS.emails).toContain('api("POST", "/v1/admin/welcome-email/send", undefined, token)');
    expect(PAGE_SCRIPTS.emails).toContain('api("POST", "/v1/admin/welcome-email/test", undefined, token)');
  });
});

describe('the local preview', () => {
  const BASE = 'http://127.0.0.1:8080';
  const preview = (to: string) =>
    welcomeEmail({
      to,
      accountId: 'acct_preview',
      faqUrl: `${BASE}/#faq`,
      messagesUrl: `${BASE}/messages`,
      unsubscribe: { page: `${BASE}/unsubscribe#t0k`, oneClick: `${BASE}/v1/email/unsubscribe?token=t0k` },
    });

  async function devApp() {
    const lines: string[] = [];
    const mailbox = new DevMailbox(BASE, (line) => lines.push(line));
    const app = Fastify();
    devEmailRoutes(app, mailbox, preview);
    await app.ready();
    return { app, mailbox, lines };
  }

  it('keeps what the dev server sends, and shows each email as it was sent', async () => {
    const { app, mailbox, lines } = await devApp();
    const email = preview('ada@example.com');
    await mailbox.send(email);
    expect(lines.join('\n')).toContain(`see it at ${BASE}/dev/emails/1`);

    const list = await app.inject('/dev/emails');
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain('<a href="/dev/emails/1">Welcome to n-dexed cloud</a>');
    expect(list.body).toContain('ada@example.com');

    const html = await app.inject('/dev/emails/1');
    expect(html.body).toBe(email.html);
    expect(html.headers['content-type']).toBe('text/html; charset=utf-8');
    // The email's own inline styles, which the site's pages forbid, apply here.
    expect(html.headers['content-security-policy']).toContain("style-src 'unsafe-inline'");
    expect(html.headers['content-security-policy']).toContain("default-src 'none'");
    const text = await app.inject('/dev/emails/1?format=text');
    expect(text.body).toBe(email.text);
    expect(text.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect((await app.inject('/dev/emails/2')).statusCode).toBe(404);
    await app.close();
  });

  it('previews the welcome email for any address without sending it', async () => {
    const { app, mailbox } = await devApp();
    const res = await app.inject('/dev/emails/welcome?to=bob%40example.com');
    expect(res.body).toBe(preview('bob@example.com').html);
    expect((await app.inject('/dev/emails/welcome')).body).toContain('you sign in with you@example.com');
    expect((await app.inject('/dev/emails/welcome?to=bob%40example.com&format=text')).body).toBe(preview('bob@example.com').text);
    expect(mailbox.kept).toHaveLength(0);
    await app.close();
  });

  it(`keeps the newest ${DEV_MAILBOX_SIZE}`, async () => {
    const mailbox = new DevMailbox(BASE, () => {});
    for (let i = 0; i <= DEV_MAILBOX_SIZE; i++) await mailbox.send(preview(`n${i}@example.com`));
    expect(mailbox.kept).toHaveLength(DEV_MAILBOX_SIZE);
    expect(mailbox.kept[0]!.n).toBe(2);
  });
});
