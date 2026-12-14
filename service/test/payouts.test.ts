// Payouts of machine owners' earnings through Stripe Connect: the settings,
// the payout calendar, setting up with Stripe (against a fake Stripe), what is
// owed, the monthly run with its failures and retries, and the public text
// that states the schedule.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import type { UsageEvent } from '../src/db/usage.js';
import { nextPayoutDate, payableThrough, payoutDate, setupView } from '../src/payouts/service.js';
import { STRIPE_CONNECT_API_VERSION, StripeError, connectAccount } from '../src/payouts/stripe.js';
import { newId } from '../src/util.js';
import { ordinal } from '../src/web/shared.js';
import { SCRIPT_PARTS } from '../src/web/account/scripts.js';
import { FakeNode } from './support/fakeNode.js';
import { type Harness, startHarness } from './support/harness.js';
import { FakePayments } from './support/payments.js';

const DAY_MS = 86_400_000;
const asBrowser = { headers: { accept: 'text/html' } };

describe('the payout settings', () => {
  const base = { JWT_SECRET: 'x'.repeat(32), LOCAL_SECRETS_KEY: Buffer.alloc(32).toString('base64'), TABLE_NAME: 't' };
  const stripe = { STRIPE_SECRET_KEY: 'rk_test_abc', STRIPE_WEBHOOK_SECRET: 'whsec_abc' };

  it('are off unless turned on, and need Stripe', () => {
    expect(loadConfig(base).payouts).toBeNull();
    expect(loadConfig({ ...base, ...stripe }).payouts).toBeNull();
    expect(() => loadConfig({ ...base, PAYOUTS_ENABLED: 'true' })).toThrow(/Stripe/);
    expect(loadConfig({ ...base, ...stripe, PAYOUTS_ENABLED: 'true' }).payouts).toEqual({ day: 1, minimumUsd: 25, holdDays: 30 });
    expect(loadConfig({ ...base, ...stripe, PAYOUTS_ENABLED: 'true', PAYOUT_DAY: '15', PAYOUT_MINIMUM_USD: '10', PAYOUT_HOLD_DAYS: '0' }).payouts).toEqual({
      day: 15,
      minimumUsd: 10,
      holdDays: 0,
    });
  });

  it('refuse days a month may not have, a zero minimum, holds over a year, and settings for payouts that are off', () => {
    const on = { ...base, ...stripe, PAYOUTS_ENABLED: 'true' };
    expect(() => loadConfig({ ...on, PAYOUT_DAY: '29' })).toThrow(/PAYOUT_DAY/);
    expect(() => loadConfig({ ...on, PAYOUT_DAY: '0' })).toThrow(/PAYOUT_DAY/);
    expect(() => loadConfig({ ...on, PAYOUT_MINIMUM_USD: '0' })).toThrow(/PAYOUT_MINIMUM_USD/);
    expect(() => loadConfig({ ...on, PAYOUT_MINIMUM_USD: '2.50' })).toThrow(/PAYOUT_MINIMUM_USD/);
    expect(() => loadConfig({ ...on, PAYOUT_HOLD_DAYS: '366' })).toThrow(/PAYOUT_HOLD_DAYS/);
    expect(() => loadConfig({ ...base, ...stripe, PAYOUT_DAY: '15' })).toThrow(/PAYOUTS_ENABLED/);
  });
});

describe('the payout calendar', () => {
  it('pays on the day of the month, for days that ended at least the hold before it', () => {
    expect(payoutDate('2027-01', 1)).toBe('2027-01-01');
    expect(payoutDate('2027-01', 15)).toBe('2027-01-15');
    // 30 days: December 1 ended 30 days before January 1 began.
    expect(payableThrough('2027-01-01', 30)).toBe('2026-12-01');
    expect(payableThrough('2026-03-01', 0)).toBe('2026-02-28');
  });

  it("names the next payout day: this month's until it has passed or its run is done", () => {
    expect(nextPayoutDate('2026-12-14', 1, false)).toBe('2027-01-01');
    expect(nextPayoutDate('2026-12-01', 1, false)).toBe('2026-12-01');
    expect(nextPayoutDate('2026-12-01', 1, true)).toBe('2027-01-01');
    expect(nextPayoutDate('2026-12-10', 15, false)).toBe('2026-12-15');
    expect(nextPayoutDate('2026-12-20', 15, true)).toBe('2027-01-15');
  });

  it('writes days of the month as ordinals', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 28].map(ordinal)).toEqual([
      '1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '28th',
    ]);
  });
});

describe("Stripe's word on an account", () => {
  it('is read from wherever Stripe puts it, and missing parts count as not ready', () => {
    expect(connectAccount({ id: 'acct_1' })).toEqual({ id: 'acct_1', transfers: null, due: null });
    expect(
      connectAccount({
        id: 'acct_2',
        configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { status: 'active' } } } } },
        requirements: { summary: { minimum_deadline: { status: 'eventually_due' } } },
      }),
    ).toEqual({ id: 'acct_2', transfers: 'active', due: 'eventually_due' });
    expect(() => connectAccount({})).toThrow();
  });

  it('becomes a setup status', () => {
    const view = (transfers: string | null, due: string | null) => setupView({ id: 'a', transfers, due });
    expect(view('active', null)).toEqual({ status: 'active', actionRequired: false });
    expect(view('active', 'eventually_due')).toEqual({ status: 'active', actionRequired: false });
    expect(view('active', 'currently_due')).toEqual({ status: 'active', actionRequired: true });
    expect(view('pending', 'currently_due')).toEqual({ status: 'needs_information', actionRequired: true });
    expect(view('restricted', 'past_due')).toEqual({ status: 'needs_information', actionRequired: true });
    expect(view('pending', null)).toEqual({ status: 'pending', actionRequired: false });
    expect(view('restricted', null)).toEqual({ status: 'restricted', actionRequired: true });
    expect(view(null, null)).toEqual({ status: 'restricted', actionRequired: true });
  });

  it('is refused for good on a 4xx, but not on a conflict, a rate limit, a 5xx or no answer', () => {
    expect(new StripeError('x', 400, 'balance_insufficient').refused).toBe(true);
    expect(new StripeError('x', 402, undefined).refused).toBe(true);
    for (const status of [409, 429, 500, 503, undefined]) expect(new StripeError('x', status, undefined).refused, String(status)).toBe(false);
  });
});

describe('payouts, against a fake Stripe', () => {
  let h: Harness;
  let pay: FakePayments;
  let node: FakeNode;
  beforeAll(async () => {
    pay = await FakePayments.start();
    h = await startHarness({ ...pay.config, payouts: { day: 15, minimumUsd: 25, holdDays: 30 } });
    node = await FakeNode.start({ apiKey: 'node-secret-key-0123456789' });
  });
  afterAll(async () => {
    await node.close();
    await h.close();
    await pay.close();
  });

  /** Forgets what Stripe said about setups, so the next look asks again. */
  const forgetSetups = () => h.services.payoutService['setups'].clear();
  const stripeAccountOf = async (accountId: string) => (await h.services.accounts.get(accountId))!.stripeAccountId!;

  /** A request one of the account's machines served for another account, on a day, costing micros. */
  async function served(owner: { token: string; accountId: string }, on: string | number, micros: number) {
    const machineId = (await h.registerMachine(owner.token, node)).id as string;
    const caller = await h.signup();
    const e: UsageEvent = {
      requestId: newId('req'),
      accountId: caller.account.id,
      machineId,
      route: 'chat.completions',
      stream: false,
      source: 'api',
      billable: true,
      outcome: 'completed',
      httpStatus: 200,
      promptTokens: 100,
      completionTokens: 100,
      usageReported: true,
      startedAt: typeof on === 'number' ? on : Date.parse(`${on}T12:00:00Z`),
      durationMs: 100,
      network: true,
      ownerAccountId: owner.accountId,
      tier: 'small',
      costMicros: micros,
    };
    await h.services.usage.record(e);
  }

  /** An owner whose Stripe account can receive transfers. */
  async function payee() {
    const u = await h.signup();
    expect((await h.call('POST', '/v1/payouts/onboarding', { token: u.token })).status).toBe(200);
    const id = await stripeAccountOf(u.account.id);
    Object.assign(pay.connectAccounts.get(id)!, { transfers: 'active', due: null });
    return { token: u.token, accountId: u.account.id as string, stripeAccountId: id };
  }

  it('sets up with Stripe: one account per owner, on hosted pages that come back to /earnings', async () => {
    const unverified = await h.signup(undefined, undefined, { verify: false });
    const before = await h.call('GET', '/v1/payouts', { token: unverified.token });
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({
      object: 'payouts',
      enabled: true,
      currency: 'usd',
      setup: { status: 'not_started', actionRequired: true },
      schedule: { day: 15, minimum: '25.00', minimumMicros: 25_000_000, holdDays: 30 },
      balance: { earned: '0.000000', held: '0.000000', available: '0.000000', inProgress: '0.000000', paidOut: '0.000000' },
      payouts: [],
    });
    expect(before.body.schedule.nextDate).toMatch(/^\d{4}-\d{2}-15$/);
    const refused = await h.call('POST', '/v1/payouts/onboarding', { token: unverified.token });
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('email_not_verified');

    const u = await h.signup();
    const apiKey = (await h.call('POST', '/v1/account/api-keys', { token: u.token, body: { name: 'k' } })).body.key;
    expect((await h.call('POST', '/v1/payouts/onboarding', { token: apiKey })).status).toBe(403);
    const notYet = await h.call('POST', '/v1/payouts/dashboard', { token: u.token });
    expect(notYet.status).toBe(409);
    expect(notYet.body.error.code).toBe('payouts_not_set_up');

    const accounts = pay.connectAccounts.size;
    const res = await h.call('POST', '/v1/payouts/onboarding', { token: u.token });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ object: 'payout_link', url: expect.stringMatching(/^https:\/\/connect\.stripe\.test\/account_onboarding\//) });
    expect(Date.parse(res.body.expiresAt)).toBeGreaterThan(Date.now());
    expect(pay.connectAccounts.size).toBe(accounts + 1);
    const id = await stripeAccountOf(u.account.id);
    const made = pay.connectAccounts.get(id)!;
    // A US recipient account, on the Express dashboard, whose losses and fees the platform takes.
    expect(made.body).toEqual({
      contact_email: u.email,
      display_name: u.account.name,
      identity: { country: 'us' },
      dashboard: 'express',
      defaults: { responsibilities: { fees_collector: 'application', losses_collector: 'application' } },
      configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } } },
      metadata: { accountId: u.account.id },
      include: ['configuration.recipient', 'requirements'],
    });
    expect(made.headers['stripe-version']).toBe(STRIPE_CONNECT_API_VERSION);
    expect(made.headers['idempotency-key']).toBe(`ndexed-payee-${u.account.id}`);
    expect(made.headers['content-type']).toBe('application/json');
    const link = pay.accountLinks.at(-1)!;
    expect(link.account).toBe(id);
    expect(link.use_case).toEqual({
      type: 'account_onboarding',
      account_onboarding: { return_url: expect.stringMatching(/\/earnings\?payouts=return$/), refresh_url: expect.stringMatching(/\/earnings\?payouts=refresh$/) },
    });

    // Stripe needs the owner's details first.
    expect((await h.call('GET', '/v1/payouts', { token: apiKey })).body.setup).toEqual({ status: 'needs_information', actionRequired: true });

    // Again: the same Stripe account, and a new link.
    const again = await h.call('POST', '/v1/payouts/onboarding', { token: u.token });
    expect(again.status).toBe(200);
    expect(again.body.url).not.toBe(res.body.url);
    expect(pay.connectAccounts.size).toBe(accounts + 1);
    expect(await stripeAccountOf(u.account.id)).toBe(id);

    // Stripe checks the details, then lets the account receive transfers.
    Object.assign(made, { transfers: 'pending', due: null });
    forgetSetups();
    expect((await h.call('GET', '/v1/payouts', { token: u.token })).body.setup).toEqual({ status: 'pending', actionRequired: false });
    Object.assign(made, { transfers: 'active' });
    forgetSetups();
    expect((await h.call('GET', '/v1/payouts', { token: u.token })).body.setup).toEqual({ status: 'active', actionRequired: false });
    // Stripe's word is kept for a little while, so reloading the page doesn't ask Stripe each time.
    Object.assign(made, { transfers: 'restricted' });
    expect((await h.call('GET', '/v1/payouts', { token: u.token })).body.setup.status).toBe('active');
    Object.assign(made, { transfers: 'active' });

    const dashboard = await h.call('POST', '/v1/payouts/dashboard', { token: u.token });
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.url).toMatch(/^https:\/\/connect\.stripe\.test\/account_dashboard\//);
    expect(pay.accountLinks.at(-1)!.use_case).toEqual({
      type: 'account_dashboard',
      account_dashboard: { refresh_url: expect.stringMatching(/\/earnings\?payouts=dashboard$/) },
    });
  });

  it("says so when Stripe can't be reached, or refuses", async () => {
    const u = await h.signup();
    expect((await h.call('POST', '/v1/payouts/onboarding', { token: u.token })).status).toBe(200);
    forgetSetups();
    pay.failWith = 503;
    try {
      expect((await h.call('GET', '/v1/payouts', { token: u.token })).body.setup).toEqual({ status: 'unknown', actionRequired: false });
      const down = await h.call('POST', '/v1/payouts/onboarding', { token: u.token });
      expect(down.status).toBe(503);
      expect(down.body.error.code).toBe('payouts_unavailable');
      expect(down.headers.get('retry-after')).toBe('60');
      pay.failWith = 400;
      const refused = await h.call('POST', '/v1/payouts/onboarding', { token: (await h.signup()).token });
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe('stripe_refused');
      // Stripe's own words stay in the logs.
      expect(refused.body.error.message).not.toContain('down for the test');
    } finally {
      pay.failWith = null;
    }
  });

  describe('the monthly run', () => {
    let owner: Awaited<ReturnType<typeof payee>>;
    let waiting: Awaited<ReturnType<typeof payee>>;
    const job = () => h.services.payoutJob;
    const at = (iso: string) => Date.parse(iso);
    const payoutsOf = async (accountId: string) => h.services.payouts.list(accountId);

    beforeAll(async () => {
      owner = await payee();
      await served(owner, '2026-06-10', 30_000_000); // 28.50
      // Set up, but Stripe has not let it receive transfers yet.
      waiting = await payee();
      Object.assign(pay.connectAccounts.get(waiting.stripeAccountId)!, { transfers: 'pending' });
      await served(waiting, '2026-06-10', 100_000_000);
    });

    it('waits for the payout day', async () => {
      expect(await job().tick(at('2030-01-14T23:59:00Z'))).toBe('not-due');
    });

    it('records a refused transfer as failed, owed again, and is done for the month', async () => {
      pay.transferError = { status: 400, code: 'balance_insufficient', message: 'Insufficient funds in Stripe account.' };
      try {
        expect(await job().tick(at('2030-01-15T00:10:00Z'))).toBe('done');
      } finally {
        pay.transferError = null;
      }
      const [failed] = await payoutsOf(owner.accountId);
      expect(failed).toMatchObject({
        payoutId: 'po_203001',
        month: '2030-01',
        amountMicros: 28_500_000,
        status: 'failed',
        through: '2029-12-15',
        destination: owner.stripeAccountId,
        failureCode: 'balance_insufficient',
        attempts: 1,
      });
      expect(pay.transfers.filter((t) => t.destination === owner.stripeAccountId)).toEqual([]);
      // Not ready on Stripe's side: nothing recorded, and nothing sent.
      expect(await payoutsOf(waiting.accountId)).toEqual([]);

      // The page shows it failed, and the amount as available again.
      const view = (await h.call('GET', '/v1/payouts', { token: owner.token })).body;
      expect(view.payouts).toEqual([
        {
          id: 'po_203001',
          object: 'payout',
          amount: '28.50',
          amountMicros: 28_500_000,
          currency: 'usd',
          status: 'failed',
          through: '2029-12-15',
          failureCode: 'balance_insufficient',
          createdAt: expect.any(String),
          paidAt: null,
        },
      ]);
      expect(view.balance).toMatchObject({ available: '28.500000', paidOut: '0.000000' });

      // Done: later checks this month, on this task or another, leave it be.
      expect(await job().tick(at('2030-01-20T00:00:00Z'))).toBe('claimed');
      const other = await startHarness({ ...pay.config, payouts: h.config.payouts }, { dynamo: h.dynamo, config: h.config });
      try {
        expect(await other.services.payoutJob.tick(at('2030-01-20T00:00:00Z'))).toBe('claimed');
      } finally {
        await other.close();
      }
      expect(await h.services.payouts.run('2030-01')).toMatchObject({ doneAt: expect.any(String), paid: 0, failed: 1 });
    });

    it("pays what is owed the next month, rounded down to the cent, with Stripe's records pointing back", async () => {
      await served(owner, '2026-07-10', 2_000_005); // 1.900004
      expect(await job().tick(at('2030-02-15T08:00:00Z'))).toBe('done');
      const [paid] = await payoutsOf(owner.accountId);
      expect(paid).toMatchObject({ payoutId: 'po_203002', amountMicros: 30_400_000, status: 'paid', attempts: 1 });
      const transfer = pay.transfers.at(-1)!;
      expect(transfer).toMatchObject({
        id: paid!.transferId,
        amount: 3040,
        currency: 'usd',
        destination: owner.stripeAccountId,
        transfer_group: `ndexed_${owner.accountId}_po_203002`,
        description: 'n-dexed earnings through 2030-01-15',
        metadata: { accountId: owner.accountId, payoutId: 'po_203002' },
      });
      expect(transfer.headers['idempotency-key']).toBe(`ndexed_${owner.accountId}_po_203002_1`);
      expect(transfer.headers['stripe-version']).toBe(STRIPE_CONNECT_API_VERSION);
      expect(transfer.headers['content-type']).toBe('application/x-www-form-urlencoded');

      // The 4 micros under a cent wait. So does the account Stripe isn't ready to pay.
      const view = (await h.call('GET', '/v1/payouts', { token: owner.token })).body;
      expect(view.balance).toMatchObject({ available: '0.000004', paidOut: '30.400000' });
      expect(view.payouts.map((p: { id: string; status: string }) => [p.id, p.status])).toEqual([
        ['po_203002', 'paid'],
        ['po_203001', 'failed'],
      ]);
      expect(await payoutsOf(waiting.accountId)).toEqual([]);
    });

    it('lets less than the minimum wait for a later month', async () => {
      await served(owner, '2026-08-10', 1_000_000); // 0.95
      const transfers = pay.transfers.length;
      expect(await job().tick(at('2030-03-15T08:00:00Z'))).toBe('done');
      expect((await payoutsOf(owner.accountId)).map((p) => p.payoutId)).toEqual(['po_203002', 'po_203001']);
      expect(pay.transfers).toHaveLength(transfers);
    });

    it("finds a transfer whose answer got lost, instead of paying twice", async () => {
      await served(owner, '2026-09-10', 30_000_000); // 28.50, with 0.950004 waiting: 29.45
      pay.loseTransferAnswer = true;
      const transfers = pay.transfers.length;
      expect(await job().tick(at('2030-04-15T08:00:00Z'))).toBe('retry');
      expect((await payoutsOf(owner.accountId))[0]).toMatchObject({ payoutId: 'po_203004', status: 'pending', amountMicros: 29_450_000 });
      expect(pay.transfers).toHaveLength(transfers + 1);
      // In progress meanwhile, and not available again.
      expect((await h.call('GET', '/v1/payouts', { token: owner.token })).body.balance).toMatchObject({
        available: '0.000004',
        inProgress: '29.450000',
      });

      // The claim holds until its lease lapses; then a task finds the transfer in Stripe.
      expect(await job().tick(at('2030-04-15T08:10:00Z'))).toBe('claimed');
      expect(await job().tick(at('2030-04-15T08:31:00Z'))).toBe('done');
      const [found] = await payoutsOf(owner.accountId);
      expect(found).toMatchObject({ payoutId: 'po_203004', status: 'paid', transferId: pay.transfers.at(-1)!.id, attempts: 1 });
      expect(pay.transfers).toHaveLength(transfers + 1);
    });

    it("tries again when Stripe can't be reached, without recording a payout", async () => {
      await served(owner, '2026-10-10', 40_000_000); // 38.00
      pay.failWith = 503;
      try {
        expect(await job().tick(at('2030-05-15T08:00:00Z'))).toBe('retry');
      } finally {
        pay.failWith = null;
      }
      expect((await payoutsOf(owner.accountId))[0]!.payoutId).toBe('po_203004');
      expect(await job().tick(at('2030-05-15T08:31:00Z'))).toBe('done');
      expect((await payoutsOf(owner.accountId))[0]).toMatchObject({ payoutId: 'po_203005', status: 'paid', amountMicros: 38_000_000 });
      expect(pay.transfers.at(-1)).toMatchObject({ amount: 3800, destination: owner.stripeAccountId });

      // All of it is paid out now, but for the 4 micros.
      const view = (await h.call('GET', '/v1/payouts', { token: owner.token })).body;
      expect(view.balance).toMatchObject({ available: '0.000004', inProgress: '0.000000', paidOut: '97.850000' });
      expect(await payoutsOf(waiting.accountId)).toEqual([]);
    });
  });

  it('owes earnings once they are past the hold, less what was paid out', async () => {
    const owner = await payee();
    const now = Date.now();
    await served(owner, now - 40 * DAY_MS, 30_000_000); // past the hold: 28.50
    await served(owner, now - 5 * DAY_MS, 10_000_000); // held: 9.50
    await served(owner, now, 1_000); // today, held: 0.00095
    const res = await h.call('GET', '/v1/payouts', { token: owner.token });
    expect(res.body.balance).toEqual({
      earned: '38.000950',
      earnedMicros: 38_000_950,
      held: '9.500950',
      heldMicros: 9_500_950,
      available: '28.500000',
      availableMicros: 28_500_000,
      inProgress: '0.000000',
      inProgressMicros: 0,
      paidOut: '0.000000',
      paidOutMicros: 0,
    });
  });

  it('states the schedule in the terms, on the home page and on /earnings', async () => {
    const terms = (await (await fetch(`${h.base}/terms`, asBrowser)).text()).replaceAll('<span class="nd">n-dexed</span>', 'n-dexed');
    expect(terms).toContain('Last updated <time datetime="2026-12-14">December 14, 2026</time>');
    expect(terms).toContain('n-dexed pays you through Stripe, to a Stripe account you set up from your Earnings page.');
    expect(terms).toContain('For now, payouts are made only to Stripe accounts in the United States.');
    expect(terms).toContain(
      'Payouts are made once a month, on the 15th (UTC). A payout pays what you earned on days that ended at least 30 days before it, less what earlier payouts paid, once that comes to at least $25;',
    );
    expect(terms).toContain("<li>Machine owners are paid once a month through Stripe, once they're owed at least $25, for earnings at least 30 days old.</li>");
    expect(terms).not.toContain("doesn't make payouts yet");
    const home = (await (await fetch(`${h.base}/`, asBrowser)).text()).replaceAll('<span class="nd">n-dexed</span>', 'n-dexed');
    expect(home).toContain("Once a month, on the 15th (UTC), n-dexed pays what you've earned through Stripe, once it comes to at least $25.");
    expect(home).not.toContain('will be published before they begin');
    // The page fills in the schedule from GET /v1/payouts.
    expect(SCRIPT_PARTS.pages.earnings).toContain('"/v1/payouts"');
  });
});

describe('a server that makes no payouts', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness();
  });
  afterAll(async () => {
    await h.close();
  });

  it('says so, and its terms and home page say payouts will be published first', async () => {
    const { token } = await h.signup();
    const res = await h.call('GET', '/v1/payouts', { token });
    expect(res.body).toEqual({ object: 'payouts', enabled: false, currency: 'usd', setup: null, schedule: null, balance: null, payouts: [] });
    const link = await h.call('POST', '/v1/payouts/onboarding', { token });
    expect(link.status).toBe(503);
    expect(link.body.error.code).toBe('payouts_unavailable');
    expect(await h.services.payoutJob.tick()).toBe('off');
    const terms = (await (await fetch(`${h.base}/terms`, asBrowser)).text()).replaceAll('<span class="nd">n-dexed</span>', 'n-dexed');
    expect(terms).toContain("n-dexed doesn't make payouts yet. Before payouts begin, we'll publish when and how they're made, and any minimum amount.");
    expect(terms).toContain('Last updated <time datetime="2026-12-12">December 12, 2026</time>');
    const page = await (await fetch(`${h.base}/earnings`)).text();
    expect(page).toContain('<p id="payouts-off" hidden>n-dexed doesn\'t make payouts yet.');
  });
});
