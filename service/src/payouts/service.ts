// Payouts of what machines earn (earnings/earnings.ts) to their owners,
// through Stripe Connect (payouts/stripe.ts).
//
// Setting up: an owner asks for an onboarding link; the first time, a Stripe
// account is made for them and recorded on their account. They give Stripe
// their details on its pages and come back to /earnings. Whether Stripe lets
// the account receive transfers is asked of Stripe when needed: when the
// owner looks, and right before each payout. Nothing here waits on Stripe's
// account webhooks.
//
// The ledger: an owner is owed their share of every day their machines
// served others, once the day is holdDays old, less every payout that is paid
// or still being made. Failed payouts don't count, so their amount is owed
// again. Earnings are read from the machines' daily rollups, which are kept
// forever, so the ledger is worked out from scratch each time.
//
// Paying (job.ts): once a month, on the payout day, one task pays everyone
// owed at least the minimum whose Stripe account can receive transfers. Each
// payout is recorded before its transfer is made, under an id fixed by the
// month, so however often the run starts again, an account is paid once a
// month. A transfer whose outcome is unknown (Stripe could not be reached) is
// looked for by its transfer group before it is tried again.

import type { FastifyBaseLogger } from 'fastify';
import type { StripeConfig } from '../billing/stripe.js';
import type { PayoutConfig } from '../config.js';
import type { Account, AccountRepo } from '../db/accounts.js';
import type { MachineRepo } from '../db/machines.js';
import { type Payout, type PayoutRepo, payoutId } from '../db/payouts.js';
import type { UsageRepo } from '../db/usage.js';
import { dayEarnings, microDollars, monthOf } from '../earnings/earnings.js';
import { machineDays } from '../earnings/load.js';
import { ProviderError } from '../billing/provider.js';
import { conflict, unavailable } from '../errors.js';
import { dayPeriod } from '../util.js';
import { type AccountLink, type ConnectAccount, StripeConnect, StripeError } from './stripe.js';

const DAY_MS = 86_400_000;
const MICROS_PER_CENT = 10_000;
/** How long Stripe's word on an account's setup is reused for the page. */
const SETUP_CACHE_MS = 30_000;
/** Days before any machine served: every rollup is after it. */
const FIRST_DAY = '2000-01-01';
const LAST_DAY = '9999-12-31';

/**
 * not_started: no Stripe account yet. needs_information: Stripe needs more
 * details before it can pay. pending: Stripe is checking them. active: ready
 * to be paid. restricted: Stripe won't let the account receive transfers now.
 * unknown: Stripe could not be asked.
 */
export type SetupStatus = 'not_started' | 'needs_information' | 'pending' | 'active' | 'restricted' | 'unknown';

export interface SetupView {
  status: SetupStatus;
  /** The owner has something to do on Stripe's pages. */
  actionRequired: boolean;
}

export type PayOutcome = 'paid' | 'failed' | 'skipped' | 'unsettled';

export interface PayoutLinks {
  /** The earnings page, with a query string. */
  earnings(query: string): string;
}

/** The payout day of a month: "2026-12-01". */
export function payoutDate(month: string, day: number): string {
  return `${month}-${String(day).padStart(2, '0')}`;
}

/** The last day a payout made on `date` pays for: a day counts once holdDays whole days have passed since it ended. */
export function payableThrough(date: string, holdDays: number): string {
  return dayPeriod(Date.parse(`${date}T00:00:00Z`) - (holdDays + 1) * DAY_MS);
}

/** The next payout day from `today`: this month's, unless it has passed or this month's run is done. */
export function nextPayoutDate(today: string, day: number, thisMonthDone: boolean): string {
  const month = today.slice(0, 7);
  const date = payoutDate(month, day);
  if (today <= date && !thisMonthDone) return date;
  const [y, m] = month.split('-').map(Number) as [number, number];
  return payoutDate(monthOf(Date.UTC(y, m, 1)), day);
}

export function setupView(a: ConnectAccount): SetupView {
  const due = a.due === 'currently_due' || a.due === 'past_due';
  if (a.transfers === 'active') return { status: 'active', actionRequired: due };
  if (due) return { status: 'needs_information', actionRequired: true };
  if (a.transfers === 'pending') return { status: 'pending', actionRequired: false };
  return { status: 'restricted', actionRequired: true };
}

/** Whole cents, in dollars: "25.00". */
const centsText = (micros: number) => (micros / 1_000_000).toFixed(2);

export function payoutView(p: Payout) {
  return {
    id: p.payoutId,
    object: 'payout' as const,
    amount: centsText(p.amountMicros),
    amountMicros: p.amountMicros,
    currency: p.currency,
    status: p.status,
    through: p.through,
    failureCode: p.status === 'failed' ? (p.failureCode ?? null) : null,
    createdAt: p.createdAt,
    paidAt: p.paidAt ?? null,
  };
}

export class PayoutService {
  readonly connect: StripeConnect | null;
  private readonly setups = new Map<string, { at: number; account: ConnectAccount }>();

  constructor(
    private readonly repos: { accounts: AccountRepo; payouts: PayoutRepo; machines: MachineRepo; usage: UsageRepo },
    readonly config: PayoutConfig | null,
    stripe: StripeConfig | null,
    private readonly links: PayoutLinks,
    private readonly log: FastifyBaseLogger,
  ) {
    this.connect = config && stripe ? new StripeConnect(stripe) : null;
  }

  get enabled(): boolean {
    return this.connect !== null;
  }

  /** Where the account's payout setup stands, as Stripe last said (at most SETUP_CACHE_MS ago). */
  async setup(account: Account): Promise<SetupView> {
    if (!account.stripeAccountId) return { status: 'not_started', actionRequired: true };
    const id = account.stripeAccountId;
    const cached = this.setups.get(id);
    if (cached && Date.now() - cached.at < SETUP_CACHE_MS) return setupView(cached.account);
    try {
      const fresh = await this.stripe().getAccount(id);
      if (this.setups.size > 10_000) this.setups.clear();
      this.setups.set(id, { at: Date.now(), account: fresh });
      return setupView(fresh);
    } catch (err) {
      this.log.warn({ err: (err as Error).message, accountId: account.accountId }, 'could not ask Stripe about a payout account');
      return { status: 'unknown', actionRequired: false };
    }
  }

  /** A link to Stripe's onboarding pages; makes the account's Stripe account the first time. */
  async onboardingLink(account: Account): Promise<AccountLink> {
    const stripe = this.stripe();
    let id = account.stripeAccountId;
    if (!id) {
      const made = await this.provider(
        () =>
          stripe.createAccount(
            { email: account.email, name: account.name, accountId: account.accountId },
            // Two clicks at once make one Stripe account.
            `ndexed-payee-${account.accountId}`,
          ),
        account,
      );
      id = (await this.repos.accounts.setStripeAccount(account.accountId, made.id)).stripeAccountId ?? made.id;
      this.log.info({ accountId: account.accountId, stripeAccountId: id }, 'payout account made');
    }
    // Coming back from Stripe, the page shows what Stripe says then.
    this.setups.delete(id);
    const stripeId = id;
    return this.provider(() => stripe.onboardingLink(stripeId, this.links.earnings('payouts=return'), this.links.earnings('payouts=refresh')), account);
  }

  /** A link into the owner's Stripe Express dashboard. */
  async dashboardLink(account: Account): Promise<AccountLink> {
    const stripe = this.stripe();
    const id = account.stripeAccountId;
    if (!id) throw conflict('set up payouts first: POST /v1/payouts/onboarding', 'payouts_not_set_up');
    return this.provider(() => stripe.dashboardLink(id, this.links.earnings('payouts=dashboard')), account);
  }

  /** GET /v1/payouts: the setup, the schedule, what is owed, and the payouts made. */
  async view(account: Account, now = Date.now()) {
    const payouts = await this.repos.payouts.list(account.accountId);
    const config = this.config;
    if (!this.enabled || !config) {
      return { object: 'payouts' as const, enabled: false, currency: 'usd' as const, setup: null, schedule: null, balance: null, payouts: payouts.map(payoutView) };
    }
    const today = dayPeriod(now);
    const through = payableThrough(today, config.holdDays);
    const [run, setup, days] = await Promise.all([
      this.repos.payouts.run(monthOf(now)),
      this.setup(account),
      machineDays(this.repos, account.accountId, FIRST_DAY, LAST_DAY),
    ]);
    let earned = 0;
    let matured = 0;
    for (const { days: list } of days) {
      for (const d of list) {
        const e = dayEarnings(d);
        earned += e;
        if (d.period <= through) matured += e;
      }
    }
    const paid = sum(payouts, 'paid');
    const inProgress = sum(payouts, 'pending');
    const available = Math.max(0, matured - paid - inProgress);
    return {
      object: 'payouts' as const,
      enabled: true,
      currency: 'usd' as const,
      setup,
      schedule: {
        day: config.day,
        nextDate: nextPayoutDate(today, config.day, Boolean(run?.doneAt)),
        minimum: config.minimumUsd.toFixed(2),
        minimumMicros: config.minimumUsd * 1_000_000,
        holdDays: config.holdDays,
      },
      balance: {
        earned: microDollars(earned),
        earnedMicros: earned,
        held: microDollars(earned - matured),
        heldMicros: earned - matured,
        available: microDollars(available),
        availableMicros: available,
        inProgress: microDollars(inProgress),
        inProgressMicros: inProgress,
        paidOut: microDollars(paid),
        paidOutMicros: paid,
      },
      payouts: payouts.map(payoutView),
    };
  }

  /** What the account's machines earned on days up to and including `through`, in micros. */
  async earnedThrough(accountId: string, through: string): Promise<number> {
    let total = 0;
    for (const { days } of await machineDays(this.repos, accountId, FIRST_DAY, through)) for (const d of days) total += dayEarnings(d);
    return total;
  }

  /**
   * Pays one account its payout for a month's run: settles any payout of its
   * still being made, then, unless this month's is made already, pays what it
   * is owed through `through`, if that reaches the minimum and Stripe says the
   * account can receive transfers. unsettled: Stripe could not be reached, or
   * did not answer clearly; the run must try the account again.
   */
  async payAccount(account: Account, month: string, through: string): Promise<PayOutcome> {
    const config = this.config;
    const stripeId = account.stripeAccountId;
    if (!config || !stripeId) return 'skipped';
    const id = payoutId(month);
    let payouts = await this.repos.payouts.list(account.accountId);
    const pending = payouts.filter((p) => p.status === 'pending');
    for (const p of pending) {
      const outcome = await this.settle(p);
      if (outcome === 'unsettled') return outcome;
      if (p.payoutId === id) return outcome;
    }
    if (payouts.some((p) => p.payoutId === id)) return 'skipped';
    if (pending.length) payouts = await this.repos.payouts.list(account.accountId);

    let stripeAccount: ConnectAccount;
    try {
      stripeAccount = await this.stripe().getAccount(stripeId);
    } catch (err) {
      this.log.warn({ err: (err as Error).message, accountId: account.accountId }, 'payout run: could not ask Stripe about an account');
      return 'unsettled';
    }
    if (stripeAccount.transfers !== 'active') {
      this.log.info({ accountId: account.accountId, transfers: stripeAccount.transfers }, 'payout run: account cannot receive transfers yet');
      return 'skipped';
    }
    const owed = (await this.earnedThrough(account.accountId, through)) - sum(payouts, 'paid') - sum(payouts, 'pending');
    const amountMicros = Math.floor(owed / MICROS_PER_CENT) * MICROS_PER_CENT;
    if (amountMicros < config.minimumUsd * 1_000_000) return 'skipped';

    const now = new Date().toISOString();
    const payout: Payout = {
      payoutId: id,
      accountId: account.accountId,
      month,
      amountMicros,
      currency: 'usd',
      status: 'pending',
      through,
      destination: stripeId,
      transferGroup: `ndexed_${account.accountId}_${id}`,
      attempts: 0,
      createdAt: now,
      updatedAt: now,
    };
    // Another task got here first.
    if (!(await this.repos.payouts.create(payout))) return 'skipped';
    return this.settle(payout);
  }

  /** Makes a pending payout's transfer, unless an earlier try made it. */
  private async settle(p: Payout): Promise<PayOutcome> {
    const stripe = this.stripe();
    const log = { accountId: p.accountId, payoutId: p.payoutId, amountMicros: p.amountMicros };
    try {
      const made = await stripe.findTransfer(p.transferGroup);
      if (made) {
        await this.repos.payouts.markPaid(p.accountId, p.payoutId, made.id);
        this.log.info({ ...log, transferId: made.id }, 'payout paid (its transfer was found)');
        return 'paid';
      }
      const attempt = await this.repos.payouts.startAttempt(p.accountId, p.payoutId);
      if (attempt === null) return 'skipped';
      const transfer = await stripe.createTransfer(
        {
          amountCents: p.amountMicros / MICROS_PER_CENT,
          destination: p.destination,
          group: p.transferGroup,
          description: `n-dexed earnings through ${p.through}`,
          metadata: { accountId: p.accountId, payoutId: p.payoutId },
        },
        // A new key for each try: Stripe replays a key's first answer, errors included.
        `${p.transferGroup}_${attempt}`,
      );
      await this.repos.payouts.markPaid(p.accountId, p.payoutId, transfer.id);
      this.log.info({ ...log, transferId: transfer.id }, 'payout paid');
      return 'paid';
    } catch (err) {
      if (err instanceof StripeError && err.refused) {
        await this.repos.payouts.markFailed(p.accountId, p.payoutId, err.code ?? `http_${err.status}`, err.message);
        this.log.error({ ...log, code: err.code, err: err.message }, 'payout failed; its amount is owed again');
        return 'failed';
      }
      this.log.error({ ...log, err: (err as Error).message }, 'payout not settled; the run will try again');
      return 'unsettled';
    }
  }

  private stripe(): StripeConnect {
    if (!this.connect) throw unavailable('payouts are not set up on this server', 'payouts_unavailable');
    return this.connect;
  }

  /** Runs a Stripe call for a person, turning Stripe's failures into errors they can act on. */
  private async provider<T>(call: () => Promise<T>, account: Account): Promise<T> {
    try {
      return await call();
    } catch (err) {
      if (!(err instanceof ProviderError)) throw err;
      this.log.error({ err: err.message, accountId: account.accountId }, 'Stripe call for payouts failed');
      if (err instanceof StripeError && err.refused) {
        throw conflict('Stripe could not set up payouts for your account right now. Try again later, or contact us.', 'stripe_refused');
      }
      throw unavailable('Stripe could not be reached; try again in a minute', 'payouts_unavailable', 60);
    }
  }
}

function sum(payouts: Payout[], status: Payout['status']): number {
  return payouts.filter((p) => p.status === status).reduce((a, p) => a + p.amountMicros, 0);
}
