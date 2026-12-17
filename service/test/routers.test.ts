// Private AI customers: the companies that run the n-dexed router. The
// administrators (ADMIN_EMAILS, test/admin.test.ts) add them and hand out
// their license keys; with the key, a customer's routers report how many
// machines are enrolled and download n-dexed. The page for people
// (/customers) is checked with the other account pages in
// test/accountPages.test.ts.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LICENSE_KEY_PREFIX, MAX_ROUTERS_PER_CUSTOMER, ROUTER_FRESH_MS } from '../src/db/customers.js';
import { CustomerDetail, CustomerList } from '../src/docs/schemas.js';
import { SCRIPT_PARTS } from '../src/web/account/scripts.js';
import { type Harness, startHarness } from './support/harness.js';

const ADMIN = 'Admin@Example.com';

let h: Harness;
let admin: string;
beforeAll(async () => {
  h = await startHarness({ adminEmails: [ADMIN.toLowerCase()] });
  admin = (await h.signup(ADMIN)).token;
});
afterAll(async () => {
  await h.close();
});

async function addCustomer(name = 'Analytical Engines') {
  const res = await h.call('POST', '/v1/admin/customers', { token: admin, body: { name } });
  expect(res.status).toBe(201);
  return { id: res.body.customer.id as string, key: res.body.licenseKey as string, path: `/v1/admin/customers/${res.body.customer.id}` };
}

const report = (key: string, routerId: string, machines: number, headers: Record<string, string> = {}) =>
  h.call('POST', '/v1/router/report', { token: key, body: { router_id: routerId, machines }, headers });

describe('customers', () => {
  it('are for the administrators only, signed in with a session', async () => {
    const other = await h.signup();
    for (const [method, path] of [['GET', '/v1/admin/customers'], ['POST', '/v1/admin/customers'], ['GET', '/v1/admin/customers/cust_00000000000000000000']]) {
      const refused = await h.call(method!, path!, { token: other.token, body: method === 'POST' ? { name: 'x' } : undefined });
      expect(refused.status, path).toBe(403);
      expect(refused.body.error.code).toBe('admin_only');
      expect((await h.call(method!, path!)).status).toBe(401);
    }
    const key = await h.call('POST', '/v1/account/api-keys', { token: admin, body: { name: 'admin key' } });
    expect((await h.call('GET', '/v1/admin/customers', { token: key.body.key })).status).toBe(403);
  });

  it('get a license key, shown once and stored only as its hash', async () => {
    const res = await h.call('POST', '/v1/admin/customers', {
      token: admin,
      body: { name: '  Difference Engines  ', contactEmail: 'it@example.com', notes: 'Pilot' },
    });
    expect(res.status).toBe(201);
    const key: string = res.body.licenseKey;
    expect(key).toMatch(new RegExp(`^${LICENSE_KEY_PREFIX}[A-Za-z0-9_-]{43}$`));
    expect(res.body.customer).toMatchObject({
      name: 'Difference Engines',
      contactEmail: 'it@example.com',
      notes: 'Pilot',
      status: 'active',
      licensePrefix: key.slice(0, 12),
      machines: 0,
      routers: 0,
      lastReportAt: null,
    });
    const detail = await h.call('GET', `/v1/admin/customers/${res.body.customer.id}`, { token: admin });
    expect(JSON.stringify(detail.body)).not.toContain(key);
    expect(JSON.stringify(detail.body)).not.toContain('licenseHash');

    const bad = await h.call('POST', '/v1/admin/customers', { token: admin, body: { name: 'x', contactEmail: 'nope' } });
    expect(bad.status).toBe(400);
  });

  it("add up their routers' machines, and keep each day's peak", async () => {
    const c = await addCustomer();
    let res = await report(c.key, 'office-a', 5, { 'user-agent': 'n-dexed/0.9.2' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ object: 'router_report', routerId: 'office-a', machines: 5, customerMachines: 5 });
    res = await report(c.key, 'office-b', 3);
    expect(res.body.customerMachines).toBe(8);
    // A router's new report replaces its last one.
    res = await report(c.key, 'office-a', 2);
    expect(res.body.customerMachines).toBe(5);

    const detail = await h.call('GET', c.path, { token: admin });
    expect(CustomerDetail.parse(detail.body)).toBeTruthy();
    expect(detail.body.customer).toMatchObject({ machines: 5, routers: 2 });
    expect(detail.body.routers.map((r: { id: string }) => r.id).sort()).toEqual(['office-a', 'office-b']);
    expect(detail.body.routers.find((r: { id: string }) => r.id === 'office-a')).toMatchObject({ machines: 2, version: '0.9.2', counted: true });
    expect(detail.body.routers.find((r: { id: string }) => r.id === 'office-b').version).toBeNull();
    // The day's peak was 8, though there are 5 now.
    expect(detail.body.days).toEqual([{ date: new Date().toISOString().slice(0, 10), machines: 8 }]);

    const list = await h.call('GET', '/v1/admin/customers', { token: admin });
    expect(CustomerList.parse(list.body)).toBeTruthy();
    expect(list.body.data.find((x: { id: string }) => x.id === c.id).machines).toBe(5);
    expect(list.body.totals.machines).toBeGreaterThanOrEqual(5);
  });

  it('stop counting a router a day after its last report', async () => {
    const c = await addCustomer();
    const customer = (await h.services.customers.get(c.id))!;
    const dayAgo = Date.now() - ROUTER_FRESH_MS - 60_000;
    await h.services.customers.report(customer, { routerId: 'old', machines: 40 }, dayAgo);
    // Its customer's figures from back then no longer count either.
    let list = await h.call('GET', '/v1/admin/customers', { token: admin });
    expect(list.body.data.find((x: { id: string }) => x.id === c.id)).toMatchObject({ machines: 0, routers: 0 });

    const res = await report(c.key, 'new', 4);
    expect(res.body.customerMachines).toBe(4);
    const detail = await h.call('GET', c.path, { token: admin });
    expect(detail.body.routers.map((r: { id: string; counted: boolean }) => [r.id, r.counted])).toEqual([['new', true], ['old', false]]);
    list = await h.call('GET', '/v1/admin/customers', { token: admin });
    expect(list.body.data.find((x: { id: string }) => x.id === c.id)).toMatchObject({ machines: 4, routers: 1 });
  });

  it(`can report from up to ${MAX_ROUTERS_PER_CUSTOMER} routers`, async () => {
    const c = await addCustomer();
    const customer = (await h.services.customers.get(c.id))!;
    for (let i = 0; i < MAX_ROUTERS_PER_CUSTOMER; i++) await h.services.customers.report(customer, { routerId: `r${i}`, machines: 1 });
    const res = await report(c.key, 'one-more', 1);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('router_limit');
    // The ones it has keep reporting.
    expect((await report(c.key, 'r0', 2)).body.customerMachines).toBe(MAX_ROUTERS_PER_CUSTOMER + 1);
  });

  it('can be suspended, which refuses the key until they are active again', async () => {
    const c = await addCustomer();
    expect((await h.call('PATCH', c.path, { token: admin, body: { status: 'suspended' } })).body.customer.status).toBe('suspended');
    const res = await report(c.key, 'office', 1);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('license_suspended');
    expect((await h.call('GET', '/v1/downloads/link?platform=linux-amd64', { token: c.key })).status).toBe(403);
    await h.call('PATCH', c.path, { token: admin, body: { status: 'active' } });
    expect((await report(c.key, 'office', 1)).status).toBe(200);
  });

  it('can be changed: the contact and notes can be removed', async () => {
    const c = await addCustomer();
    let res = await h.call('PATCH', c.path, { token: admin, body: { name: 'Renamed', contactEmail: 'a@example.com', notes: 'n' } });
    expect(res.body.customer).toMatchObject({ name: 'Renamed', contactEmail: 'a@example.com', notes: 'n' });
    res = await h.call('PATCH', c.path, { token: admin, body: { contactEmail: null, notes: null } });
    expect(res.body.customer).toMatchObject({ name: 'Renamed', contactEmail: null, notes: null });
    expect((await h.call('PATCH', c.path, { token: admin, body: {} })).status).toBe(400);
    expect((await h.call('PATCH', '/v1/admin/customers/cust_00000000000000000000', { token: admin, body: { name: 'x' } })).status).toBe(404);
    expect((await h.call('PATCH', '/v1/admin/customers/acct_00000000000000000000', { token: admin, body: { name: 'x' } })).status).toBe(404);
  });

  it('get a new key: the old one stops working at once', async () => {
    const c = await addCustomer();
    const res = await h.call('POST', `${c.path}/license`, { token: admin });
    expect(res.status).toBe(200);
    const fresh: string = res.body.licenseKey;
    expect(fresh).not.toBe(c.key);
    expect(res.body.customer.licensePrefix).toBe(fresh.slice(0, 12));
    expect((await report(c.key, 'office', 1)).status).toBe(401);
    expect((await report(fresh, 'office', 1)).status).toBe(200);
  });

  it('can be deleted, with their key and history', async () => {
    const c = await addCustomer();
    await report(c.key, 'office', 3);
    expect((await h.call('DELETE', c.path, { token: admin })).status).toBe(204);
    expect((await report(c.key, 'office', 1)).status).toBe(401);
    expect((await h.call('GET', c.path, { token: admin })).status).toBe(404);
    expect(await h.services.customers.routers(c.id)).toEqual([]);
    expect(await h.services.customers.days(c.id, '2000-01-01')).toEqual([]);
  });
});

describe('license keys', () => {
  it('report machines and download n-dexed, and nothing else', async () => {
    const c = await addCustomer();
    const link = await h.call('GET', '/v1/downloads/link?platform=linux-amd64', { token: c.key });
    expect(link.status).toBe(200);
    expect(link.body.url).toBeTruthy();
    expect((await h.call('GET', '/v1/downloads', { token: c.key })).status).toBe(200);
    const file = await h.call('GET', '/v1/downloads/file?platform=linux-amd64', { token: c.key, redirect: 'manual' });
    expect(file.status).toBe(302);

    for (const [method, path] of [['GET', '/v1/machines'], ['GET', '/v1/account'], ['GET', '/v1/models'], ['GET', '/v1/admin/customers']]) {
      const res = await h.call(method!, path!, { token: c.key });
      expect(res.status, path).toBe(403);
    }
    // A wrong key, and credentials of other kinds, cannot report.
    expect((await report(`${LICENSE_KEY_PREFIX}${'A'.repeat(43)}`, 'office', 1)).status).toBe(401);
    expect((await report(admin, 'office', 1)).status).toBe(401);
    expect((await h.call('POST', '/v1/router/report', { body: { router_id: 'office', machines: 1 } })).status).toBe(401);
  });

  it('report what the router sends, checked', async () => {
    const c = await addCustomer();
    for (const body of [{ router_id: '', machines: 1 }, { router_id: 'a b', machines: 1 }, { router_id: 'office', machines: -1 }, { router_id: 'office', machines: 1.5 }, { machines: 1 }]) {
      const res = await h.call('POST', '/v1/router/report', { token: c.key, body });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });
});

describe('the customers page', () => {
  it('uses the admin API, and tells other accounts it is not theirs', () => {
    const script = SCRIPT_PARTS.pages.customers;
    for (const part of ['"/v1/admin/customers"', '"/license"', 'r.status === 403', 'session.admin(false)', 'status: suspend ? "suspended" : "active"']) {
      expect(script).toContain(part);
    }
  });

  it('sits under the Admin tab, which only administrators see', async () => {
    const html = await (await fetch(`${h.base}/customers`)).text();
    const nav = html.match(/<nav class="nav"[^>]*>(.*?)<\/nav>/s)![1];
    expect(nav).toContain('<div class="drop"><button type="button" class="drop-button current"');
    expect(nav).toContain('<a href="/customers" aria-current="page">Customers</a>');
    expect(html).toContain('<a href="/admin">Admin</a> page');
    const adminPage = await (await fetch(`${h.base}/admin`)).text();
    expect(adminPage).toContain('<a href="/customers">Customers</a> page');
    const account = await (await fetch(`${h.base}/account`)).text();
    expect(account).toContain('<div class="drop" hidden><button type="button" class="drop-button"');
  });
});
