// The welcome email: once to each account with a confirmed address. An
// account gets it as soon as its address is confirmed (welcome(), from
// routes/account.ts); an administrator can send it from the Emails page to
// the confirmed accounts that have not had it (start()): those confirmed
// before it was sent on confirming, and any whose email failed. It goes out
// in the background. Each account is claimed just before its email
// (AccountRepo.claimWelcome), so a confirmation and a run at once, or two
// runs, on one task or on several, never send an account two; an email that
// fails gives its claim back, so the next run tries that account again. An
// account that unsubscribed (email/unsubscribe.ts) is not sent it.

import type { FastifyBaseLogger } from 'fastify';
import type { AccountRepo, AccountSummary } from '../db/accounts.js';
import type { Email, Outbox } from './mailer.js';
import { welcomeEmail } from './messages.js';

/** The time between two welcome emails: at most 5 a second, well within the mail service's sending rate. */
export const WELCOME_INTERVAL_MS = 200;

export interface WelcomeStatus {
  /** Accounts with a confirmed address. */
  confirmed: number;
  /** Of those, the ones that have had the welcome email. */
  welcomed: number;
  /** Of those, the ones that have not, and have not unsubscribed: sending it reaches these. */
  waiting: number;
  /** Of the confirmed accounts, the ones that unsubscribed from emails like it. */
  unsubscribed: number;
  /** Whether this task is sending them now. */
  sending: boolean;
}

export class WelcomeEmails {
  private running = false;

  constructor(
    private readonly accounts: Pick<AccountRepo, 'listAll' | 'claimWelcome' | 'releaseWelcome'>,
    private readonly outbox: Pick<Outbox, 'send' | 'background'>,
    private readonly links: {
      faq: string;
      messages: string;
      /** The links that unsubscribe an account: the page, and the one for the mail program's button. */
      unsubscribe: (accountId: string) => { page: string; oneClick: string };
    },
    private readonly log: FastifyBaseLogger,
    private readonly opts: {
      intervalMs?: number;
      /** True once the service is shutting down: the run stops before its next email. */
      stopping?: () => boolean;
    } = {},
  ) {}

  /** The welcome email for an account. */
  email(account: Pick<AccountSummary, 'accountId' | 'email'>): Email {
    return welcomeEmail({
      to: account.email,
      accountId: account.accountId,
      faqUrl: this.links.faq,
      messagesUrl: this.links.messages,
      unsubscribe: this.links.unsubscribe(account.accountId),
    });
  }

  /**
   * Welcomes an account whose address was just confirmed, in the background,
   * unless it has had the email already: an account that changes its address
   * later is not welcomed again.
   */
  welcome(account: Pick<AccountSummary, 'accountId' | 'email'>): void {
    this.outbox.background(async () => {
      const result = await this.sendOne(account);
      if (result !== 'skipped') this.log.info({ accountId: account.accountId, result }, 'welcome email on confirming');
    }, 'could not send a welcome email');
  }

  /** How many accounts are confirmed, and how many of them have had it. It reads every account. */
  async status(): Promise<WelcomeStatus> {
    return this.count(await this.accounts.listAll());
  }

  /**
   * Starts sending the email to every confirmed account that has not had it,
   * in the background; returns how many those are, and the status. While a
   * run is going on this task, it starts none and queues 0.
   */
  async start(): Promise<WelcomeStatus & { queued: number }> {
    const all = await this.accounts.listAll();
    const status = this.count(all);
    if (this.running) return { ...status, queued: 0 };
    const waiting = all.filter(isWaiting).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    if (!waiting.length) return { ...status, queued: 0 };
    this.running = true;
    this.outbox.background(async () => {
      try {
        await this.run(waiting);
      } finally {
        this.running = false;
      }
    }, 'could not send the welcome emails');
    return { ...status, sending: true, queued: waiting.length };
  }

  private async run(accounts: AccountSummary[]): Promise<void> {
    const interval = this.opts.intervalMs ?? WELCOME_INTERVAL_MS;
    const counts = { sent: 0, failed: 0, skipped: 0 };
    let paced = false;
    for (const account of accounts) {
      if (this.opts.stopping?.()) break;
      if (paced) await sleep(interval);
      const result = await this.sendOne(account);
      counts[result]++;
      paced = result !== 'skipped';
    }
    const left = accounts.length - counts.sent - counts.failed - counts.skipped;
    this.log.info({ ...counts, left }, 'welcome emails sent');
  }

  /**
   * Claims the account and sends its email. skipped: not claimed, as it has
   * had one, is not confirmed, has another address or is gone. failed: the
   * claim is given back.
   */
  private async sendOne(account: Pick<AccountSummary, 'accountId' | 'email'>): Promise<'sent' | 'failed' | 'skipped'> {
    const claimed = await this.accounts.claimWelcome(account.accountId, account.email);
    if (!claimed) return 'skipped';
    try {
      await this.outbox.send(this.email(account));
      return 'sent';
    } catch {
      // The outbox logged and recorded why.
      await this.accounts.releaseWelcome(account.accountId, claimed).catch((err: unknown) =>
        this.log.error({ err, accountId: account.accountId }, 'could not give back a welcome email that failed'),
      );
      return 'failed';
    }
  }

  private count(all: AccountSummary[]): WelcomeStatus {
    const confirmed = all.filter((a) => a.emailVerifiedAt);
    return {
      confirmed: confirmed.length,
      welcomed: confirmed.filter((a) => a.welcomedAt).length,
      waiting: confirmed.filter(isWaiting).length,
      unsubscribed: confirmed.filter((a) => a.unsubscribedAt).length,
      sending: this.running,
    };
  }
}

const isWaiting = (a: AccountSummary) => Boolean(a.emailVerifiedAt) && !a.welcomedAt && !a.unsubscribedAt;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
