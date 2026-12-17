// Messages from the form on the page for companies (/private-ai). Each one is
// emailed to the sales address (config.salesEmailTo) with Reply-To set to the
// sender, so that answering the email answers them. Nothing is stored. The
// answer waits for the email: a message SES could not take gets a 503, and
// the form asks the sender to try again, rather than losing it. Like sign-up,
// it needs a form token (auth/forms.ts).

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { salesInquiryEmail } from '../email/messages.js';
import { parse } from '../errors.js';
import type { Services } from '../services.js';
import { EMAIL_MAX_LENGTH } from './account.js';

// Also used by the form (web/private-ai/), which checks them before sending.
export const CONTACT_NAME_MAX_LENGTH = 100;
export const CONTACT_COMPANY_MAX_LENGTH = 200;
export const CONTACT_MESSAGE_MAX_LENGTH = 5_000;
export const CONTACT_MAX_MACHINES = 1_000_000;
/** Messages one IP address can send in an hour. */
export const CONTACTS_PER_HOUR_PER_IP = 10;

/** One line of text, which goes into the email's subject. */
const Line = (max: number) =>
  z
    .string()
    .trim()
    .min(1, 'is required')
    .max(max)
    .regex(/^[^\p{Cc}]*$/u, 'must be one line of text');

// The request body. Exported for the API documentation (docs/openapi.ts).
export const ContactInput = z.object({
  name: Line(CONTACT_NAME_MAX_LENGTH).describe('Who is writing.'),
  email: z.email().max(EMAIL_MAX_LENGTH).describe('Where to reply: replies to the email go here.'),
  company: Line(CONTACT_COMPANY_MAX_LENGTH).describe('The company they write for.'),
  machines: z.int().min(1).max(CONTACT_MAX_MACHINES).optional().describe('How many computers they would enroll.'),
  message: z
    .string()
    .trim()
    .max(CONTACT_MESSAGE_MAX_LENGTH)
    .regex(/^[\t\n\r\P{Cc}]*$/u, 'must be text')
    .optional()
    .describe('What they would use it for, or anything else they want to say.'),
});

export function contactRoutes(app: FastifyInstance, s: Services) {
  const page = `${s.config.publicUrl ?? `http://localhost:${s.config.port}`}/private-ai`;

  app.post('/v1/contact', async (req) => {
    s.limits.contact.hit(req.ip);
    const { trapped } = s.forms.screen(req, 'contact');
    const input = parse(ContactInput, req.body);
    // A bot that filled in the trap is answered as if the message went.
    if (!trapped) await s.outbox.send(salesInquiryEmail({ to: s.config.salesEmailTo, ...input, page }));
    return { status: 'sent' as const };
  });
}
