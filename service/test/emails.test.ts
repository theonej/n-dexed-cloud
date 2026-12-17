// The record of emails sent (db/emails.ts) and GET /v1/admin/emails, which the
// administrators' Emails page reads: what each email was, to whom, about
// which account, and whether the mail service took it; never the message.

import { randomBytes } from 'node:crypto';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { FastifyBaseLogger } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { EMAIL_LOG_DAYS } from '../src/db/emails.js';
import { pk } from '../src/db/table.js';
import { MemoryMailer, Outbox } from '../src/email/mailer.js';
import { PAGE_SCRIPTS } from '../src/web/account/scripts.js';
import { type Harness, startHarness } from './support/harness.js';

const ADMIN = 'root@example.com';
const DAY = 86_400_000;

let h: Harness;
/** The administrator's session token. */
let root: string;

beforeAll(async () => {
  h = await startHarness({ adminEmails: [ADMIN] });
  root = (await h.signup(ADMIN)).token;
});
afterAll(async () => {
  await h.close();
});

const unique = (name: string) => `${name}-${randomBytes(3).toString('hex')}@example.com`;
const list = (token: string | undefined, query = '') => h.call('GET', `/v1/admin/emails${query}`, token ? { token } : {});

interface Listed {
  id: string;
  kind: string;
  to: string;
  accountId: string | null;
  status: string;
  error: string | null;
  sentAt: string;
}
/** The emails listed that went to `to` or were about `accountId`. */
async function emailsFor(match: { to?: string; accountId?: string }): Promise<Listed[]> {
  await h.services.outbox.idle();
  const res = await list(root);
  expect(res.status).toBe(200);
  return (res.body.data as Listed[]).filter((e) => (match.to && e.to === match.to) || (match.accountId && e.accountId === match.accountId));
}

describe('the record of emails sent', () => {
  it('has each email about an account: what it was, its address and account, and that it was sent', async () => {
    const ada = await h.signup(unique('ada'), undefined, { verify: false });
    // Asking again, changing the address, and resetting the password.
    expect((await h.call('POST', '/v1/account/verification-email', { token: ada.token })).status).toBe(202);
    const moved = unique('ada.new');
    expect((await h.call('PATCH', '/v1/account', { token: ada.token, body: { email: moved, currentPassword: ada.password } })).status).toBe(200);
    expect((await h.call('POST', '/v1/auth/password-reset', { body: { email: ada.email } })).status).toBe(202);

    const emails = await emailsFor({ accountId: ada.account.id });
    // Newest first.
    expect(emails.map((e) => [e.kind, e.to])).toEqual([
      ['password_reset', ada.email],
      ['confirm_new_email', moved],
      ['verify_email', ada.email],
      ['verify_email', ada.email],
    ]);
    for (const e of emails) {
      expect(e).toEqual({
        id: expect.stringMatching(/^email_[0-9a-f]{20}$/),
        object: 'email',
        kind: e.kind,
        to: e.to,
        accountId: ada.account.id,
        status: 'sent',
        error: null,
        sentAt: expect.any(String),
      });
    }
    expect(emails.map((e) => e.sentAt)).toEqual(emails.map((e) => e.sentAt).sort().reverse());
  });

  it('keeps no message: no subject, text, HTML or link, and lets each go after the days it keeps them', async () => {
    const ben = await h.signup(unique('ben'), undefined, { verify: false });
    await h.services.outbox.idle();
    const out = await h.dynamo.db.doc.send(
      new QueryCommand({
        TableName: h.dynamo.db.table,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sent)',
        ExpressionAttributeValues: { ':pk': pk.account(ben.account.id), ':sent': 'SENT#' },
      }),
    );
    expect(out.Items).toHaveLength(1);
    const item = out.Items![0]!;
    expect(Object.keys(item).sort()).toEqual(['GSI1PK', 'GSI1SK', 'PK', 'SK', 'accountId', 'emailId', 'expiresAt', 'kind', 'sentAt', 'status', 'to', 'type']);
    expect(JSON.stringify(item)).not.toMatch(/verify-email|https?:/);
    const keptFor = item.expiresAt * 1000 - Date.parse(item.sentAt);
    expect(Math.abs(keptFor - EMAIL_LOG_DAYS * DAY)).toBeLessThan(2000);
    // Nor does the list.
    const res = await list(root);
    expect(JSON.stringify(res.body)).not.toMatch(/verify-email|reset-password|https?:|subject|html/);
  });

  it('has the emails about no account: the sales inquiries', async () => {
    const from = unique('cara');
    const res = await h.call('POST', '/v1/contact', { body: { name: 'Cara', email: from, company: 'Engines Ltd', machines: 3 } });
    expect(res.status).toBeLessThan(300);
    const [inquiry] = await emailsFor({ to: h.config.salesEmailTo });
    expect(inquiry).toMatchObject({ kind: 'sales_inquiry', to: h.config.salesEmailTo, accountId: null, status: 'sent' });
  });

  it('has the emails the mail service refused, with its error, and still answers 503', async () => {
    const dan = await h.signup(unique('dan'), undefined, { verify: false });
    await h.services.outbox.idle();
    h.mailer.failing = true;
    try {
      const res = await h.call('POST', '/v1/account/verification-email', { token: dan.token });
      expect(res.status).toBe(503);
    } finally {
      h.mailer.failing = false;
    }
    const [failed, first] = await emailsFor({ accountId: dan.account.id });
    expect(failed).toMatchObject({ kind: 'verify_email', status: 'failed', error: 'Error' });
    expect(first).toMatchObject({ kind: 'verify_email', status: 'sent', error: null });
  });

  it('goes with the account: deleting it deletes its emails', async () => {
    const eve = await h.signup(unique('eve'));
    expect(await emailsFor({ accountId: eve.account.id })).not.toHaveLength(0);
    const res = await h.call('DELETE', '/v1/account', { token: eve.token, body: { password: eve.password } });
    expect(res.status).toBe(204);
    expect(await emailsFor({ accountId: eve.account.id, to: eve.email })).toEqual([]);
  });

  it('never stops an email from being sent when it cannot be kept', async () => {
    const mailer = new MemoryMailer();
    const log = { info: vi.fn(), error: vi.fn() } as unknown as FastifyBaseLogger;
    const outbox = new Outbox(mailer, log, { record: () => Promise.reject(new Error('table unavailable')) });
    await outbox.send({ kind: 'daily_report', to: ADMIN, subject: 's', text: 't', html: 'h' });
    expect(mailer.sent).toHaveLength(1);
    expect(log.error).toHaveBeenCalledWith(expect.objectContaining({ kind: 'daily_report' }), 'could not record an email');
  });
});

describe('GET /v1/admin/emails', () => {
  it('lists the emails of the days asked for, 30 unless asked, newest first', async () => {
    const to = unique('days');
    const now = Date.now();
    for (const age of [40, 5]) await h.services.emails.record({ kind: 'password_changed', to, status: 'sent' }, now - age * DAY);
    const ages = async (query: string) => {
      const res = await list(root, query);
      expect(res.status).toBe(200);
      expect(res.body.truncated).toBe(false);
      return { days: res.body.days, since: res.body.since, found: (res.body.data as Listed[]).filter((e) => e.to === to).map((e) => Math.round((now - Date.parse(e.sentAt)) / DAY)) };
    };
    const standard = await ages('');
    expect(standard).toMatchObject({ days: 30, found: [5] });
    expect(Math.abs(Date.parse(standard.since) - (now - 30 * DAY))).toBeLessThan(5000);
    expect((await ages('?days=90')).found).toEqual([5, 40]);
    expect((await ages('?days=3')).found).toEqual([]);
  });

  it('says when there were more emails than it lists, giving the newest', async () => {
    const { emails, more } = await h.services.emails.listSince(new Date(Date.now() - DAY).toISOString(), 2);
    expect(emails).toHaveLength(2);
    expect(more).toBe(true);
    expect(emails[0]!.sentAt >= emails[1]!.sentAt).toBe(true);
  });

  it('is for administrators only', async () => {
    const someone = await h.signup(unique('someone'));
    const refused = await list(someone.token);
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('admin_only');
    expect((await list(undefined)).status).toBe(401);
    const apiKey = (await h.call('POST', '/v1/account/api-keys', { token: root, body: { name: 'k' } })).body.key as string;
    const withKey = await list(apiKey);
    expect(withKey.status).toBe(403);
    expect(withKey.body.error.code).not.toBe('admin_only');
    for (const days of ['0', '91', 'soon']) expect((await list(root, `?days=${days}`)).status, days).toBe(400);
  });

  it('feeds the emails page, which also reads the accounts', () => {
    expect(PAGE_SCRIPTS.emails).toContain('api("GET", "/v1/admin/emails?days=" + encodeURIComponent(period), undefined, token)');
    expect(PAGE_SCRIPTS.emails).toContain('api("GET", "/v1/admin/users", undefined, token)');
    expect(PAGE_SCRIPTS.login).toContain('next === "/emails"');
  });
});
