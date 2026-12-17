// The welcome email: once to each account with a confirmed address, when an
// administrator sends it from the Emails page. It goes out in the background,
// one email at a time. Each account is claimed just before its email
// (AccountRepo.claimWelcome), so two runs at once, on one task or on several,
// never send an account two; an email that fails gives its claim back, so the
// next run tries that account again. Sending again later reaches only the
// accounts confirmed since. An account that unsubscribed (email/unsubscribe.ts)
// is not sent it.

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
    let sent = 0;
    let failed = 0;
    let skipped = 0;
    for (const account of accounts) {
      if (this.opts.stopping?.()) break;
      // Since the list was read, it may have had one, changed its address or gone.
      const claimed = await this.accounts.claimWelcome(account.accountId, account.email);
      if (!claimed) {
        skipped++;
        continue;
      }
      if (sent + failed > 0) await sleep(interval);
      try {
        await this.outbox.send(this.email(account));
        sent++;
      } catch {
        // The outbox logged and recorded why.
        failed++;
        await this.accounts.releaseWelcome(account.accountId, claimed).catch((err: unknown) =>
          this.log.error({ err, accountId: account.accountId }, 'could not give back a welcome email that failed'),
        );
      }
    }
    const left = accounts.length - sent - failed - skipped;
    this.log.info({ sent, failed, skipped, left }, 'welcome emails sent');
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
