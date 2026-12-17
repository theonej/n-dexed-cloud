// The emails the service sends, each as plain text and as simple HTML. Links
// carry their token after "#", so it never reaches server or proxy logs: the
// page reads it and sends it in a request body.

import type { EmailKind } from '../db/emails.js';
import { esc } from '../web/shared.js';
import type { Email } from './mailer.js';

const PRODUCT = 'n-dexed cloud';

interface Parts {
  kind: EmailKind;
  /** The account it is about, for the record of emails sent. */
  accountId?: string;
  to: string;
  subject: string;
  title: string;
  paragraphs: string[];
  action?: { label: string; url: string };
  notes: string[];
}

function compose(p: Parts): Email {
  const text = [
    p.title,
    '',
    ...p.paragraphs.flatMap((s) => [s, '']),
    ...(p.action ? [p.action.url, ''] : []),
    ...p.notes.flatMap((s) => [s, '']),
    `— ${PRODUCT}`,
  ].join('\n');

  const para = (s: string, style: string) => `<p style="${style}">${esc(s)}</p>`;
  const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:32px 16px;background:#fbfbfa;color:#2b2c30;font:15px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<div style="max-width:480px;margin:0 auto">
<p style="margin:0 0 28px;font-weight:600">${PRODUCT}</p>
<h1 style="margin:0 0 14px;font-size:20px;font-weight:600;line-height:1.3">${esc(p.title)}</h1>
${p.paragraphs.map((s) => para(s, 'margin:0 0 16px')).join('\n')}
${
  p.action
    ? `<p style="margin:24px 0"><a href="${esc(p.action.url)}" style="display:inline-block;padding:10px 18px;background:#2b2c30;color:#ffffff;border-radius:8px;font-weight:500;text-decoration:none">${esc(p.action.label)}</a></p>
<p style="margin:0 0 20px;color:#62656d;font-size:13px">Or open this link: <a href="${esc(p.action.url)}" style="color:#3a63c8;word-break:break-all">${esc(p.action.url)}</a></p>`
    : ''
}
${p.notes.map((s) => para(s, 'margin:0 0 12px;color:#8e9198;font-size:13px')).join('\n')}
</div>
</body>
</html>
`;
  return { kind: p.kind, to: p.to, subject: p.subject, text, html, ...(p.accountId ? { accountId: p.accountId } : {}) };
}

function duration(minutes: number): string {
  if (minutes % 60 === 0) return minutes === 60 ? '1 hour' : `${minutes / 60} hours`;
  return `${minutes} minutes`;
}

/** Confirms the address of a new account, or the new address of an existing one. */
export function verificationEmail(o: { to: string; url: string; ttlMinutes: number; change: boolean }): Email {
  return compose({
    kind: o.change ? 'confirm_new_email' : 'verify_email',
    to: o.to,
    subject: o.change ? `Confirm your new email address for ${PRODUCT}` : `Verify your email address for ${PRODUCT}`,
    title: o.change ? 'Confirm your new email address' : 'Verify your email address',
    paragraphs: [
      o.change
        ? `Your ${PRODUCT} account will use ${o.to} once you confirm it.`
        : `Confirm that ${o.to} is your address to finish setting up your ${PRODUCT} account.`,
    ],
    action: { label: o.change ? 'Confirm address' : 'Verify email', url: o.url },
    notes: [
      `The link works for ${duration(o.ttlMinutes)}.`,
      o.change
        ? 'If you did not ask for this change, ignore this email: your account keeps its current address.'
        : `If you did not sign up for ${PRODUCT}, ignore this email.`,
    ],
  });
}

export function passwordResetEmail(o: { to: string; url: string; ttlMinutes: number }): Email {
  return compose({
    kind: 'password_reset',
    to: o.to,
    subject: `Reset your ${PRODUCT} password`,
    title: 'Reset your password',
    paragraphs: [`Someone asked to reset the password of the ${PRODUCT} account for ${o.to}. Choose a new password with this link.`],
    action: { label: 'Choose a new password', url: o.url },
    notes: [
      `The link works for ${duration(o.ttlMinutes)}, once.`,
      'If you did not ask for this, ignore this email: your password stays the same.',
    ],
  });
}

export function passwordChangedEmail(o: { to: string; resetUrl: string }): Email {
  return compose({
    kind: 'password_changed',
    to: o.to,
    subject: `Your ${PRODUCT} password was changed`,
    title: 'Your password was changed',
    paragraphs: [
      `The password of the ${PRODUCT} account for ${o.to} was just changed, and other sessions were signed out.`,
      `If this was not you, reset your password now: ${o.resetUrl}`,
    ],
    notes: ['API keys are not affected by a password change. Delete any you no longer trust.'],
  });
}

/** Sent to the old address once a change of address is confirmed. */
export function emailChangedEmail(o: { to: string; newEmail: string }): Email {
  return compose({
    kind: 'email_changed',
    to: o.to,
    subject: `Your ${PRODUCT} email address was changed`,
    title: 'Your email address was changed',
    paragraphs: [`Your ${PRODUCT} account now uses ${o.newEmail} instead of ${o.to}. Sign-in and password resets use the new address.`],
    notes: ['If you did not make this change, someone else may know your password.'],
  });
}

/**
 * A message an account sent the administrators from its Messages page, for
 * the address that gets them. The answer is written on the page (url), which
 * keeps it with the conversation and emails the account a link: replying to
 * this email would reach the sender address, not them.
 */
export function userMessageEmail(o: {
  to: string;
  accountId: string;
  from: { name: string; email: string };
  subject: string;
  body: string;
  /** Whether it starts the conversation, or follows earlier messages. */
  first: boolean;
  /** The conversation on the administrators' page. */
  url: string;
}): Email {
  return compose({
    kind: 'user_message',
    accountId: o.accountId,
    to: o.to,
    subject: `${o.first ? 'Message' : 'Reply'} from ${o.from.email}: ${o.subject}`,
    title: `${o.from.name} ${o.first ? 'sent you a message' : 'wrote back'}`,
    paragraphs: [
      `From: ${o.from.name} <${o.from.email}>`,
      `Subject: ${o.subject}`,
      ...o.body.split(/\n+/).map((s) => s.trim()).filter(Boolean),
    ],
    action: { label: 'Answer', url: o.url },
    notes: ["Answer on the page: replying to this email doesn't reach them. They get an email with a link to your answer."],
  });
}

/**
 * Tells an account the administrators answered it. The answer is not in the
 * email: the link opens it on the Messages page, which needs the account to
 * be signed in.
 */
export function messageReplyEmail(o: { to: string; accountId: string; subject: string; url: string }): Email {
  return compose({
    kind: 'message_reply',
    accountId: o.accountId,
    to: o.to,
    subject: `New reply: ${o.subject}`,
    title: 'You have a reply',
    paragraphs: [`The ${PRODUCT} team answered your message “${o.subject}”.`],
    action: { label: 'Read the reply', url: o.url },
    notes: ['Log in to your account to read it: the reply is not in this email.'],
  });
}

/**
 * A message from the form on the page for companies, for the sales address.
 * Replies go to the sender.
 */
export function salesInquiryEmail(o: {
  to: string;
  name: string;
  email: string;
  company: string;
  machines?: number | undefined;
  message?: string | undefined;
  /** The page the form is on. */
  page: string;
}): Email {
  const computers = o.machines === undefined ? undefined : `${o.machines.toLocaleString('en-US')} ${o.machines === 1 ? 'computer' : 'computers'}`;
  const message = (o.message ?? '').split(/\n+/).map((s) => s.trim()).filter(Boolean);
  return {
    ...compose({
      kind: 'sales_inquiry',
      to: o.to,
      subject: `Private AI: ${o.company}${computers ? `, ${computers}` : ''}`,
      title: `${o.name} at ${o.company} wants to talk about Private AI`,
      paragraphs: [
        `Name: ${o.name}`,
        `Email: ${o.email}`,
        `Company: ${o.company}`,
        `Computers: ${computers ?? 'not given'}`,
        ...(message.length ? ['Message:', ...message] : ['No message.']),
      ],
      notes: [`Reply to this email to answer ${o.name} at ${o.email}.`, `Sent from the form on ${o.page}.`],
    }),
    replyTo: o.email,
  };
}
