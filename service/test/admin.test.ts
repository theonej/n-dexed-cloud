// The admin endpoints: every machine of every account, with its owner, and
// every account, for the administrators named in ADMIN_EMAILS and nobody else.

import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DeleteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { loadConfig } from '../src/config.js';
import { key } from '../src/db/table.js';
import { PAGE_SCRIPTS } from '../src/web/account/scripts.js';
import { FakeNode } from './support/fakeNode.js';
import { type Harness, startHarness } from './support/harness.js';

const ADMIN = 'root@example.com';

let h: Harness;
let node: FakeNode;
/** The administrator's session token. */
let root: string;

beforeAll(async () => {
  h = await startHarness({ adminEmails: [ADMIN] });
  node = await FakeNode.start({ apiKey: 'node-secret-key-0123456789' });
  root = (await h.signup(ADMIN)).token;
});
afterAll(async () => {
  await node.close();
  await h.close();
});

const list = (token: string | undefined, query = '') => h.call('GET', `/v1/admin/machines${query}`, token ? { token } : {});

describe('who can see every machine', () => {
  it('an administrator, signed in with a verified address', async () => {
    const res = await list(root);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ object: 'list', data: expect.any(Array) });
    // The account says so, for the pages.
    expect((await h.call('GET', '/v1/account', { token: root })).body.admin).toBe(true);
  });

  it('nobody else', async () => {
    const someone = await h.signup();
    const res = await list(someone.token);
    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject({ type: 'permission_error', code: 'admin_only' });
    expect((await h.call('GET', '/v1/account', { token: someone.token })).body.admin).toBe(false);
    expect((await list(undefined)).status).toBe(401);
  });

  it('not with an API key, even an administrator\'s', async () => {
    const other = await startHarness({ adminEmails: ['keys@example.com'] });
    try {
      const admin = await other.signup('keys@example.com');
      const key = await other.call('POST', '/v1/account/api-keys', { token: admin.token, body: { name: 'k' } });
      const res = await other.call('GET', '/v1/admin/machines', { token: key.body.key });
      expect(res.status).toBe(403);
      expect(res.body.error.code).not.toBe('admin_only');
    } finally {
      await other.close();
    }
  });

  it('not someone who signed up with an administrator\'s address but never confirmed it', async () => {
    const other = await startHarness({ adminEmails: ['taken@example.com'] });
    try {
      const squatter = await other.signup('taken@example.com', undefined, { verify: false });
      const res = await other.call('GET', '/v1/admin/machines', { token: squatter.token });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('admin_only');
      expect((await other.call('GET', '/v1/account', { token: squatter.token })).body.admin).toBe(false);
    } finally {
      await other.close();
    }
  });

  it('nobody, when no administrator is set', async () => {
    const other = await startHarness();
    try {
      const u = await other.signup('root@example.com');
      expect((await other.call('GET', '/v1/admin/machines', { token: u.token })).status).toBe(403);
    } finally {
      await other.close();
    }
  });
});

describe('the list', () => {
  it('has the machines of every account, newest first, with their owners', async () => {
    const ada = await h.signup(`ada-${randomBytes(3).toString('hex')}@example.com`);
    await h.call('PATCH', '/v1/account', { token: ada.token, body: { name: 'Ada' } });
    const grace = await h.signup(`grace-${randomBytes(3).toString('hex')}@example.com`);
    const first = await h.registerMachine(ada.token, node);
    const second = await h.registerMachine(grace.token, node);
    await h.call('PATCH', `/v1/machines/${second.id}`, { token: grace.token, body: { serveNetwork: true } });
    const third = await h.registerMachine(ada.token, node);

    const res = await list(root);
    expect(res.status).toBe(200);
    const ids = res.body.data.map((m: { id: string }) => m.id);
    expect(ids.slice(0, 3)).toEqual([third.id, second.id, first.id]);
    const [m3, m2, m1] = res.body.data;
    expect(m1.owner).toEqual({ id: ada.account.id, email: ada.email, name: 'Ada' });
    expect(m3.owner.email).toBe(ada.email);
    expect(m2.owner).toMatchObject({ id: grace.account.id, email: grace.email });
    expect(m2.serveNetwork).toBe(true);
    // The same view of a machine its owner gets, and never a secret.
    const own = await h.call('GET', `/v1/machines/${first.id}`, { token: ada.token });
    const { owner: _, ...view } = m1;
    expect(view).toEqual(own.body);
    expect(JSON.stringify(res.body)).not.toMatch(/encryptedSecret|node-secret-key/);
  });

  it('leaves out removed machines unless asked for them', async () => {
    const u = await h.signup();
    const gone = await h.registerMachine(u.token, node);
    expect((await h.call('DELETE', `/v1/machines/${gone.id}`, { token: u.token })).status).toBeLessThan(300);

    const ids = async (query: string) => (await list(root, query)).body.data.map((m: { id: string }) => m.id);
    expect(await ids('')).not.toContain(gone.id);
    expect(await ids('?includeRemoved=false')).not.toContain(gone.id);
    const all = await list(root, '?includeRemoved=true');
    const removed = all.body.data.find((m: { id: string }) => m.id === gone.id);
    expect(removed).toMatchObject({ status: 'deleted', enabled: false, owner: { email: u.email } });
    expect((await list(root, '?includeRemoved=1')).status).toBe(400);
  });

  it('still lists a machine whose owner is gone', async () => {
    const u = await h.signup();
    const m = await h.registerMachine(u.token, node);
    // The account item alone, as if it had been deleted out from under its machine.
    await h.dynamo.db.doc.send(new DeleteCommand({ TableName: h.dynamo.db.table, Key: key.account(u.account.id) }));
    const found = (await list(root)).body.data.find((x: { id: string }) => x.id === m.id);
    expect(found.owner).toEqual({ id: u.account.id, email: null, name: null });
  });
});

describe('every account', () => {
  const users = (token?: string) => h.call('GET', '/v1/admin/users', token ? { token } : {});
  const credit = (accountId: string, micros: number) =>
    h.dynamo.db.doc.send(
      new UpdateCommand({ TableName: h.dynamo.db.table, Key: key.account(accountId), UpdateExpression: 'ADD balanceMicros :c', ExpressionAttributeValues: { ':c': micros } }),
    );

  it('lists every account, newest first, with its machines, credit and status, and never a password', async () => {
    const ada = await h.signup(`ada-${randomBytes(3).toString('hex')}@example.com`);
    await h.call('PATCH', '/v1/account', { token: ada.token, body: { name: 'Ada' } });
    await h.registerMachine(ada.token, node);
    await h.registerMachine(ada.token, node);
    const gone = await h.registerMachine(ada.token, node);
    expect((await h.call('DELETE', `/v1/machines/${gone.id}`, { token: ada.token })).status).toBeLessThan(300);
    await credit(ada.account.id, 2_500_000);
    await h.services.accounts.setStripeAccount(ada.account.id, 'acct_1PayoutsTest');
    await h.services.accounts.setPendingEmail(ada.account.id, 'ada.new@example.com');
    const ben = await h.signup(`ben-${randomBytes(3).toString('hex')}@example.com`, undefined, { verify: false });

    const res = await users(root);
    expect(res.status).toBe(200);
    expect(res.body.object).toBe('list');
    const ids = res.body.data.map((u: { id: string }) => u.id);
    // Newest first.
    expect(ids.indexOf(ben.account.id)).toBeLessThan(ids.indexOf(ada.account.id));
    const created = res.body.data.map((u: { createdAt: string }) => u.createdAt);
    expect(created).toEqual([...created].sort().reverse());

    const owned = (await h.call('GET', '/v1/machines', { token: ada.token })).body.data as { status: string }[];
    expect(res.body.data.find((u: { id: string }) => u.id === ada.account.id)).toEqual({
      id: ada.account.id,
      object: 'user',
      email: ada.email,
      name: 'Ada',
      emailVerifiedAt: expect.any(String),
      pendingEmail: 'ada.new@example.com',
      admin: false,
      balanceMicros: 2_500_000,
      payoutAccount: true,
      // The removed one isn't counted.
      machines: 2,
      onlineMachines: owned.filter((m) => m.status === 'online').length,
      createdAt: expect.any(String),
    });
    expect(res.body.data.find((u: { id: string }) => u.id === ben.account.id)).toMatchObject({
      email: ben.email,
      emailVerifiedAt: null,
      pendingEmail: null,
      admin: false,
      balanceMicros: 0,
      payoutAccount: false,
      machines: 0,
      onlineMachines: 0,
    });
    expect(res.body.data.find((u: { email: string }) => u.email === ADMIN)).toMatchObject({ admin: true });
    // Nothing that signs in or pays out leaves the server.
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|sessionVersion|stripeAccountId|acct_1PayoutsTest|scrypt/);
    // The page asks for it.
    expect(PAGE_SCRIPTS.users).toContain('api("GET", "/v1/admin/users", undefined, token)');
  });

  it('is for administrators only', async () => {
    const someone = await h.signup();
    const refused = await users(someone.token);
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('admin_only');
    expect((await users(undefined)).status).toBe(401);
    const apiKey = (await h.call('POST', '/v1/account/api-keys', { token: root, body: { name: 'k' } })).body.key as string;
    const withKey = await users(apiKey);
    expect(withKey.status).toBe(403);
    expect(withKey.body.error.code).not.toBe('admin_only');
  });
});

describe('ADMIN_EMAILS', () => {
  const env = { JWT_SECRET: randomBytes(32).toString('hex'), TABLE_NAME: 't', LOCAL_SECRETS_KEY: randomBytes(32).toString('base64') };

  it('is a list of addresses, kept in lower case, and empty unless set', () => {
    expect(loadConfig(env).adminEmails).toEqual([]);
    expect(loadConfig({ ...env, ADMIN_EMAILS: ' Root@Example.com , ops@example.com ' }).adminEmails).toEqual(['root@example.com', 'ops@example.com']);
    expect(() => loadConfig({ ...env, ADMIN_EMAILS: 'root' })).toThrow(/ADMIN_EMAILS/);
  });

  it('matches whatever case the address was written in', async () => {
    const other = await startHarness({ adminEmails: loadConfig({ ...env, ADMIN_EMAILS: 'Mixed.Case@Example.com' }).adminEmails });
    try {
      const u = await other.signup('mixed.case@example.com');
      expect((await other.call('GET', '/v1/admin/machines', { token: u.token })).status).toBe(200);
    } finally {
      await other.close();
    }
  });
});
