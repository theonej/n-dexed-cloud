// Sending email: SES in production. Tests use MemoryMailer; local development
// prints messages instead (scripts/dev.ts). The Outbox records each email it
// sends or fails to send (db/emails.ts), for the administrators' Emails page.

import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import type { FastifyBaseLogger } from 'fastify';
import type { EmailKind, EmailLogRepo } from '../db/emails.js';
import { unavailable } from '../errors.js';

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Where replies go, when not to the sender. */
  replyTo?: string;
  /** What it is, for the record of emails sent. */
  kind: EmailKind;
  /** The account it is about, if any: deleting the account deletes its record. */
  accountId?: string | undefined;
  /**
   * For an email the account can do without: the link that unsubscribes it
   * with one click, which goes in the List-Unsubscribe headers (RFC 8058) for
   * the mail program's own Unsubscribe button.
   */
  unsubscribeUrl?: string | undefined;
}

/** The headers that let a mail program unsubscribe the recipient with one click (RFC 8058). */
export function unsubscribeHeaders(url: string): { Name: string; Value: string }[] {
  return [
    { Name: 'List-Unsubscribe', Value: `<${url}>` },
    { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
  ];
}

export interface Mailer {
  send(email: Email): Promise<void>;
  close?(): void;
}

export class SesMailer implements Mailer {
  private readonly client: SESv2Client;

  constructor(private readonly opts: { from: string; region?: string | undefined; configurationSet?: string | undefined }) {
    this.client = new SESv2Client(opts.region ? { region: opts.region } : {});
  }

  async send(email: Email): Promise<void> {
    const text = (Data: string) => ({ Data, Charset: 'UTF-8' });
    await this.client.send(
      new SendEmailCommand({
        FromEmailAddress: this.opts.from,
        Destination: { ToAddresses: [email.to] },
        ...(email.replyTo ? { ReplyToAddresses: [email.replyTo] } : {}),
        Content: {
          Simple: {
            Subject: text(email.subject),
            Body: { Text: text(email.text), Html: text(email.html) },
            ...(email.unsubscribeUrl ? { Headers: unsubscribeHeaders(email.unsubscribeUrl) } : {}),
          },
        },
        ...(this.opts.configurationSet ? { ConfigurationSetName: this.opts.configurationSet } : {}),
      }),
    );
  }

  close() {
    this.client.destroy();
  }
}

/** Keeps messages instead of sending them, for tests. */
export class MemoryMailer implements Mailer {
  readonly sent: Email[] = [];
  /** Set to make sending fail, as it would with SES unavailable. */
  failing = false;

  async send(email: Email): Promise<void> {
    if (this.failing) throw new Error('mail service unavailable');
    this.sent.push(email);
  }
}

/**
 * Sends the service's emails. send() waits, and fails with 503 when the email
 * could not be sent, for requests whose answer depends on it. later() works
 * in the background and only logs a failure: a slow or failing SES then never
 * breaks sign-up, and the time a password-reset request takes does not reveal
 * whether the address has an account.
 */
export class Outbox {
  private readonly pending = new Set<Promise<void>>();

  constructor(
    private readonly mailer: Mailer,
    private readonly log: FastifyBaseLogger,
    private readonly emails: Pick<EmailLogRepo, 'record'> | null = null,
  ) {}

  async send(email: Email): Promise<void> {
    if (!(await this.deliver(email))) {
      throw unavailable('the email could not be sent; try again in a minute', 'email_unavailable', 60);
    }
  }

  /** Prepares an email in the background (null: nothing to send) and sends it. */
  later(prepare: () => Promise<Email | null>): void {
    this.background(async () => {
      const email = await prepare();
      if (email) await this.deliver(email);
    }, 'could not prepare an email');
  }

  /** Runs work in the background that sends emails itself, with send(); idle() waits for it too. */
  background(work: () => Promise<void>, failure = 'could not send emails'): void {
    const job: Promise<void> = work()
      .catch((err: unknown) => this.log.error({ err }, failure))
      .finally(() => this.pending.delete(job));
    this.pending.add(job);
  }

  /** Resolves once the background work started so far has finished. */
  async idle(): Promise<void> {
    while (this.pending.size) await Promise.all([...this.pending]);
  }

  private async deliver(email: Email): Promise<boolean> {
    let error: string | undefined;
    try {
      await this.mailer.send(email);
      this.log.info({ kind: email.kind, subject: email.subject }, 'email sent');
    } catch (err) {
      error = (err instanceof Error && err.name ? err.name : 'Error').slice(0, 100);
      this.log.error({ err, kind: email.kind, subject: email.subject }, 'email not sent');
    }
    await this.remember(email, error);
    return error === undefined;
  }

  /** Records the email, sent or not. A failure to record it is only logged: the email matters more. */
  private async remember(email: Email, error: string | undefined): Promise<void> {
    if (!this.emails) return;
    try {
      await this.emails.record({ kind: email.kind, to: email.to, accountId: email.accountId, status: error === undefined ? 'sent' : 'failed', error });
    } catch (err) {
      this.log.error({ err, kind: email.kind }, 'could not record an email');
    }
  }
}
