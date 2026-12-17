// For local development only (scripts/dev.ts): a mailer that keeps the
// emails the server would have sent, and pages that show them as their
// recipients would see them.
//
//   /dev/emails                     every email sent since the server started
//   /dev/emails/<n>                 one of them, as HTML (?format=text: as plain text)
//   /dev/emails/welcome?to=<email>  the welcome email for an address, without sending it
//
// The production app never has these routes.

import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Email, Mailer } from '../src/email/mailer.js';
import { esc } from '../src/web/shared.js';

/** Most emails kept: the oldest go first. */
export const DEV_MAILBOX_SIZE = 200;

export interface KeptEmail extends Email {
  /** Its number, from 1, in the order sent. */
  n: number;
  sentAt: string;
}

/** Keeps each email instead of sending it, and prints it with the link to its page. */
export class DevMailbox implements Mailer {
  readonly kept: KeptEmail[] = [];
  private next = 1;

  constructor(
    private readonly base: string,
    private readonly print: (line: string) => void = console.log,
  ) {}

  async send(email: Email): Promise<void> {
    const kept = { ...email, n: this.next++, sentAt: new Date().toISOString() };
    this.kept.push(kept);
    if (this.kept.length > DEV_MAILBOX_SIZE) this.kept.shift();
    this.print(`\n──── email to ${email.to}: ${email.subject}\n${email.text}\n──── see it at ${this.base}/dev/emails/${kept.n}\n`);
  }
}

// The emails' own styles are inline, which the pages' usual policy forbids.
const CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; frame-ancestors 'none'";

function page(reply: FastifyReply, type: 'html' | 'text', body: string) {
  return reply
    .header('content-security-policy', CSP)
    .header('x-content-type-options', 'nosniff')
    .header('cache-control', 'no-store')
    .type(type === 'html' ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8')
    .send(body);
}

/** The welcome email for an address, as email/welcome.ts would send it. */
export type WelcomePreview = (to: string) => Email;

export function devEmailRoutes(app: FastifyInstance, mailbox: DevMailbox, welcome: WelcomePreview) {
  const format = (q: unknown) => ((q as { format?: string }).format === 'text' ? 'text' : 'html');

  app.get('/dev/emails', async (_req, reply) => {
    const rows = [...mailbox.kept]
      .reverse()
      .map(
        (e) =>
          `<tr><td>${e.n}</td><td>${esc(e.to)}</td><td><a href="/dev/emails/${e.n}">${esc(e.subject)}</a></td><td>${esc(e.kind)}</td>` +
          `<td><a href="/dev/emails/${e.n}?format=text">Plain text</a></td><td>${esc(new Date(e.sentAt).toLocaleTimeString('en-US'))}</td></tr>`,
      )
      .join('\n');
    return page(
      reply,
      'html',
      `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Emails sent locally</title><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;padding:32px 24px;font:15px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#2b2c30;background:#fbfbfa">
<div style="max-width:60rem;margin:0 auto">
<h1 style="font-size:22px;margin:0 0 6px">Emails sent locally</h1>
<p style="margin:0 0 24px;color:#62656d">This server sends no email: it keeps the last ${DEV_MAILBOX_SIZE} here, newest first, until it stops. Reload to see new ones.</p>
<form method="get" action="/dev/emails/welcome" style="margin:0 0 28px;padding:16px;border:1px solid #e3e3e0;border-radius:10px;background:#fff">
<label for="to" style="display:block;font-weight:600;margin:0 0 6px">Preview the welcome email</label>
<input id="to" name="to" type="email" value="you@example.com" style="font:inherit;padding:6px 8px;width:18rem;max-width:100%">
<button type="submit" style="font:inherit;padding:6px 14px">Preview</button>
<p style="margin:8px 0 0;color:#62656d;font-size:13px">Shows it for that address without sending it.</p>
</form>
${
  rows
    ? `<table style="width:100%;border-collapse:collapse;text-align:left">
<thead><tr><th>#</th><th>To</th><th>Subject</th><th>Kind</th><th></th><th>Sent</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>`
    : '<p>No email yet. Sign up, or send the welcome email from the Emails page, and it shows here.</p>'
}
</div>
</body>
</html>
`,
    );
  });

  app.get('/dev/emails/welcome', async (req, reply) => {
    const to = String((req.query as { to?: string }).to ?? '').trim().slice(0, 254) || 'you@example.com';
    const email = welcome(to);
    return page(reply, format(req.query), format(req.query) === 'text' ? email.text : email.html);
  });

  app.get('/dev/emails/:n', async (req, reply) => {
    const n = Number((req.params as { n: string }).n);
    const email = mailbox.kept.find((e) => e.n === n);
    if (!email) return page(reply.code(404), 'text', 'No such email: this server keeps only the ones sent since it started.');
    return page(reply, format(req.query), format(req.query) === 'text' ? email.text : email.html);
  });
}
