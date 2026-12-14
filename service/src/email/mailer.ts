// Sending email: SES in production. Tests use MemoryMailer; local development
// prints messages instead (scripts/dev.ts).

import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import type { FastifyBaseLogger } from 'fastify';
import { unavailable } from '../errors.js';

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Where replies go, when not to the sender. */
  replyTo?: string;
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
        Content: { Simple: { Subject: text(email.subject), Body: { Text: text(email.text), Html: text(email.html) } } },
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
  ) {}

  async send(email: Email): Promise<void> {
    if (!(await this.deliver(email))) {
      throw unavailable('the email could not be sent; try again in a minute', 'email_unavailable', 60);
    }
  }

  /** Prepares an email in the background (null: nothing to send) and sends it. */
  later(prepare: () => Promise<Email | null>): void {
    const job: Promise<void> = prepare()
      .then(async (email) => void (email && (await this.deliver(email))))
      .catch((err: unknown) => this.log.error({ err }, 'could not prepare an email'))
      .finally(() => this.pending.delete(job));
    this.pending.add(job);
  }

  /** Resolves once the background work started so far has finished. */
  async idle(): Promise<void> {
    while (this.pending.size) await Promise.all([...this.pending]);
  }

  private async deliver(email: Email): Promise<boolean> {
    try {
      await this.mailer.send(email);
      this.log.info({ subject: email.subject }, 'email sent');
      return true;
    } catch (err) {
      this.log.error({ err, subject: email.subject }, 'email not sent');
      return false;
    }
  }
}
