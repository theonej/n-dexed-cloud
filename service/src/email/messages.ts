// The emails the service sends, each as plain text and as HTML styled like
// the website (web/site/style.ts): its mark and name, a white card on the
// warm grey of its sections, small capitals in its blue above a heavy title,
// and a dark button with an arrow. Mail programs ignore stylesheets and SVG,
// so every style is inline, the layout is tables, and the mark is drawn with
// a cell; its gradient appears as a bar across the top of the card, as text
// in a gradient would vanish in most of them. Links carry their token after
// "#", so it never reaches server or proxy logs: the page reads it and sends
// it in a request body. Emails an account can do without end with a link to
// unsubscribe (email/unsubscribe.ts).

import type { EmailKind } from '../db/emails.js';
import { esc } from '../web/shared.js';
import type { Email } from './mailer.js';

const PRODUCT = 'n-dexed cloud';
/** The website's line under its name. */
const TAGLINE = 'Your idle machine, paid by the token.';
/** Before the link that unsubscribes, at the foot of the emails that have one. */
const UNSUBSCRIBE_PROMPT = "Don't want emails like this one?";

/** The website's palette (web/shared.ts THEME_CSS and web/site/style.ts), in its light mode. */
const C = {
  page: '#f4f4f1',
  surface: '#ffffff',
  edge: '#e2e2de',
  line: '#e8e8e5',
  text: '#2b2c30',
  muted: '#62656d',
  faint: '#8e9198',
  accent: '#3a63c8',
  onDark: '#fbfbfa',
  gradient: 'linear-gradient(100deg,#3a63c8 0%,#6f55e8 52%,#0f9483 100%)',
};
const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Helvetica,Arial,sans-serif";
const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';

/** A paragraph, or one followed by a link of its own (the main link is the action). */
type Paragraph = string | { text: string; link: { label: string; url: string } };

interface Parts {
  kind: EmailKind;
  /** The account it is about, for the record of emails sent. */
  accountId?: string;
  to: string;
  subject: string;
  /** Small capitals above the title, as the website's sections have. */
  kicker?: string;
  title: string;
  paragraphs: Paragraph[];
  action?: { label: string; url: string };
  notes: string[];
  /** For an email the account can do without: the page that unsubscribes it. */
  unsubscribe?: string;
}

const paragraphText = (s: Paragraph) => (typeof s === 'string' ? s : s.text);
/** Escapes text, keeping the name "n-dexed" on one line, as the website does (web/shared.ts keepName). */
const named = (s: string) => esc(s).replaceAll('n-dexed', '<span style="white-space:nowrap">n-dexed</span>');

function compose(p: Parts): Email {
  const text = [
    p.title,
    '',
    ...p.paragraphs.flatMap((s) => (typeof s === 'string' ? [s, ''] : [s.text, `${s.link.label}: ${s.link.url}`, ''])),
    ...(p.action ? [p.action.url, ''] : []),
    ...p.notes.flatMap((s) => [s, '']),
    `— ${PRODUCT}`,
    ...(p.unsubscribe ? ['', `${UNSUBSCRIBE_PROMPT} Unsubscribe: ${p.unsubscribe}`] : []),
  ].join('\n');

  const para = (s: string, style: string) => `<p style="${style}">${named(s)}</p>`;
  const paragraph = (s: Paragraph) =>
    typeof s === 'string'
      ? para(s, 'margin:0 0 16px')
      : `${para(s.text, 'margin:0 0 8px')}
<p style="margin:0 0 18px"><a href="${esc(s.link.url)}" style="color:${C.accent};font-weight:600;text-decoration:none">${esc(s.link.label)}&nbsp;&rarr;</a></p>`;
  // A table cell carries the button's colour where a link's padding is ignored (Outlook).
  const action = p.action
    ? `<table ${TABLE} style="margin:26px 0 18px"><tr><td bgcolor="${C.text}" style="background:${C.text};border-radius:11px">` +
      `<a href="${esc(p.action.url)}" style="display:inline-block;padding:13px 22px;color:${C.onDark};font-size:15px;font-weight:600;line-height:20px;text-decoration:none;border-radius:11px">${esc(p.action.label)}&nbsp;&rarr;</a>` +
      `</td></tr></table>
<p style="margin:0 0 8px;color:${C.muted};font-size:13px;line-height:1.5">Or open this link: <a href="${esc(p.action.url)}" style="color:${C.accent};overflow-wrap:anywhere;word-break:break-word">${esc(p.action.url)}</a></p>`
    : '';
  const notes = p.notes.length
    ? `<div style="margin-top:28px;padding-top:20px;border-top:1px solid ${C.line}">
${p.notes.map((s) => para(s, `margin:0 0 8px;color:${C.faint};font-size:13px;line-height:1.55`)).join('\n')}
</div>`
    : '';
  const mark = (size: number, radius: number, font: number) =>
    `<td width="${size}" height="${size}" align="center" valign="middle" bgcolor="${C.accent}" style="width:${size}px;height:${size}px;background:${C.accent};border-radius:${radius}px;color:#ffffff;font-size:${font}px;font-weight:700;line-height:${size}px;text-align:center">n</td>`;
  const preview = p.paragraphs[0] ? paragraphText(p.paragraphs[0]) : p.title;
  const unsubscribe = p.unsubscribe
    ? `<p style="margin:14px 0 0;color:${C.faint};font-family:${FONT};font-size:13px;line-height:1.5">${esc(UNSUBSCRIBE_PROMPT)} <a href="${esc(p.unsubscribe)}" style="color:${C.muted};text-decoration:underline">Unsubscribe</a></p>\n`
    : '';

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${esc(p.subject)}</title>
</head>
<body style="margin:0;padding:0;background:${C.page};color:${C.text};font-family:${FONT};font-size:16px;line-height:1.65;-webkit-font-smoothing:antialiased">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${esc(preview)}</div>
<table ${TABLE} width="100%" bgcolor="${C.page}" style="background:${C.page}">
<tr><td align="center" style="padding:36px 16px 40px">
<table ${TABLE} width="100%" style="max-width:560px">
<tr><td style="padding:0 4px 22px">
<table ${TABLE}><tr>${mark(26, 8, 17)}<td style="padding-left:10px;color:${C.text};font-family:${FONT};font-size:17px;font-weight:700;letter-spacing:-0.02em;white-space:nowrap">${PRODUCT}</td></tr></table>
</td></tr>
<tr><td bgcolor="${C.surface}" style="background:${C.surface};border:1px solid ${C.edge};border-radius:22px;overflow:hidden;box-shadow:0 1px 2px rgba(20,24,40,0.05),0 18px 48px -18px rgba(30,40,90,0.22)">
<div style="height:4px;line-height:4px;font-size:0;background-color:${C.accent};background-image:${C.gradient}">&nbsp;</div>
<div style="padding:34px 32px 30px;font-family:${FONT};font-size:16px;line-height:1.65;color:${C.text}">
${p.kicker ? para(p.kicker, `margin:0 0 10px;color:${C.accent};font-size:13px;font-weight:650;letter-spacing:0.08em;text-transform:uppercase;line-height:1.4`) : ''}
<h1 style="margin:0 0 18px;color:${C.text};font-size:28px;font-weight:750;letter-spacing:-0.03em;line-height:1.15">${named(p.title)}</h1>
${p.paragraphs.map(paragraph).join('\n')}
${action}
${notes}
</div>
</td></tr>
<tr><td style="padding:24px 6px 0">
<table ${TABLE}><tr>${mark(18, 6, 12)}<td style="padding-left:8px;color:${C.muted};font-family:${FONT};font-size:13px;font-weight:700;letter-spacing:-0.01em;white-space:nowrap">${PRODUCT}</td></tr></table>
<p style="margin:8px 0 0;color:${C.faint};font-family:${FONT};font-size:13px;line-height:1.5">${esc(TAGLINE)}</p>
${unsubscribe}</td></tr>
</table>
</td></tr>
</table>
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

export const WELCOME_SUBJECT = `Welcome to ${PRODUCT}`;

/**
 * Welcomes an account with a confirmed address. Each account gets it once,
 * when the administrators send it from the Emails page (email/welcome.ts).
 * It can do without it, so it can unsubscribe: from the page, or with the
 * mail program's button (oneClick).
 */
export function welcomeEmail(o: {
  to: string;
  accountId: string;
  faqUrl: string;
  messagesUrl: string;
  unsubscribe: { page: string; oneClick: string };
}): Email {
  const email = compose({
    kind: 'welcome',
    accountId: o.accountId,
    to: o.to,
    subject: WELCOME_SUBJECT,
    kicker: 'Getting started',
    title: WELCOME_SUBJECT,
    paragraphs: [
      `Thanks for joining ${PRODUCT}. Your account is set up, and you sign in with ${o.to}.`,
      {
        text:
          'Our FAQ answers the questions people ask most: whether you can still use your computer while it serves, ' +
          'how tokens are counted, how and when you get paid, and what n-dexed can see on your machine.',
        link: { label: 'Read the FAQ', url: o.faqUrl },
      },
      "If you have a question it doesn't answer, or anything else to tell us, write to us from the Messages page in your account. " +
        'We read every message, and we email you when we answer.',
    ],
    action: { label: 'Write to us', url: o.messagesUrl },
    notes: [`You're getting this one-time email because ${o.to} has a confirmed ${PRODUCT} account.`],
    unsubscribe: o.unsubscribe.page,
  });
  return { ...email, unsubscribeUrl: o.unsubscribe.oneClick };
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
