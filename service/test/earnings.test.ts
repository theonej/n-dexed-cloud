// What machines earned: exact amounts at the price per token, months that add
// up their machines' days, GET /v1/earnings, and the /earnings page.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import type { UsageEvent } from '../src/db/usage.js';
import { TokenPrice, addMonths, buildEarnings, monthOf, monthsBetween } from '../src/earnings/earnings.js';
import { newId } from '../src/util.js';
import { SCRIPT_PARTS } from '../src/web/account/scripts.js';
import { FakeNode } from './support/fakeNode.js';
import { type Harness, startHarness } from './support/harness.js';

describe('a price per token', () => {
  it('prices tokens exactly, to the price\'s own decimals and at least cents', () => {
    const p = TokenPrice.parse('0.0001');
    expect(p.text).toBe('0.0001');
    expect(p.format(p.units(12_345))).toBe('1.2345');
    expect(p.format(p.units(0))).toBe('0.0000');
    expect(p.format(p.units(1))).toBe('0.0001');
    // Where floats go wrong: 3 × 0.0001 is 0.00030000000000000003 in JavaScript.
    expect(p.format(p.units(3))).toBe('0.0003');
    expect(p.format(p.units(Number.MAX_SAFE_INTEGER))).toBe('900719925474.0991');

    const cents = TokenPrice.parse('2');
    expect(cents.format(cents.units(3))).toBe('6.00');
    const fine = TokenPrice.parse('0.0000025');
    expect(fine.format(fine.units(1_000_000))).toBe('2.5000000');
    expect(TokenPrice.parse('00.50').text).toBe('0.50');
  });

  it('refuses anything but a plain decimal number of dollars', () => {
    for (const bad of ['', '-0.1', '1e-4', '.0001', '0.', '$0.0001', '0,0001', '0.0000000000001', ' 1']) {
      expect(() => TokenPrice.parse(bad), bad).toThrow(/decimal number/);
    }
  });

  it('is read from PRICE_PER_TOKEN_USD, and is 0.0001 without it', () => {
    const base = { JWT_SECRET: 'x'.repeat(32), LOCAL_SECRETS_KEY: Buffer.alloc(32).toString('base64'), TABLE_NAME: 't' };
    expect(loadConfig(base).pricePerTokenUsd).toBe('0.0001');
    expect(loadConfig({ ...base, PRICE_PER_TOKEN_USD: '0.00002' }).pricePerTokenUsd).toBe('0.00002');
    expect(() => loadConfig({ ...base, PRICE_PER_TOKEN_USD: '1/10000' })).toThrow(/PRICE_PER_TOKEN_USD/);
  });
});

describe('months', () => {
  it('count across years', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-12', -11)).toBe('2026-01');
    expect(monthsBetween('2025-11', '2026-02')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
    expect(monthsBetween('2026-03', '2026-03')).toEqual(['2026-03']);
    expect(monthOf(Date.UTC(2026, 11, 31, 23, 59))).toBe('2026-12');
  });
});

describe('earnings by month', () => {
  const price = TokenPrice.parse('0.0001');
  const day = (period: string, promptTokens: number, completionTokens: number, requests = 1) => ({
    period,
    requests,
    errors: 0,
    promptTokens,
    completionTokens,
    totalTokens: promptTokens + completionTokens,
    durationMs: 0,
    nonBillableRequests: 0,
    nonBillablePromptTokens: 0,
    nonBillableCompletionTokens: 0,
    nonBillableTokens: 0,
    networkRequests: 0,
    networkTokens: 0,
    costMicros: 0,
  });
  const machine = (machineId: string, status: 'online' | 'offline' | 'deleted', createdAt: string) => ({
    machineId,
    name: machineId,
    status,
    createdAt: `${createdAt}T00:00:00.000Z`,
  });

  const result = buildEarnings(price, '2026-09', '2026-11', [
    { machine: machine('studio', 'online', '2026-09-20'), days: [day('2026-09-30', 1000, 234), day('2026-10-01', 10, 5), day('2026-10-31', 0, 1)] },
    { machine: machine('laptop', 'offline', '2026-10-15'), days: [day('2026-10-20', 20_000, 5_000, 3)] },
    { machine: machine('old', 'deleted', '2026-01-01'), days: [day('2026-09-02', 5, 5)] },
  ]);

  it('lists every month of the range, oldest first, with the price it was counted at', () => {
    expect(result).toMatchObject({ object: 'earnings', currency: 'usd', pricePerToken: '0.0001', from: '2026-09', to: '2026-11' });
    expect(result.months.map((m) => m.month)).toEqual(['2026-09', '2026-10', '2026-11']);
    for (const m of result.months) expect(m.pricePerToken).toBe('0.0001');
  });

  it("adds each machine's days into its months, and prices every token", () => {
    const [sep, oct, nov] = result.months;
    expect(sep!.machines).toEqual([
      { machineId: 'studio', name: 'studio', status: 'online', requests: 1, promptTokens: 1000, completionTokens: 234, totalTokens: 1234, earnings: '0.1234' },
      { machineId: 'old', name: 'old', status: 'deleted', requests: 1, promptTokens: 5, completionTokens: 5, totalTokens: 10, earnings: '0.0010' },
    ]);
    expect(sep).toMatchObject({ requests: 2, totalTokens: 1244, earnings: '0.1244' });
    // Highest earnings first.
    expect(oct!.machines.map((m) => [m.name, m.totalTokens, m.earnings])).toEqual([
      ['laptop', 25_000, '2.5000'],
      ['studio', 16, '0.0016'],
    ]);
    expect(oct).toMatchObject({ requests: 5, promptTokens: 20_010, completionTokens: 5_006, earnings: '2.5016' });
    expect(nov).toMatchObject({ requests: 0, totalTokens: 0, earnings: '0.0000' });
    expect(result.totals).toEqual({ requests: 7, promptTokens: 21_015, completionTokens: 5_245, totalTokens: 26_260, earnings: '2.6260' });
  });

  it('lists machines in the months they existed, and deleted ones only where they served requests', () => {
    const names = result.months.map((m) => m.machines.map((x) => x.name).sort());
    // laptop was added in October; old was deleted, and served requests only in September.
    expect(names).toEqual([['old', 'studio'], ['laptop', 'studio'], ['laptop', 'studio']]);
    expect(result.months[2]!.machines.every((m) => m.earnings === '0.0000')).toBe(true);
  });
});

describe('GET /v1/earnings and the /earnings page', () => {
  let h: Harness;
  let node: FakeNode;
  beforeAll(async () => {
    h = await startHarness();
    node = await FakeNode.start({ apiKey: 'node-secret-key-0123456789' });
  });
  afterAll(async () => {
    await node.close();
    await h.close();
  });

  const now = monthOf(Date.now());
  /** Midday on the 10th of a month, so no time zone moves it into another. */
  const inMonth = (month: string) => Date.parse(`${month}-10T12:00:00Z`);

  async function served(accountId: string, machineId: string, month: string, promptTokens: number, completionTokens: number) {
    const e: UsageEvent = {
      requestId: newId('req'),
      accountId,
      machineId,
      route: 'chat.completions',
      stream: false,
      source: 'api',
      billable: true,
      outcome: 'completed',
      httpStatus: 200,
      promptTokens,
      completionTokens,
      usageReported: true,
      startedAt: inMonth(month),
      durationMs: 100,
    };
    await h.services.usage.record(e);
  }

  it('adds up what each machine served, month by month, for the last 12 months', async () => {
    const { token, account } = await h.signup();
    const studio = await h.registerMachine(token, node, { name: 'studio' });
    const laptop = await h.registerMachine(token, node, { name: 'laptop' });
    const twoAgo = addMonths(now, -2);
    await served(account.id, studio.id, twoAgo, 900, 334);
    await served(account.id, studio.id, now, 40_000, 10_000);
    await served(account.id, laptop.id, now, 10, 2);
    await served(account.id, laptop.id, addMonths(now, -12), 1_000_000, 0); // before the range

    const res = await h.call('GET', '/v1/earnings', { token });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ object: 'earnings', currency: 'usd', pricePerToken: '0.0001', from: addMonths(now, -11), to: now });
    expect(res.body.months.map((m: { month: string }) => m.month)).toEqual(monthsBetween(addMonths(now, -11), now));

    const month = (m: string) => res.body.months.find((x: { month: string }) => x.month === m);
    // Two months ago only studio served requests, and both machines were added since.
    expect(month(twoAgo).machines).toEqual([
      { machineId: studio.id, name: 'studio', status: expect.stringMatching(/^(pending|online|offline)$/), requests: 1, promptTokens: 900, completionTokens: 334, totalTokens: 1234, earnings: '0.1234' },
    ]);
    expect(month(addMonths(now, -1))).toMatchObject({ requests: 0, earnings: '0.0000', machines: [] });
    expect(month(now).machines.map((m: { name: string; earnings: string }) => [m.name, m.earnings])).toEqual([
      ['studio', '5.0000'],
      ['laptop', '0.0012'],
    ]);
    expect(res.body.totals).toEqual({ requests: 3, promptTokens: 40_910, completionTokens: 10_336, totalTokens: 51_246, earnings: '5.1246' });

    // A longer range takes in the earlier month; an API key works too.
    const key = (await h.call('POST', '/v1/account/api-keys', { token, body: { name: 'k' } })).body.key;
    const year = await h.call('GET', `/v1/earnings?from=${addMonths(now, -12)}&to=${now}`, { token: key });
    expect(year.status).toBe(200);
    expect(year.body.months).toHaveLength(13);
    expect(year.body.totals.earnings).toBe('105.1246');

    // A deleted machine keeps what it earned, in the months it served requests.
    expect((await h.call('DELETE', `/v1/machines/${studio.id}`, { token })).status).toBe(204);
    const after = (await h.call('GET', '/v1/earnings', { token })).body;
    expect(after.totals.earnings).toBe('5.1246');
    expect(after.months.find((m: { month: string }) => m.month === twoAgo).machines[0]).toMatchObject({ name: 'studio', status: 'deleted' });
  });

  it("shows only the account's own machines", async () => {
    const other = await h.signup();
    const res = await h.call('GET', '/v1/earnings', { token: other.token });
    expect(res.status).toBe(200);
    expect(res.body.totals).toEqual({ requests: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0, earnings: '0.0000' });
    expect(res.body.months.every((m: { machines: unknown[] }) => m.machines.length === 0)).toBe(true);
  });

  it('refuses bad ranges and callers without credentials', async () => {
    const { token } = await h.signup();
    expect((await h.call('GET', '/v1/earnings')).status).toBe(401);
    for (const query of ['from=2026-13', 'to=2026-1', 'from=26-01', 'to=2026-12-01']) {
      const res = await h.call('GET', `/v1/earnings?${query}`, { token });
      expect(res.status, query).toBe(400);
    }
    expect((await h.call('GET', '/v1/earnings?from=2026-12&to=2026-11', { token })).body.error.message).toMatch(/after/);
    expect((await h.call('GET', '/v1/earnings?from=2024-12&to=2026-12', { token })).body.error.message).toMatch(/24 months/);
    expect((await h.call('GET', '/v1/earnings?from=2025-01&to=2026-12', { token })).status).toBe(200);
  });

  it('serves the page, with the price, and links to it from the account page', async () => {
    const page = await (await fetch(`${h.base}/earnings`)).text();
    expect(page).toContain('<main class="wide">');
    expect(page).toContain('<strong>$0.0001</strong> for every token');
    expect(page).toContain('<a href="/earnings" aria-current="page">Earnings</a>');
    expect(page).toContain('href="/docs#getEarnings"');
    const account = await (await fetch(`${h.base}/account`)).text();
    expect(account).toContain('<a href="/earnings">Earnings</a>');
    expect(account).toContain('<a href="/account" aria-current="page">Account</a>');
    // Logging in from the page comes back to it.
    expect(SCRIPT_PARTS.pages.earnings).toContain('location.replace("/login?next=/earnings")');
    expect(SCRIPT_PARTS.pages.login).toContain('next === "/earnings"');
    // The docs link points at an operation that exists.
    const doc = (await h.call('GET', '/docs/json')).body;
    expect(doc.paths['/v1/earnings'].get.operationId).toBe('getEarnings');
  });
});
