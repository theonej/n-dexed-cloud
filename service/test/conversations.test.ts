// Conversations between accounts and the administrators (routes/conversations.ts):
// an account writes from its Messages page, the message is stored and emailed
// to whoever answers, and an answer is stored and emailed to the account as a
// link, never as the answer itself.

import { randomBytes } from 'node:crypto';
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { CONVERSATION_MAX_MESSAGES } from '../src/db/conversations.js';
import { key } from '../src/db/table.js';
import { MESSAGES_PER_ACCOUNT } from '../src/services.js';
import { PAGE_SCRIPTS } from '../src/web/account/scripts.js';
import { type Harness, startHarness } from './support/harness.js';

const ADMIN = 'root@example.com';
const SECOND_ADMIN = 'ops@example.com';

let h: Harness;
let root: string;

beforeAll(async () => {
  h = await startHarness({ adminEmails: [ADMIN, SECOND_ADMIN] });
  root = (await h.signup(ADMIN)).token;
});
afterAll(async () => {
  await h.close();
});

const unique = (name: string) => `${name}-${randomBytes(3).toString('hex')}@example.com`;
const start = (token: string, body: unknown) => h.call('POST', '/v1/conversations', { token, body });
const write = (token: string, id: string, message: unknown) => h.call('POST', `/v1/conversations/${id}/messages`, { token, body: { message } });
const answer = (token: string, id: string, message: unknown) => h.call('POST', `/v1/admin/conversations/${id}/messages`, { token, body: { message } });
/** The emails of a kind sent to an address, oldest first. */
const mail = async (to: string, kind: string) => (await h.inbox(to)).filter((m) => m.kind === kind);

describe('writing to the administrators', () => {
  it('stores the message, lists it, and emails it to each administrator with a link to answer it', async () => {
    const ada = await h.signup(unique('ada'));
    const res = await start(ada.token, { subject: '  Payouts to Canada  ', message: 'Can my earnings be paid\nto a bank in Canada?' });
    expect(res.status).toBe(201);
    const id: string = res.body.conversation.id;
    expect(id).toMatch(/^conv_[0-9a-f]{20}$/);
    expect(res.body).toEqual({
      conversation: {
        id,
        object: 'conversation',
        subject: 'Payouts to Canada',
        messages: 1,
        lastFrom: 'user',
        lastMessageAt: expect.any(String),
        unread: false,
        createdAt: expect.any(String),
      },
      messages: [{ id: expect.stringMatching(/^msg_[0-9a-f]{20}$/), object: 'message', from: 'user', body: 'Can my earnings be paid\nto a bank in Canada?', createdAt: expect.any(String) }],
    });

    const listed = await h.call('GET', '/v1/conversations', { token: ada.token });
    expect(listed.body).toEqual({ object: 'list', data: [res.body.conversation] });

    // Without MESSAGES_EMAIL_TO, each administrator gets it, with the text and a link to the inbox.
    for (const to of [ADMIN, SECOND_ADMIN]) {
      const [email] = (await mail(to, 'user_message')).filter((m) => m.text.includes(id));
      expect(email).toMatchObject({ kind: 'user_message', accountId: ada.account.id, subject: `Message from ${ada.email}: Payouts to Canada` });
      expect(email!.text).toMatch(new RegExp(`https?://\\S+/inbox\\?id=${id}`));
      expect(email!.text).toContain('Can my earnings be paid');
      expect(email!.text).toContain('to a bank in Canada?');
      expect(email!.text).toContain(`From: ${ada.account.name} <${ada.email}>`);
      expect(email!.replyTo).toBeUndefined();
    }
  });

  it('emails MESSAGES_EMAIL_TO instead of the administrators when it is set', async () => {
    const custom = await startHarness({ adminEmails: [ADMIN], messagesEmailTo: ['inbox@example.org'] });
    try {
      const ada = await custom.signup(unique('ada'));
      const res = await custom.call('POST', '/v1/conversations', { token: ada.token, body: { subject: 'Hello', message: 'Hi' } });
      expect(res.status).toBe(201);
      expect((await custom.inbox('inbox@example.org')).map((m) => m.kind)).toEqual(['user_message']);
      expect((await custom.inbox(ADMIN)).filter((m) => m.kind === 'user_message')).toEqual([]);
    } finally {
      await custom.close();
    }
  });

  it('reads MESSAGES_EMAIL_TO as addresses separated by commas', () => {
    const base = { JWT_SECRET: randomBytes(32).toString('hex'), LOCAL_SECRETS_KEY: randomBytes(32).toString('base64'), TABLE_NAME: 't' };
    expect(loadConfig(base).messagesEmailTo).toEqual([]);
    expect(loadConfig({ ...base, MESSAGES_EMAIL_TO: ' Me@Example.org, team@example.org ' }).messagesEmailTo).toEqual(['me@example.org', 'team@example.org']);
    expect(() => loadConfig({ ...base, MESSAGES_EMAIL_TO: 'not an address' })).toThrow(/MESSAGES_EMAIL_TO/);
  });

  it('keeps the message when the email cannot be sent', async () => {
    const ada = await h.signup(unique('ada'));
    h.mailer.failing = true;
    try {
      const res = await start(ada.token, { subject: 'While mail is down', message: 'Still here?' });
      expect(res.status).toBe(201);
      await h.services.outbox.idle();
    } finally {
      h.mailer.failing = false;
    }
    expect((await h.call('GET', '/v1/conversations', { token: ada.token })).body.data).toHaveLength(1);
  });

  it('needs a verified address and a session, and refuses what is not text', async () => {
    const unverified = await h.signup(unique('new'), undefined, { verify: false });
    const refused = await start(unverified.token, { subject: 'Hi', message: 'Hello' });
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('email_not_verified');

    const ada = await h.signup(unique('ada'));
    const key = (await h.call('POST', '/v1/account/api-keys', { token: ada.token, body: { name: 'cli' } })).body.key as string;
    expect((await start(key, { subject: 'Hi', message: 'Hello' })).status).toBe(403);
    expect((await h.call('GET', '/v1/conversations', { token: key })).status).toBe(403);
    expect((await h.call('GET', '/v1/conversations')).status).toBe(401);

    for (const [body, field] of [
      [{ subject: 'Two\nlines', message: 'Hello' }, 'subject'],
      [{ subject: ' ', message: 'Hello' }, 'subject'],
      [{ subject: 'x'.repeat(201), message: 'Hello' }, 'subject'],
      [{ subject: 'Hi', message: '' }, 'message'],
      [{ subject: 'Hi', message: 'bell\u0007' }, 'message'],
      [{ subject: 'Hi', message: 'x'.repeat(5001) }, 'message'],
    ] as const) {
      const res = await start(ada.token, body);
      expect(res.status, JSON.stringify(body).slice(0, 60)).toBe(400);
      expect(res.body.error.message).toMatch(new RegExp(`^${field}: `));
    }
    // Tabs and line breaks are text.
    expect((await start(ada.token, { subject: 'Hi', message: 'a\tb\r\nc' })).status).toBe(201);
  });

  it(`takes ${MESSAGES_PER_ACCOUNT.limit} messages an hour from one account, follow-ups included`, async () => {
    const busy = await h.signup(unique('busy'));
    const first = await start(busy.token, { subject: 'One', message: '1' });
    for (let i = 1; i < MESSAGES_PER_ACCOUNT.limit; i++) expect((await write(busy.token, first.body.conversation.id, String(i))).status).toBe(201);
    const limited = await start(busy.token, { subject: 'Too many', message: 'x' });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    // Another account is not held up.
    expect((await start((await h.signup(unique('calm'))).token, { subject: 'Hi', message: 'x' })).status).toBe(201);
  });
});

describe('answering', () => {
  it("stores the answer and emails the account a link to it, not the answer; opening it marks it read", async () => {
    const ada = await h.signup(unique('ada'));
    const id: string = (await start(ada.token, { subject: 'Invoices', message: 'Do you send invoices?' })).body.conversation.id;

    const res = await answer(root, id, 'Yes: every payment has a receipt from Stripe.');
    expect(res.status).toBe(201);
    expect(res.body.message).toEqual({
      id: expect.stringMatching(/^msg_/),
      object: 'message',
      from: 'admin',
      body: 'Yes: every payment has a receipt from Stripe.',
      createdAt: expect.any(String),
      author: ADMIN,
    });
    expect(res.body.conversation).toMatchObject({ id, messages: 2, lastFrom: 'admin', account: { id: ada.account.id, email: ada.email } });

    const [email] = await mail(ada.email, 'message_reply');
    expect(email).toMatchObject({ kind: 'message_reply', accountId: ada.account.id, subject: 'New reply: Invoices' });
    expect(email!.text).toMatch(new RegExp(`https?://\\S+/messages\\?id=${id}`));
    expect(email!.text).not.toContain('receipt from Stripe');
    expect(email!.html).not.toContain('receipt from Stripe');

    // The account sees a new answer until it opens the conversation.
    expect((await h.call('GET', '/v1/conversations', { token: ada.token })).body.data[0]).toMatchObject({ id, lastFrom: 'admin', unread: true });
    const opened = await h.call('GET', `/v1/conversations/${id}`, { token: ada.token });
    expect(opened.body.conversation.unread).toBe(false);
    expect(opened.body.messages.map((m: { from: string; body: string }) => [m.from, m.body])).toEqual([
      ['user', 'Do you send invoices?'],
      ['admin', 'Yes: every payment has a receipt from Stripe.'],
    ]);
    // The account's view never names the administrator.
    expect(opened.body.messages[1]).not.toHaveProperty('author');
    expect((await h.call('GET', '/v1/conversations', { token: ada.token })).body.data[0].unread).toBe(false);

    // The administrators see when it was read, and who answered.
    const seen = await h.call('GET', `/v1/admin/conversations/${id}`, { token: root });
    expect(seen.body.conversation.readByUserAt >= seen.body.conversation.lastMessageAt).toBe(true);
    expect(seen.body.messages.map((m: { author: string | null }) => m.author)).toEqual([null, ADMIN]);

    // Writing back emails the administrators again, as a reply.
    expect((await write(ada.token, id, 'Thanks!')).status).toBe(201);
    const [followUp] = (await mail(ADMIN, 'user_message')).filter((m) => m.text.includes(id) && m.text.includes('Thanks!'));
    expect(followUp!.subject).toBe(`Reply from ${ada.email}: Invoices`);
  });

  it('lists every account\'s conversations for the administrators, latest message first', async () => {
    const ada = await h.signup(unique('ada'));
    const bob = await h.signup(unique('bob'));
    const a = (await start(ada.token, { subject: 'First', message: '1' })).body.conversation.id;
    const b = (await start(bob.token, { subject: 'Second', message: '2' })).body.conversation.id;
    expect((await write(ada.token, a, 'again')).status).toBe(201);

    const res = await h.call('GET', '/v1/admin/conversations', { token: root });
    expect(res.status).toBe(200);
    expect(res.body.truncated).toBe(false);
    const ids = res.body.data.map((c: { id: string }) => c.id);
    expect(ids.indexOf(a)).toBeLessThan(ids.indexOf(b));
    expect(res.body.data.find((c: { id: string }) => c.id === b)).toMatchObject({
      object: 'conversation',
      subject: 'Second',
      messages: 1,
      lastFrom: 'user',
      account: { id: bob.account.id, email: bob.email, name: bob.account.name },
      readByUserAt: expect.any(String),
    });
  });

  it("keeps conversations to their account, and the administrators' endpoints to administrators", async () => {
    const ada = await h.signup(unique('ada'));
    const eve = await h.signup(unique('eve'));
    const id: string = (await start(ada.token, { subject: 'Private', message: 'Only for the team' })).body.conversation.id;

    expect((await h.call('GET', `/v1/conversations/${id}`, { token: eve.token })).status).toBe(404);
    expect((await write(eve.token, id, 'me too')).status).toBe(404);
    expect((await h.call('GET', '/v1/conversations', { token: eve.token })).body.data).toEqual([]);
    expect((await h.call('GET', '/v1/conversations/not-an-id', { token: ada.token })).status).toBe(404);

    for (const [method, path] of [
      ['GET', '/v1/admin/conversations'],
      ['GET', `/v1/admin/conversations/${id}`],
      ['POST', `/v1/admin/conversations/${id}/messages`],
    ] as const) {
      const res = await h.call(method, path, { token: ada.token, body: method === 'POST' ? { message: 'x' } : undefined });
      expect(res.status, path).toBe(403);
      expect(res.body.error.code).toBe('admin_only');
    }
    expect((await h.call('GET', `/v1/conversations/${id}`, { token: ada.token })).body.messages).toHaveLength(1);
  });

  it(`stops a conversation at ${CONVERSATION_MAX_MESSAGES} messages`, async () => {
    const ada = await h.signup(unique('ada'));
    const id: string = (await start(ada.token, { subject: 'Long', message: 'start' })).body.conversation.id;
    await h.dynamo.db.doc.send(
      new UpdateCommand({
        TableName: h.dynamo.db.table,
        Key: key.conversation(ada.account.id, id),
        UpdateExpression: 'SET messages = :max',
        ExpressionAttributeValues: { ':max': CONVERSATION_MAX_MESSAGES },
      }),
    );
    for (const res of [await write(ada.token, id, 'more'), await answer(root, id, 'more')]) {
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('conversation_full');
    }
  });

  it('deletes conversations, and the lookup that finds them, with their account', async () => {
    const ada = await h.signup(unique('ada'));
    const id: string = (await start(ada.token, { subject: 'Bye', message: 'Deleting soon' })).body.conversation.id;
    expect((await answer(root, id, 'Sorry to see you go')).status).toBe(201);
    expect((await h.call('DELETE', '/v1/account', { token: ada.token, body: { password: ada.password } })).status).toBe(204);

    expect((await h.call('GET', `/v1/admin/conversations/${id}`, { token: root })).status).toBe(404);
    expect((await answer(root, id, 'Hello?')).status).toBe(404);
    const lookup = await h.dynamo.db.doc.send(new GetCommand({ TableName: h.dynamo.db.table, Key: key.conversationLookup(id) }));
    expect(lookup.Item).toBeUndefined();
    const ids = (await h.call('GET', '/v1/admin/conversations', { token: root })).body.data.map((c: { id: string }) => c.id);
    expect(ids).not.toContain(id);
  });
});

describe('the pages', () => {
  it('send people back to the conversation an email linked to, once they log in', () => {
    expect(PAGE_SCRIPTS.messages).toContain('location.replace("/login?next=" + encodeURIComponent(location.pathname + location.search))');
    expect(PAGE_SCRIPTS.inbox).toContain('location.replace("/login?next=" + encodeURIComponent(location.pathname + location.search))');
    const login = PAGE_SCRIPTS.login;
    const pattern = login.match(/const conversation = (\/.*\/);/)?.[1];
    expect(pattern).toBeDefined();
    const conversation = new Function(`return ${pattern}`)() as RegExp;
    for (const ok of ['/messages', '/inbox', '/messages?id=conv_0123456789abcdef0123', '/inbox?id=conv_0123456789abcdef0123']) expect(conversation.test(ok), ok).toBe(true);
    for (const bad of ['/messages?id=x', '//evil.example', '/inbox?id=conv_0123456789abcdef0123&x=1', 'https://evil.example/messages']) expect(conversation.test(bad), bad).toBe(false);
  });

  it('call the endpoints they are documented to', () => {
    expect(PAGE_SCRIPTS.messages).toContain('api("POST", "/v1/conversations", { subject: subject.value, message: message.value }, token)');
    expect(PAGE_SCRIPTS.messages).toContain('api("GET", "/v1/conversations/" + id, undefined, token)');
    expect(PAGE_SCRIPTS.inbox).toContain('api("GET", "/v1/admin/conversations", undefined, token)');
    expect(PAGE_SCRIPTS.inbox).toContain('api("POST", "/v1/admin/conversations/" + id + "/messages", { message: answerMessage.value }, token)');
  });
});
