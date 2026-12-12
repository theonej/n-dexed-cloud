// Links sent by email: verifying an address (at sign-up, and when it
// changes) and resetting a password. Emails go to an in-memory mailer.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD_RESETS_PER_EMAIL, VERIFICATION_EMAILS_PER_ACCOUNT } from '../src/services.js';
import { FakeNode } from './support/fakeNode.js';
import { type Harness, startHarness } from './support/harness.js';

const PUBLIC_URL = 'https://api.example.test';
let h: Harness;
let node: FakeNode;

beforeAll(async () => {
  h = await startHarness({ publicUrl: PUBLIC_URL });
  node = await FakeNode.start({ apiKey: 'node-secret-key-0123456789' });
});
afterAll(async () => {
  await node.close();
  await h.close();
});

let n = 0;
const address = (label: string) => `${label}-${++n}-${Date.now()}@example.com`;
const unverified = () => h.signup(address('new'), undefined, { verify: false });
const login = (email: string, password: string) => h.call('POST', '/v1/auth/login', { body: { email, password } });
const verify = (token: string) => h.call('POST', '/v1/auth/verify-email', { body: { token } });
const resend = (token: string) => h.call('POST', '/v1/account/verification-email', { token });
const changeEmail = (u: { token: string; password: string }, email: string) =>
  h.call('PATCH', '/v1/account', { token: u.token, body: { email, currentPassword: u.password } });
const askReset = (email: string) => h.call('POST', '/v1/auth/password-reset', { body: { email } });
const confirmReset = (token: string, password: string) =>
  h.call('POST', '/v1/auth/password-reset/confirm', { body: { token, password } });
const latest = async (email: string) => (await h.inbox(email)).at(-1)!;

describe('verifying the address', () => {
  it('emails a link at sign-up; API keys and machines wait for it', async () => {
    const u = await unverified();
    expect(u.account).toMatchObject({ emailVerified: false, pendingEmail: null });
    const mail = await latest(u.email);
    expect(mail.subject).toBe('Verify your email address for n-dexed cloud');
    // The token follows "#", so it never reaches a server or proxy log.
    expect(mail.text).toMatch(new RegExp(`\\n${PUBLIC_URL}/verify-email#[A-Za-z0-9_-]{43}\\n`));
    expect(mail.html).toContain(`href="${PUBLIC_URL}/verify-email#`);

    const key = await h.call('POST', '/v1/account/api-keys', { token: u.token, body: { name: 'ci' } });
    expect(key.status).toBe(403);
    expect(key.body.error.code).toBe('email_not_verified');
    const machine = await h.call('POST', '/v1/machines', {
      token: u.token,
      body: { name: 'm', endpoint: node.url, auth: { type: 'bearer', apiKey: node.opts.apiKey } },
    });
    expect(machine.status).toBe(403);
    expect(machine.body.error.code).toBe('email_not_verified');

    const token = await h.linkToken(u.email, 'verify-email');
    const done = await verify(token);
    expect(done.status).toBe(200);
    expect(done.body.account).toMatchObject({ email: u.email, emailVerified: true, pendingEmail: null });
    expect((await h.call('GET', '/v1/account', { token: u.token })).body.emailVerified).toBe(true);
    expect((await h.call('POST', '/v1/account/api-keys', { token: u.token, body: { name: 'ci' } })).status).toBe(201);

    // A link works once.
    const again = await verify(token);
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe('invalid_token');
  });

  it('refuses links that were never sent, and links of deleted accounts', async () => {
    for (const token of ['', 'short', 'x'.repeat(43), '!'.repeat(43), 'x'.repeat(101)]) {
      expect((await verify(token)).status, token).toBe(400);
    }
    expect((await verify('x'.repeat(43))).body.error.code).toBe('invalid_token');

    const u = await unverified();
    const token = await h.linkToken(u.email, 'verify-email');
    expect((await h.call('DELETE', '/v1/account', { token: u.token, body: { password: u.password } })).status).toBe(204);
    expect((await verify(token)).body.error.code).toBe('invalid_token');
  });

  it('takes each link only for what it was sent for', async () => {
    const u = await unverified();
    expect((await askReset(u.email)).status).toBe(202);
    const verifyToken = await h.linkToken(u.email, 'verify-email');
    const resetToken = await h.linkToken(u.email, 'reset-password');

    // Refused where it does not belong, and still good where it does.
    expect((await confirmReset(verifyToken, 'a whole new password')).body.error.code).toBe('invalid_token');
    expect((await verify(resetToken)).body.error.code).toBe('invalid_token');
    expect((await login(u.email, u.password)).status).toBe(200);
    expect((await verify(verifyToken)).status).toBe(200);
    expect((await confirmReset(resetToken, 'a whole new password')).status).toBe(200);
  });

  it('sends the link again on request, until the address is verified', async () => {
    const u = await unverified();
    const first = await h.linkToken(u.email, 'verify-email');
    const resent = await resend(u.token);
    expect(resent.status).toBe(202);
    expect(resent.body).toEqual({ sentTo: u.email });
    const second = await h.linkToken(u.email, 'verify-email');
    expect(second).not.toBe(first);
    expect((await verify(second)).status).toBe(200);
    // Earlier links work until they expire; the address stays verified.
    expect((await verify(first)).body.account.emailVerified).toBe(true);
    const done = await resend(u.token);
    expect(done.status).toBe(409);
    expect(done.body.error.code).toBe('already_verified');
  });

  it('limits how often the link is sent again', async () => {
    const u = await unverified();
    const statuses: number[] = [];
    for (let i = 0; i <= VERIFICATION_EMAILS_PER_ACCOUNT.limit; i++) statuses.push((await resend(u.token)).status);
    expect(statuses).toEqual([...Array(VERIFICATION_EMAILS_PER_ACCOUNT.limit).fill(202), 429]);
  });

  it('signs up even when the email cannot be sent, and says so when asked to send it again', async () => {
    h.mailer.failing = true;
    try {
      const u = await unverified();
      expect(await h.inbox(u.email)).toEqual([]);
      const resent = await resend(u.token);
      expect(resent.status).toBe(503);
      expect(resent.body.error.code).toBe('email_unavailable');
      expect(resent.headers.get('retry-after')).toBe('60');
    } finally {
      h.mailer.failing = false;
    }
  });
});

describe('changing the address', () => {
  it('moves to the new address when its link is opened, and tells the old one', async () => {
    const u = await h.signup();
    const to = address('moved');
    const pending = await changeEmail(u, to);
    expect(pending.status).toBe(200);
    expect(pending.body).toMatchObject({ email: u.email, pendingEmail: to, emailVerified: true });
    expect((await latest(to)).subject).toBe('Confirm your new email address for n-dexed cloud');

    const done = await verify(await h.linkToken(to, 'verify-email'));
    expect(done.status).toBe(200);
    expect(done.body.account).toMatchObject({ email: to, pendingEmail: null, emailVerified: true });
    const notice = await latest(u.email);
    expect(notice.subject).toBe('Your n-dexed cloud email address was changed');
    expect(notice.text).toContain(to);
  });

  it('follows the latest request: an earlier link stops working, and the current address cancels', async () => {
    const u = await h.signup();
    const [a, b] = [address('a'), address('b')];
    await changeEmail(u, a);
    const linkA = await h.linkToken(a, 'verify-email');
    await changeEmail(u, b);
    const linkB = await h.linkToken(b, 'verify-email');
    expect((await verify(linkA)).body.error.code).toBe('invalid_token');

    const cancelled = await changeEmail(u, u.email);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({ email: u.email, pendingEmail: null });
    expect((await verify(linkB)).body.error.code).toBe('invalid_token');
    expect((await h.call('GET', '/v1/account', { token: u.token })).body.email).toBe(u.email);
  });

  it('refuses an address another account has, whether before or after the link was sent', async () => {
    const u = await h.signup();
    const other = await h.signup();
    const taken = await changeEmail(u, other.email);
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe('email_taken');

    const wanted = address('wanted');
    await changeEmail(u, wanted);
    const link = await h.linkToken(wanted, 'verify-email');
    await h.signup(wanted, undefined, { verify: false }); // someone else gets there first
    const late = await verify(link);
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('email_taken');
    expect((await h.call('GET', '/v1/account', { token: u.token })).body).toMatchObject({ email: u.email, pendingEmail: wanted });
  });

  it('fixes a mistyped address before it was verified', async () => {
    const u = await unverified();
    const right = address('right');
    await changeEmail(u, right);
    const done = await verify(await h.linkToken(right, 'verify-email'));
    expect(done.body.account).toMatchObject({ email: right, emailVerified: true });
  });
});

describe('resetting the password', () => {
  it('emails a link that sets a new password, ends every session, and works once', async () => {
    const u = await h.signup();
    const other = (await login(u.email, u.password)).body.session.token as string;
    const asked = await askReset(u.email.toUpperCase());
    expect(asked.status).toBe(202);
    expect(asked.body).toEqual({ status: 'accepted' });
    const mail = await latest(u.email);
    expect(mail.subject).toBe('Reset your n-dexed cloud password');
    expect(mail.text).toContain(`${PUBLIC_URL}/reset-password#`);
    const token = await h.linkToken(u.email, 'reset-password');

    // A password that is too short does not use up the link.
    expect((await confirmReset(token, 'short')).status).toBe(400);
    const done = await confirmReset(token, 'a whole new password');
    expect(done.status).toBe(200);
    expect(done.body.account.email).toBe(u.email);
    for (const old of [u.token, other]) expect((await h.call('GET', '/v1/account', { token: old })).status).toBe(401);
    expect((await h.call('GET', '/v1/account', { token: done.body.session.token })).status).toBe(200);
    expect((await login(u.email, u.password)).status).toBe(401);
    expect((await login(u.email, 'a whole new password')).status).toBe(200);
    expect((await confirmReset(token, 'yet another password')).body.error.code).toBe('invalid_token');

    const notice = await latest(u.email);
    expect(notice.subject).toBe('Your n-dexed cloud password was changed');
    expect(notice.text).toContain(`${PUBLIC_URL}/reset-password`);
  });

  it('answers the same for an address without an account, and sends nothing', async () => {
    const nobody = address('nobody');
    const res = await askReset(nobody);
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ status: 'accepted' });
    expect(await h.inbox(nobody)).toEqual([]);
  });

  it('verifies the address, since the link reached it', async () => {
    const u = await unverified();
    await askReset(u.email);
    const done = await confirmReset(await h.linkToken(u.email, 'reset-password'), 'a whole new password');
    expect(done.body.account.emailVerified).toBe(true);
  });

  it('retires a link when the password or the address changes first', async () => {
    const u = await h.signup();
    await askReset(u.email);
    const stale = await h.linkToken(u.email, 'reset-password');
    const changed = await h.call('POST', '/v1/account/password', {
      token: u.token,
      body: { currentPassword: u.password, newPassword: 'changed it myself' },
    });
    expect(changed.status).toBe(200);
    expect((await latest(u.email)).subject).toBe('Your n-dexed cloud password was changed');
    expect((await confirmReset(stale, 'a whole new password')).body.error.code).toBe('invalid_token');
    expect((await login(u.email, 'changed it myself')).status).toBe(200);

    const v = await h.signup();
    await askReset(v.email);
    const before = await h.linkToken(v.email, 'reset-password');
    const to = address('elsewhere');
    await changeEmail(v, to);
    await verify(await h.linkToken(to, 'verify-email'));
    expect((await confirmReset(before, 'a whole new password')).body.error.code).toBe('invalid_token');
  });

  it('limits requests for one address, whether or not an account uses it', async () => {
    const u = await h.signup();
    for (const email of [u.email, address('nobody')]) {
      const statuses: number[] = [];
      for (let i = 0; i <= PASSWORD_RESETS_PER_EMAIL.limit; i++) statuses.push((await askReset(email)).status);
      expect(statuses).toEqual([...Array(PASSWORD_RESETS_PER_EMAIL.limit).fill(202), 429]);
    }
    const resets = (await h.inbox(u.email)).filter((m) => m.subject.startsWith('Reset'));
    expect(resets).toHaveLength(PASSWORD_RESETS_PER_EMAIL.limit);
  });

  it('expires links', async () => {
    const quick = await startHarness({ passwordResetTtlMinutes: 0, emailVerificationTtlHours: 0 }, { dynamo: h.dynamo, config: h.config });
    try {
      const u = await quick.signup(address('quick'), undefined, { verify: false });
      const verifyLink = await quick.linkToken(u.email, 'verify-email');
      expect((await quick.call('POST', '/v1/auth/verify-email', { body: { token: verifyLink } })).body.error.code).toBe('invalid_token');
      await quick.call('POST', '/v1/auth/password-reset', { body: { email: u.email } });
      const resetLink = await quick.linkToken(u.email, 'reset-password');
      const res = await quick.call('POST', '/v1/auth/password-reset/confirm', { body: { token: resetLink, password: 'a whole new password' } });
      expect(res.body.error.code).toBe('invalid_token');
    } finally {
      await quick.close();
    }
  });
});
