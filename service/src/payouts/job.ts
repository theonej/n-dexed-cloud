// The monthly payout run (payouts/service.ts). Every task checks every few
// minutes; from the payout day on, the one that claims the month's run in the
// database pays every payee, so the run happens once however many tasks there
// are. If it can't finish (Stripe could not be reached, or the task stopped),
// the claim lapses and a task runs it again: payouts already made stay made,
// and payouts whose outcome is unknown are looked for in Stripe first.

import type { FastifyBaseLogger } from 'fastify';
import type { AccountRepo } from '../db/accounts.js';
import type { PayoutRepo } from '../db/payouts.js';
import { monthOf } from '../earnings/earnings.js';
import { dayPeriod } from '../util.js';
import { type PayoutService, payableThrough, payoutDate } from './service.js';

/** How often each task looks for a run that is due. */
export const CHECK_INTERVAL_MS = 10 * 60_000;
/** How long a task holds a run before another may take it over. */
export const LEASE_MS = 30 * 60_000;

export type RunResult = 'off' | 'not-due' | 'claimed' | 'retry' | 'done';

export class PayoutJob {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<unknown> | undefined;
  private stopped = false;

  constructor(
    private readonly service: PayoutService,
    private readonly repos: { accounts: AccountRepo; payouts: PayoutRepo },
    private readonly log: FastifyBaseLogger,
  ) {}

  start(): void {
    if (!this.service.enabled) return;
    this.stopped = false;
    const tick = () => {
      if (this.stopped) return;
      this.running = this.tick()
        .catch((err: unknown) => this.log.error({ err }, 'payout run failed'))
        .finally(() => {
          if (!this.stopped) {
            this.timer = setTimeout(tick, CHECK_INTERVAL_MS * (0.8 + Math.random() * 0.4));
            this.timer.unref();
          }
        });
    };
    this.timer = setTimeout(tick, 30_000 + Math.random() * 60_000);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }

  /** Runs this month's payouts, if they are due, not done, and no other task is running them. */
  async tick(now = Date.now()): Promise<RunResult> {
    const config = this.service.config;
    if (!this.service.enabled || !config) return 'off';
    const month = monthOf(now);
    const date = payoutDate(month, config.day);
    if (dayPeriod(now) < date) return 'not-due';
    if (!(await this.repos.payouts.claimRun(month, LEASE_MS, now))) return 'claimed';

    const through = payableThrough(date, config.holdDays);
    const counts = { paid: 0, failed: 0, skipped: 0, unsettled: 0 };
    for (const account of await this.repos.accounts.listPayees()) {
      try {
        counts[await this.service.payAccount(account, month, through)]++;
      } catch (err) {
        this.log.error({ err, accountId: account.accountId, month }, 'payout run: an account could not be paid');
        counts.unsettled++;
      }
    }
    this.log.info({ month, through, ...counts }, 'payout run');
    if (counts.unsettled) return 'retry';
    await this.repos.payouts.finishRun(month, counts);
    return 'done';
  }
}
