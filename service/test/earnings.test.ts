// What machines earned: the owner's share of what other accounts paid for the
// requests the machines served them, months that add up their machines' days,
// GET /v1/earnings, and the /earnings page.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { UsageEvent } from '../src/db/usage.js';
import { addMonths, buildEarnings, microDollars, monthOf, monthsBetween, ownerShare } from '../src/earnings/earnings.js';
import { OWNER_SHARE_PERCENT } from '../src/pricing/rates.js';
import { newId } from '../src/util.js';
import { SCRIPT_PARTS } from '../src/web/account/scripts.js';
import { FakeNode } from './support/fakeNode.js';
import { type Harness, startHarness } from './support/harness.js';
import { usageDay as day } from './support/usage.js';

describe("an owner's share", () => {
  it('is 95% of what was paid, rounded down to a whole micro', () => {
    expect(OWNER_SHARE_PERCENT).toBe(95);
    expect(ownerShare(1_000_000)).toBe(950_000);
    expect(ownerShare(333)).toBe(316); // 316.35
    expect(ownerShare(19)).toBe(18); // 18.05
    expect(ownerShare(1)).toBe(0);
    expect(ownerShare(0)).toBe(0);
  });

  it('is written as dollars with six decimals, exactly', () => {
    expect(microDollars(0)).toBe('0.000000');
    expect(microDollars(316)).toBe('0.000316');
    expect(microDollars(12_345_678)).toBe('12.345678');
    expect(microDollars(Number.MAX_SAFE_INTEGER)).toBe('9007199254.740991');
    expect(() => microDollars(-1)).toThrow();
    expect(() => microDollars(0.5)).toThrow();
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
  const machine = (machineId: string, status: 'online' | 'offline' | 'deleted', createdAt: string) => ({
    machineId,
    name: machineId,
    status,
    createdAt: `${createdAt}T00:00:00.000Z`,
  });

  const result = buildEarnings('2026-09', '2026-11', [
    {
      machine: machine('studio', 'online', '2026-09-20'),
      days: [
        day('2026-09-30', { requests: 2, tokens: 1234, costMicros: 1_000_000 }, { requests: 50, tokens: 99_999 }),
        day('2026-10-01', { requests: 1, tokens: 15, costMicros: 333 }),
        day('2026-10-31', { requests: 1, tokens: 1, costMicros: 19 }),
      ],
    },
    { machine: machine('laptop', 'offline', '2026-10-15'), days: [day('2026-10-20', { requests: 3, tokens: 25_000, costMicros: 2_500_000 })] },
    { machine: machine('old', 'deleted', '2026-01-01'), days: [day('2026-09-02', { requests: 1, tokens: 10, costMicros: 1_000 })] },
    // Served only its owner's own requests: listed, earning nothing.
    { machine: machine('own', 'online', '2026-09-01'), days: [day('2026-10-02', { requests: 0, tokens: 0, costMicros: 0 }, { requests: 9, tokens: 900 })] },
  ]);

  it('lists every month of the range, oldest first, with the owner share', () => {
    expect(result).toMatchObject({ object: 'earnings', currency: 'usd', ownerSharePercent: 95, from: '2026-09', to: '2026-11' });
    expect(result.months.map((m) => m.month)).toEqual(['2026-09', '2026-10', '2026-11']);
  });

  it("adds up each machine's network days into its months, and the owner's share of each day", () => {
    const [sep, oct, nov] = result.months;
    expect(sep!.machines).toEqual([
      { machineId: 'studio', name: 'studio', status: 'online', requests: 2, tokens: 1234, charged: '1.000000', chargedMicros: 1_000_000, earnings: '0.950000', earningsMicros: 950_000 },
      { machineId: 'old', name: 'old', status: 'deleted', requests: 1, tokens: 10, charged: '0.001000', chargedMicros: 1_000, earnings: '0.000950', earningsMicros: 950 },
      { machineId: 'own', name: 'own', status: 'online', requests: 0, tokens: 0, charged: '0.000000', chargedMicros: 0, earnings: '0.000000', earningsMicros: 0 },
    ]);
    expect(sep).toMatchObject({ requests: 3, tokens: 1244, charged: '1.001000', earnings: '0.950950' });
    // Highest earnings first. studio's days are rounded each: 316 + 18, not 334.4 rounded.
    expect(oct!.machines.map((m) => [m.name, m.tokens, m.earnings])).toEqual([
      ['laptop', 25_000, '2.375000'],
      ['studio', 16, '0.000334'],
      ['own', 0, '0.000000'],
    ]);
    expect(oct).toMatchObject({ requests: 5, tokens: 25_016, chargedMicros: 2_500_352, earningsMicros: 2_375_334 });
    expect(nov).toMatchObject({ requests: 0, tokens: 0, earnings: '0.000000' });
    expect(result.totals).toEqual({
      requests: 8,
      tokens: 26_260,
      charged: '3.501352',
      chargedMicros: 3_501_352,
      earnings: '3.326284',
      earningsMicros: 3_326_284,
    });
  });

  it('lists machines in the months they existed, and deleted ones only where they served others', () => {
    const names = result.months.map((m) => m.machines.map((x) => x.name).sort());
    // laptop was added in October; old was deleted, and served others only in September.
    expect(names).toEqual([['old', 'own', 'studio'], ['laptop', 'own', 'studio'], ['laptop', 'own', 'studio']]);
    expect(result.months[2]!.machines.every((m) => m.earnings === '0.000000')).toBe(true);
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

  /** A request a machine served: for another account over the network when it cost something, or else for its owner. */
  async function served(m: { accountId: string; machineId: string }, month: string, tokens: number, cost?: { caller: string; micros: number }) {
    const e: UsageEvent = {
      requestId: newId('req'),
      accountId: cost?.caller ?? m.accountId,
      machineId: m.machineId,
      route: 'chat.completions',
      stream: false,
      source: 'api',
      billable: true,
      outcome: 'completed',
      httpStatus: 200,
      promptTokens: tokens,
      completionTokens: 0,
      usageReported: true,
      startedAt: inMonth(month),
      durationMs: 100,
      ...(cost ? { network: true as const, ownerAccountId: m.accountId, tier: 'small' as const, costMicros: cost.micros } : {}),
    };
    await h.services.usage.record(e);
  }

  it('adds up what each machine served others, month by month, for the last 12 months', async () => {
    const { token, account } = await h.signup();
    const caller = await h.signup();
    const studio = { accountId: account.id, machineId: (await h.registerMachine(token, node, { name: 'studio' })).id };
    const laptop = { accountId: account.id, machineId: (await h.registerMachine(token, node, { name: 'laptop' })).id };
    const twoAgo = addMonths(now, -2);
    const paid = (micros: number) => ({ caller: caller.account.id as string, micros });
    await served(studio, twoAgo, 1234, paid(1_000_000));
    await served(studio, now, 50_000, paid(333));
    await served(studio, now, 40_000); // its owner's own request: earns nothing
    await served(laptop, now, 12, paid(10_000_001));
    await served(laptop, addMonths(now, -12), 1_000, paid(100_000_000)); // before the range

    const res = await h.call('GET', '/v1/earnings', { token });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ object: 'earnings', currency: 'usd', ownerSharePercent: 95, from: addMonths(now, -11), to: now });
    expect(res.body.months.map((m: { month: string }) => m.month)).toEqual(monthsBetween(addMonths(now, -11), now));

    const month = (m: string) => res.body.months.find((x: { month: string }) => x.month === m);
    // Two months ago only studio served others, and both machines were added since.
    expect(month(twoAgo).machines).toEqual([
      {
        machineId: studio.machineId,
        name: 'studio',
        status: expect.stringMatching(/^(pending|online|offline)$/),
        requests: 1,
        tokens: 1234,
        charged: '1.000000',
        chargedMicros: 1_000_000,
        earnings: '0.950000',
        earningsMicros: 950_000,
      },
    ]);
    expect(month(addMonths(now, -1))).toMatchObject({ requests: 0, earnings: '0.000000', machines: [] });
    expect(month(now).machines.map((m: { name: string; requests: number; earnings: string }) => [m.name, m.requests, m.earnings])).toEqual([
      ['laptop', 1, '9.500000'],
      ['studio', 1, '0.000316'],
    ]);
    expect(res.body.totals).toEqual({
      requests: 3,
      tokens: 51_246,
      charged: '11.000334',
      chargedMicros: 11_000_334,
      earnings: '10.450316',
      earningsMicros: 10_450_316,
    });

    // A longer range takes in the earlier month; an API key works too.
    const key = (await h.call('POST', '/v1/account/api-keys', { token, body: { name: 'k' } })).body.key;
    const year = await h.call('GET', `/v1/earnings?from=${addMonths(now, -12)}&to=${now}`, { token: key });
    expect(year.status).toBe(200);
    expect(year.body.months).toHaveLength(13);
    expect(year.body.totals.earnings).toBe('105.450316');

    // A deleted machine keeps what it earned, in the months it served others.
    expect((await h.call('DELETE', `/v1/machines/${studio.machineId}`, { token })).status).toBe(204);
    const after = (await h.call('GET', '/v1/earnings', { token })).body;
    expect(after.totals.earnings).toBe('10.450316');
    expect(after.months.find((m: { month: string }) => m.month === twoAgo).machines[0]).toMatchObject({ name: 'studio', status: 'deleted' });

    // The caller paid for those requests, and earned nothing by sending them.
    expect((await h.call('GET', '/v1/earnings', { token: caller.token })).body.totals.earningsMicros).toBe(0);
  });

  it("shows only the account's own machines", async () => {
    const other = await h.signup();
    const res = await h.call('GET', '/v1/earnings', { token: other.token });
    expect(res.status).toBe(200);
    expect(res.body.totals).toEqual({ requests: 0, tokens: 0, charged: '0.000000', chargedMicros: 0, earnings: '0.000000', earningsMicros: 0 });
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

  it('serves the page, with the share, and links to it from the account page', async () => {
    const page = await (await fetch(`${h.base}/earnings`)).text();
    expect(page).toContain('<main class="wide">');
    expect(page).toContain('Your machines earn <strong>95%</strong> of what other members pay for the requests they serve, and n-dexed keeps 5% as its fee.');
    expect(page).not.toContain('for every token');
    expect(page).toContain('<a href="/earnings" aria-current="page">Earnings</a>');
    expect(page).toContain('href="/docs#getEarnings"');
    expect(page).toContain('href="/docs#getPayouts"');
    const account = await (await fetch(`${h.base}/account`)).text();
    expect(account).toContain('<a href="/earnings">Earnings</a>');
    expect(account).toContain('<a href="/account" aria-current="page">Account</a>');
    // Logging in from the page comes back to it.
    expect(SCRIPT_PARTS.pages.earnings).toContain('location.replace("/login?next=/earnings")');
    expect(SCRIPT_PARTS.pages.login).toContain('next === "/earnings"');
    // The docs links point at operations that exist.
    const doc = (await h.call('GET', '/docs/json')).body;
    expect(doc.paths['/v1/earnings'].get.operationId).toBe('getEarnings');
    expect(doc.paths['/v1/payouts'].get.operationId).toBe('getPayouts');
  });
});
