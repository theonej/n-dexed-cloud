// The account pages, for people rather than programs:
//
//   /signup          create an account, then go to /account
//   /login           log in (with a link to reset the password), then go to /account
//   /account         verify the address, download n-dexed, create an API key, next steps
//   /chat            ask the models on the network, paid from credit
//   /machines        the machines registered to the account: rename, pause, check, remove
//   /playground      send a machine messages and watch it answer; none of it counts as usage
//   /api-keys        the account's API keys: create one, revoke one; and memory: turn it off, forget facts
//   /earnings        what each machine earned, month by month, and payouts: set them up, see them
//   /billing         prepaid credit for requests to the network: add some, see payments and spending
//   /messages        write to the people who run the service, and read their answers
//   /admin           for the administrators: every machine enrolled in the network, whoever owns it
//   /users           for the administrators: every account that has signed up
//   /emails          for the administrators: the emails sent, and whether new accounts confirmed their address
//   /customers       for the administrators: private AI customers, their license keys and machines
//   /inbox           for the administrators: the messages accounts send them, and their answers
//   /verify-email    opened from the emailed link: confirms the address
//   /reset-password  ask for a reset link; opened from that link: choose a new password
//   /unsubscribe     opened from the link at the foot of an email: stops the emails the account can do without
//
// They call the JSON API from their scripts (scripts.ts) and keep the session
// token for the browser tab, where the docs page's Try it uses it too. Links
// in emails carry their token after "#", which the page reads and then removes
// from the address bar.

import { EMAIL_MAX_LENGTH, NAME_MAX_LENGTH, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../../routes/account.js';
import {
  PLAYGROUND_DEFAULT_MAX_TOKENS,
  PLAYGROUND_MAX_DOCUMENT_BYTES,
  PLAYGROUND_MAX_FILE_BYTES,
  PLAYGROUND_MAX_MESSAGE_LENGTH,
  PLAYGROUND_MAX_TOKENS,
  PLAYGROUND_REQUESTS_PER_MINUTE,
} from '../../playground/playground.js';
import { CREDIT_MAX_USD, CREDIT_MIN_USD, CREDIT_SUGGESTED_USD } from '../../billing/service.js';
import { NETWORK_FEE_PERCENT, OWNER_SHARE_PERCENT, TIERS, dollars } from '../../pricing/rates.js';
import { EMAIL_LIST_MAX, EMAIL_LOG_DAYS, type EmailKind } from '../../db/emails.js';
import { CONTACT_EMAIL_MAX_LENGTH, CUSTOMER_DAYS, CUSTOMER_NAME_MAX_LENGTH, NOTES_MAX_LENGTH } from '../../routes/admin.js';
import { CONVERSATION_LIST_MAX, CONVERSATION_MAX_MESSAGES, CONVERSATION_MESSAGE_MAX_LENGTH, CONVERSATION_SUBJECT_MAX_LENGTH } from '../../db/conversations.js';
import { WELCOME_SUBJECT } from '../../email/messages.js';
import { FAVICON, MARK, TRAP_FIELD, esc } from '../shared.js';
import { ICONS, icon } from '../site/page.js';

export const PAGES = [
  'signup', 'login', 'account', 'chat', 'machines', 'playground', 'api-keys', 'earnings', 'billing', 'messages', 'admin', 'users', 'inbox', 'emails', 'customers', 'verify-email', 'reset-password', 'unsubscribe',
] as const;
export type PageName = (typeof PAGES)[number];

/** The pages for a signed-in account, in the order of the links between them. */
const SIGNED_IN: Partial<Record<PageName, string>> = {
  account: 'Account',
  chat: 'Chat',
  machines: 'Machines',
  playground: 'Playground',
  'api-keys': 'API keys',
  earnings: 'Earnings',
  billing: 'Billing',
  messages: 'Messages',
  admin: 'Admin',
};
/** Pages with no tab of their own: their bar marks the tab they belong under. */
const TAB_OF: Partial<Record<PageName, PageName>> = { users: 'admin', inbox: 'admin', emails: 'admin', customers: 'admin' };
/**
 * The administrators' pages, in the Admin tab's menu. The tab shows only for
 * the administrators, whom the scripts recognize; the server refuses everyone
 * else whatever the page shows.
 */
const ADMIN_MENU: Partial<Record<PageName, string>> = { admin: 'All machines', users: 'Users', inbox: 'Inbox', emails: 'Emails', customers: 'Customers' };
/** The pages that need more than one narrow column, for their tables and lists. */
const WIDE: readonly PageName[] = ['machines', 'playground', 'api-keys', 'earnings', 'billing', 'admin', 'users', 'inbox', 'emails', 'customers'];
/** The kinds of email, as the emails page names them. */
const EMAIL_KIND_LABELS: Record<EmailKind, string> = {
  verify_email: 'Verify address',
  confirm_new_email: 'Confirm new address',
  password_reset: 'Password reset',
  password_changed: 'Password changed',
  email_changed: 'Address changed',
  sales_inquiry: 'Sales inquiry',
  daily_report: 'Daily report',
  user_message: 'Message from an account',
  message_reply: 'Answer to an account',
  welcome: 'Welcome',
};
/** The periods the emails page offers, in days: up to all the record keeps. */
const EMAIL_PERIODS = [7, 30, EMAIL_LOG_DAYS];
/** Pages of one column of reading, wider than a form and narrower than a table. */
const MEDIUM: readonly PageName[] = ['chat', 'messages'];

export interface PageOptions {
  /** URLs of the stylesheet and of this page's script. */
  css: string;
  js: string;
  verifyHours: number;
  resetMinutes: number;
  /** Most API keys an account can have. */
  maxApiKeys: number;
}

const TITLES: Record<PageName, string> = {
  signup: 'Create your account',
  login: 'Log in',
  account: 'Your account',
  chat: 'Chat',
  machines: 'Machines',
  playground: 'Playground',
  'api-keys': 'API keys',
  earnings: 'Earnings',
  billing: 'Billing',
  messages: 'Messages',
  admin: 'Admin',
  users: 'Users',
  inbox: 'Inbox',
  emails: 'Emails',
  customers: 'Private AI customers',
  'verify-email': 'Verify your email',
  'reset-password': 'Reset your password',
  unsubscribe: 'Unsubscribe',
};

export function renderPage(name: PageName, o: PageOptions): string {
  // Signed in, the header is a bar across the top, the same on each page: the
  // mark leads back to the website, tabs lead between the pages, and Log out
  // sits at the end. Otherwise the header heads the page's column.
  const tab = TAB_OF[name] ?? name;
  const links = Object.entries(SIGNED_IN).map(([page, label]) =>
    page === 'admin' ? adminMenu(name, tab === page) : navLink(`/${page}`, label, page === tab),
  );
  const bar =
    tab in SIGNED_IN
      ? `<header class="top signed"><div class="masthead">${BRAND}<nav class="nav" aria-label="Your account">${links.join('')}</nav><button type="button" id="logout" class="logout">Log out</button></div></header>\n`
      : '';
  const header = bar ? '' : `<header class="top">${BRAND}</header>\n`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${TITLES[name]} · n-dexed cloud</title>
<link rel="icon" href="${esc(FAVICON)}">
<link rel="stylesheet" href="${esc(o.css)}">
<script src="${esc(o.js)}" defer></script>
</head>
<body>
${bar}<main${WIDE.includes(name) ? ' class="wide"' : MEDIUM.includes(name) ? ' class="medium"' : ''}>
${header}${BODIES[name](o)}
<noscript><p class="alert">This page needs JavaScript.</p></noscript>
</main>
</body>
</html>
`;
}

/** The mark and name, as on the website, leading back to it. */
const BRAND = `<a class="brand" href="/">${MARK}<span>n-dexed cloud</span></a>`;

const navLink = (href: string, label: string, current: boolean) => `<a href="${href}"${current ? ' aria-current="page"' : ''}>${label}</a>`;

const CHEVRON = icon('<path d="M6 9.5l6 6 6-6"/>');

/**
 * The Admin tab: a button that opens a menu of the administrators' pages, so
 * that more of them never widen the bar. It is hidden until the script knows
 * an administrator is signed in, except on those pages; the script opens and
 * places the menu (scripts.ts).
 */
function adminMenu(page: PageName, current: boolean): string {
  const items = Object.entries(ADMIN_MENU).map(([p, label]) => navLink(`/${p}`, label, p === page));
  return (
    `<div class="drop"${current ? '' : ' hidden'}>` +
    `<button type="button" class="drop-button${current ? ' current' : ''}" aria-expanded="false" aria-controls="admin-menu">Admin${CHEVRON}</button>` +
    `<div class="drop-menu" id="admin-menu" hidden>${items.join('')}</div></div>`
  );
}

/** The chat page's icons, drawn like the website's. */
const CHAT_ICONS = {
  send: icon('<path d="M12 19V5M6 11l6-6 6 6"/>'),
  stop: icon('<rect x="7" y="7" width="10" height="10" rx="1.6"/>'),
  add: icon('<path d="M12 5v14M5 12h14"/>'),
  attach: icon('<path d="M19.5 11.5l-7.8 7.8a4.8 4.8 0 0 1-6.8-6.8l8.2-8.2a3.2 3.2 0 0 1 4.5 4.5l-8.1 8.1a1.6 1.6 0 0 1-2.3-2.3l7.4-7.4"/>'),
};

function duration(minutes: number): string {
  if (minutes % 60) return `${minutes} minutes`;
  return minutes === 60 ? '1 hour' : `${minutes / 60} hours`;
}

const emailField = (autocomplete: 'email' | 'username') => `<div class="field">
<label for="email">Email</label>
<input id="email" name="email" type="email" autocomplete="${autocomplete}" spellcheck="false" maxlength="${EMAIL_MAX_LENGTH}" required autofocus aria-describedby="email-error">
<p class="error" id="email-error"></p>
</div>`;

const newPasswordFields = (label: string) => `<div class="field">
<label for="password">${label}</label>
<div class="secret">
<input id="password" name="password" type="password" autocomplete="new-password" minlength="${PASSWORD_MIN_LENGTH}" maxlength="${PASSWORD_MAX_LENGTH}" required aria-describedby="password-hint password-error">
<button type="button" id="show" class="show" aria-label="Show password" aria-pressed="false" aria-controls="password confirm">Show</button>
</div>
<p class="hint" id="password-hint">At least ${PASSWORD_MIN_LENGTH} characters.</p>
<p class="error" id="password-error"></p>
</div>
<div class="field">
<label for="confirm">Confirm password</label>
<input id="confirm" name="confirm" type="password" autocomplete="new-password" maxlength="${PASSWORD_MAX_LENGTH}" required aria-describedby="confirm-error">
<p class="error" id="confirm-error"></p>
</div>`;

/** The form's general error and its submit button; prefix tells apart two forms on one page. */
const formEnd = (label: string, prefix = '') => `<p class="alert" id="${prefix}form-error" role="alert"></p>
<button type="submit" id="${prefix}submit" class="primary">${label}</button>`;

const BODIES: Record<PageName, (o: PageOptions) => string> = {
  signup: () => `<h1>Create your account</h1>
<p class="lead">Run language models on your own machines and use them through one OpenAI-compatible API.</p>
<form id="signup" method="post" novalidate>
${emailField('email')}
${newPasswordFields('Password')}
${TRAP_FIELD}
<p class="agree">By creating an account, you agree to the <a href="/terms">Terms of Service</a>.</p>
${formEnd('Create account')}
</form>
<p class="foot">Already have an account? <a href="/login">Log in</a></p>`,

  login: () => `<h1>Log in</h1>
<p class="lead">Welcome back.</p>
<form id="login" method="post" novalidate>
${emailField('username')}
<div class="field">
<div class="label-row"><label for="password">Password</label><a class="aside" href="/reset-password">Forgot password?</a></div>
<div class="secret">
<input id="password" name="password" type="password" autocomplete="current-password" maxlength="${PASSWORD_MAX_LENGTH}" required aria-describedby="password-error">
<button type="button" id="show" class="show" aria-label="Show password" aria-pressed="false" aria-controls="password">Show</button>
</div>
<p class="error" id="password-error"></p>
</div>
${formEnd('Log in')}
</form>
<p class="foot">New here? <a href="/signup">Create an account</a></p>`,

  account: (o) => `<p class="lead" id="loading">Loading your account…</p>
<p class="alert" id="load-error" role="alert"></p>
<section id="main" hidden>
<h1 id="title" tabindex="-1">Your account</h1>
<p class="lead">Signed in as <strong class="address" id="who"></strong>.</p>
<div class="notice" id="pending" hidden>
<p><strong>Confirm your new address.</strong> We sent a link to <strong class="address" id="pending-to"></strong>. Until it is opened, your account keeps its current address.</p>
<div class="actions"><button type="button" id="pending-resend" class="secondary">Send the link again</button><span class="status" id="pending-status" role="status"></span></div>
</div>
<ol class="steps">
<li id="step-verify">
<h2>Verify your email</h2>
<div id="verify-todo">
<p>We sent a link to <strong class="address" id="verify-to"></strong>. Open it to finish setting up your account. It works for ${duration(o.verifyHours * 60)}.</p>
<div class="actions"><button type="button" id="resend" class="secondary">Send it again</button><span class="status" id="resend-status" role="status"></span></div>
</div>
<p id="verify-done" hidden>Your address is verified.</p>
</li>
<li id="step-download">
<h2>Get n-dexed</h2>
<p>The program that runs models on your machine and enrolls it in the network.</p>
<p class="hint" id="download-loading">Looking for the latest version…</p>
<div class="download" id="download" hidden>
<label for="platform">Platform</label>
<div class="pick"><select id="platform"></select><button type="button" id="download-button" class="primary">Download</button></div>
<div class="command" id="command-box" hidden>
<p class="hint">Paste this in a terminal on the machine:</p>
<div class="copy"><code id="command">Getting the command…</code><button type="button" id="copy-command" class="secondary">Copy</button></div>
<p class="hint">It puts n-dexed on the machine's <code>PATH</code>. The code at its end works for an hour. <a href="/install.sh">Read the script</a></p>
</div>
<p class="hint" id="download-meta"></p>
</div>
<p class="error" id="download-error" role="alert"></p>
<span class="sr" id="command-status" role="status"></span>
<p class="hint"><a href="/downloads">Other versions, and how to install</a></p>
</li>
<li id="step-key">
<h2>Create an API key</h2>
<p>Programs and SDKs use it in place of your password, and the installer asks for it.</p>
<div class="actions"><button type="button" id="create-key" class="secondary">Create API key</button><a href="/api-keys">Manage API keys</a></div>
<p class="hint" id="key-locked">Available once your email is verified.</p>
<div class="key" id="key" hidden>
<div class="copy"><code id="key-value"></code><button type="button" id="copy-key" class="secondary">Copy</button></div>
<p class="hint">Copy it now: it is not shown again.</p>
</div>
<p class="error" id="key-error" role="alert"></p>
<span class="sr" id="copy-status" role="status"></span>
</li>
<li>
<h2>Connect a machine</h2>
<p>On the machine, run <code>n-dexed install</code> in a new terminal, or on Windows the file you downloaded, with <code>install</code>. It sets up the server and registers the machine with your API key. <a href="/downloads#install">Install steps</a></p>
<p>Or run <code>n-dexed serve</code> on a machine that can be reached over HTTPS, then <a href="/docs#registerMachine">register it</a> yourself.</p>
<p>Your machines, and whether each is online, are on the <a href="/machines">Machines</a> page.</p>
<p>No machine of your own? Your requests can go to machines other members open to the network, paid from credit you add on the <a href="/billing">Billing</a> page.</p>
</li>
<li>
<h2>Send a request</h2>
<p>Point any OpenAI SDK at <code id="base-url">/v1</code> and use your API key. <a href="/docs#quick-start">Example</a></p>
</li>
</ol>
<p class="foot">The <a href="/docs">API reference</a> is signed in for this tab, so its Try it forms work as you.</p>
</section>`,

  chat: () => `<p class="lead" id="loading">Loading the network…</p>
<p class="alert" id="load-error" role="alert"></p>
<section id="main" hidden>
<div class="page-head"><h1 id="title" tabindex="-1">Chat</h1><a class="credit" id="credit" href="/billing" title="Your credit: add more on the Billing page"></a></div>
<p class="lead">Ask the models that members' machines run on the n-dexed network. Each answer from another member's machine is paid from your credit, at the <a href="/pricing">price for its model's size</a>. Your own machines answer at no charge.</p>
<div class="notice" id="no-credit" hidden>
<p><strong>Add credit to ask the network.</strong> Answers are paid from it, so you need some before you send a message.</p>
<p><a class="primary" href="/billing">Add credit</a></p>
</div>
<p class="empty" id="no-models" hidden>No machine on the network is taking requests right now. This page looks again every half minute.</p>
<section class="card chat" id="chat" aria-labelledby="chat-title">
<h2 class="sr" id="chat-title">Conversation</h2>
<div class="chat-bar">
<label class="sr" for="model">Model</label>
<select id="model" aria-describedby="model-hint"></select>
<button type="button" id="clear" class="link" disabled>${CHAT_ICONS.add}New chat</button>
</div>
<p class="hint model-hint">${ICONS.globe}<span id="model-hint"></span></p>
<p class="empty" id="empty-chat">Answers appear here, each with what it cost.</p>
<div class="transcript" id="transcript"></div>
<form id="ask" method="post" novalidate>
<ul class="files" id="attached" aria-label="Files to send" hidden></ul>
<div class="field">
<label for="message" class="sr">Message</label>
<div class="compose">
<button type="button" id="attach" class="secondary send" aria-label="Attach files" title="Attach files" aria-describedby="message-hint">${CHAT_ICONS.attach}</button>
<textarea id="message" rows="2" maxlength="${PLAYGROUND_MAX_MESSAGE_LENGTH}" placeholder="Ask the network" aria-describedby="message-hint message-error"></textarea>
<button type="submit" id="send" class="primary send" aria-label="Send" title="Send">${CHAT_ICONS.send}</button>
<button type="button" id="stop" class="secondary send" aria-label="Stop" title="Stop" hidden>${CHAT_ICONS.stop}</button>
</div>
<p class="error" id="message-error"></p>
<p class="hint" id="message-hint">Enter sends. Shift+Enter starts a new line. Attach, drop or paste text files, PDFs and spreadsheets, and ask for a Word document, PDF or spreadsheet, as in “make it a PDF”, to get one to download.</p>
</div>
<div class="error" id="files-error" role="alert"></div>
<p class="alert" id="ask-error" role="alert"></p>
<input type="file" id="files" multiple hidden>
</form>
</section>
<span class="sr" id="chat-status" role="status"></span>
<p class="foot">Programs ask the network the same way, with an API key and the <a href="/docs#createChatCompletion">chat completions endpoint</a>.</p>
</section>`,

  machines: () => `<p class="lead" id="loading">Loading your machines…</p>
<p class="alert" id="load-error" role="alert"></p>
<section id="main" hidden>
<div class="page-head"><h1 id="title" tabindex="-1">Machines</h1><a class="secondary" href="/downloads#install">Add a machine</a></div>
<p class="lead">The machines registered to your account. Each one is checked regularly, and gets requests only while it is online and not paused. With Serve the network on, other members' requests can use it too.</p>
<div class="machines" id="machines"></div>
<p class="empty" id="no-machines" hidden>No machines yet. Run the n-dexed installer on a machine to register it: <a href="/downloads#install">install steps</a>.</p>
<span class="sr" id="list-status" role="status"></span>
<p class="foot">To change a machine's address or credentials, use the API: <a href="/docs#updateMachine">update a machine</a>. Usage and earnings stay in your history after a machine is removed.</p>
</section>

<dialog id="remove-dialog" aria-labelledby="remove-title" aria-describedby="remove-text">
<h2 id="remove-title">Remove this machine?</h2>
<p id="remove-text"></p>
<p class="alert" id="remove-error" role="alert"></p>
<div class="actions end"><button type="button" id="remove-cancel" class="secondary">Cancel</button><button type="button" id="remove-confirm" class="danger">Remove machine</button></div>
</dialog>`,

  playground: () => `<p class="lead" id="loading">Loading your machines…</p>
<p class="alert" id="load-error" role="alert"></p>
<section id="main" hidden>
<h1 id="title" tabindex="-1">Playground</h1>
<p class="lead">Send one of your machines a message and watch it answer. <strong>It's your own machine, so these requests aren't billable:</strong> they show in its usage, marked as such, and earn nothing.</p>
<p class="empty" id="no-machines" hidden>No machines yet. Run the n-dexed installer on a machine to register it, then try it here: <a href="/downloads#install">install steps</a>.</p>
<div class="playground" id="playground">
<section class="card setup" aria-labelledby="setup-title">
<h2 id="setup-title">Settings</h2>
<div class="field">
<label for="machine">Machine</label>
<select id="machine" aria-describedby="machine-hint"></select>
<p class="hint" id="machine-hint"></p>
</div>
<details class="more" id="more" open>
<summary>System prompt and limits</summary>
<div class="more-fields">
<div class="field">
<label for="system">System prompt</label>
<textarea id="system" rows="4" maxlength="${PLAYGROUND_MAX_MESSAGE_LENGTH}" placeholder="Optional" aria-describedby="system-hint"></textarea>
<p class="hint" id="system-hint">How the model should behave. Sent ahead of the conversation with every message.</p>
</div>
<div class="field">
<label for="max-tokens">Max tokens</label>
<input id="max-tokens" type="number" inputmode="numeric" min="1" max="${PLAYGROUND_MAX_TOKENS}" step="1" value="${PLAYGROUND_DEFAULT_MAX_TOKENS}" aria-describedby="max-tokens-hint max-tokens-error">
<p class="hint" id="max-tokens-hint">The longest answer, up to ${PLAYGROUND_MAX_TOKENS.toLocaleString('en-US')} tokens.</p>
<p class="error" id="max-tokens-error"></p>
</div>
<div class="field">
<label for="temperature">Temperature</label>
<input id="temperature" type="number" inputmode="decimal" min="0" max="2" step="0.1" placeholder="Machine's default" aria-describedby="temperature-hint temperature-error">
<p class="hint" id="temperature-hint">From 0, focused, to 2, varied.</p>
<p class="error" id="temperature-error"></p>
</div>
</div>
</details>
</section>
<section class="card chat" id="chat" aria-labelledby="chat-title">
<div class="card-head"><h2 id="chat-title">Conversation</h2><button type="button" id="clear" class="link" disabled>Clear</button></div>
<p class="empty" id="empty-chat">Your messages and the machine's answers appear here.</p>
<div class="transcript" id="transcript"></div>
<form id="ask" method="post" novalidate>
<ul class="files" id="attached" aria-label="Files to send" hidden></ul>
<div class="field">
<label for="message" class="sr">Message</label>
<textarea id="message" rows="3" maxlength="${PLAYGROUND_MAX_MESSAGE_LENGTH}" placeholder="Message your machine" aria-describedby="message-hint message-error"></textarea>
<p class="error" id="message-error"></p>
<p class="hint" id="message-hint">Enter sends. Shift+Enter starts a new line. Ask for a Word document, PDF or spreadsheet, as in “make it a PDF”, and the answer comes with one to download.</p>
</div>
<div class="error" id="files-error" role="alert"></div>
<p class="alert" id="ask-error" role="alert"></p>
<div class="actions"><button type="submit" id="send" class="primary">Send</button><button type="button" id="attach" class="secondary" aria-describedby="files-hint">Attach files</button><button type="button" id="stop" class="secondary" hidden>Stop</button></div>
<input type="file" id="files" multiple hidden>
<p class="hint" id="files-hint">Text files, such as code, notes, CSV or JSON, up to ${PLAYGROUND_MAX_FILE_BYTES >> 20} MB each, and PDFs and spreadsheets (Excel or OpenDocument) up to ${PLAYGROUND_MAX_DOCUMENT_BYTES >> 20} MB. You can drop or paste them here too. They stay in the conversation and are sent again with each message.</p>
</form>
</section>
</div>
<span class="sr" id="chat-status" role="status"></span>
<p class="foot">Programs use an API key and the <a href="/docs#createChatCompletion">chat completions endpoint</a>, which is billable. The playground takes up to ${PLAYGROUND_REQUESTS_PER_MINUTE} messages a minute.</p>
</section>`,

  'api-keys': (o) => `<p class="lead" id="loading">Loading your API keys…</p>
<p class="alert" id="load-error" role="alert"></p>
<section id="main" hidden>
<h1>API keys</h1>
<p class="lead">Programs, SDKs and the n-dexed installer use an API key in place of your password. A key works until you revoke it.</p>

<section class="card" aria-labelledby="create-title">
<div class="card-head"><h2 id="create-title">Create a key</h2><p class="hint" id="key-count" data-max="${o.maxApiKeys}"></p></div>
<form id="create" method="post" novalidate>
<div class="field">
<label for="key-name">Name</label>
<div class="pick"><input id="key-name" name="name" type="text" maxlength="${NAME_MAX_LENGTH}" autocomplete="off" spellcheck="false" required aria-describedby="key-name-hint key-name-error"><button type="submit" id="create-submit" class="primary">Create key</button></div>
<p class="hint" id="key-name-hint">To tell your keys apart: the program or machine that uses it, for example.</p>
<p class="error" id="key-name-error"></p>
</div>
<p class="alert" id="create-error" role="alert"></p>
</form>
<p class="hint" id="create-locked" hidden></p>
<div class="key new-key" id="new-key" hidden>
<p><strong id="new-key-name"></strong> is ready. Copy it now: it is not shown again.</p>
<div class="copy"><code id="new-key-value"></code><button type="button" id="copy-key" class="secondary">Copy</button></div>
<p><button type="button" id="new-key-done" class="secondary">I've copied it</button></p>
</div>
<span class="sr" id="copy-status" role="status"></span>
</section>

<section class="card" aria-labelledby="list-title">
<div class="card-head"><h2 id="list-title" tabindex="-1">Your keys</h2></div>
<div class="table-wrap" id="keys-table">
<table>
<thead><tr><th scope="col">Key</th><th scope="col" class="opt">Created</th><th scope="col">Last used</th><th scope="col"><span class="sr">Actions</span></th></tr></thead>
<tbody id="keys"></tbody>
</table>
</div>
<p class="empty" id="no-keys" hidden>No keys yet. Create one above to use the API.</p>
<span class="sr" id="list-status" role="status"></span>
</section>

<section class="card" aria-labelledby="memory-title">
<div class="card-head"><h2 id="memory-title" tabindex="-1">Memory</h2><p class="hint" id="memory-count"></p></div>
<p>After each reply on the Chat page, or to a chat request with one of your keys, the model notes any lasting facts that the message stated about the person who sent it, such as their name, their job or how they like answers. It gets them with later chats. An app that names its users in a request's <code>user</code> field gets a memory for each one. The facts go to the machine that answers, which may be another member's on the network. Noting them takes a few tokens, which count as usage.</p>
<p><button type="button" id="memory-switch" class="switch" role="switch" aria-checked="true" aria-describedby="memory-hint"><span class="track"></span><span>Remember what people tell the models</span></button></p>
<p class="hint" id="memory-hint">When it is off, requests neither get facts nor add any. The facts kept so far stay until you forget them. An app can leave one request out with <code>"memory": false</code>.</p>
<p class="alert" id="memory-error" role="alert"></p>
<div id="memories"></div>
<p class="empty" id="no-memories" hidden>Nothing remembered yet.</p>
<p><button type="button" id="forget-all" class="secondary danger-text" hidden>Forget everything</button></p>
<span class="sr" id="memory-status" role="status"></span>
</section>
<p class="foot">An account can have up to ${o.maxApiKeys} keys. They can also be managed through the API: <a href="/docs#createApiKey">API keys</a>. So can memory: <a href="/docs#listMemories">Memory</a>.</p>
</section>

<dialog id="revoke-dialog" aria-labelledby="revoke-title" aria-describedby="revoke-text">
<h2 id="revoke-title">Revoke this key?</h2>
<p id="revoke-text"></p>
<p class="alert" id="revoke-error" role="alert"></p>
<div class="actions end"><button type="button" id="revoke-cancel" class="secondary">Cancel</button><button type="button" id="revoke-confirm" class="danger">Revoke key</button></div>
</dialog>

<dialog id="forget-dialog" aria-labelledby="forget-title" aria-describedby="forget-text">
<h2 id="forget-title">Forget everything?</h2>
<p id="forget-text"></p>
<p class="alert" id="forget-error" role="alert"></p>
<div class="actions end"><button type="button" id="forget-cancel" class="secondary">Cancel</button><button type="button" id="forget-confirm" class="danger">Forget everything</button></div>
</dialog>`,

  earnings: () => `<p class="lead" id="loading">Loading your earnings…</p>
<p class="alert" id="load-error" role="alert"></p>
<section id="main" hidden>
<h1 id="title" tabindex="-1">Earnings</h1>
<p class="lead">Your machines earn <strong>${OWNER_SHARE_PERCENT}%</strong> of what other members pay for the requests they serve, and n-dexed keeps ${NETWORK_FEE_PERCENT}% as its fee. Your own requests to your machines cost nothing, and earn nothing.</p>
<div class="notice" id="return" role="status" hidden><p id="return-text"></p></div>
<div class="tiles">
<div class="tile"><p class="tile-label">This month so far</p><p class="tile-value" id="this-month"></p><p class="tile-sub" id="this-month-tokens"></p></div>
<div class="tile"><p class="tile-label">Last month</p><p class="tile-value" id="last-month"></p><p class="tile-sub" id="last-month-tokens"></p></div>
<div class="tile"><p class="tile-label">Past 12 months</p><p class="tile-value" id="year"></p><p class="tile-sub" id="year-tokens"></p></div>
</div>
<section class="card" aria-labelledby="payouts-title">
<div class="card-head"><h2 id="payouts-title">Payouts</h2><span class="state" id="payout-state" hidden></span></div>
<div id="payouts-on" hidden>
<p class="payout-text" id="payout-text"></p>
<dl class="facts payout-facts">
<div><dt>Available</dt><dd id="available"></dd></div>
<div><dt id="held-label">Held</dt><dd id="held"></dd></div>
<div><dt>Paid out</dt><dd id="paid-out"></dd></div>
<div><dt>Next payout day</dt><dd id="next-payout"></dd></div>
</dl>
<p class="alert" id="payout-error" role="alert"></p>
<div class="actions"><button type="button" id="payout-setup" class="primary" hidden>Set up payouts</button><button type="button" id="payout-dashboard" class="secondary" hidden>Open Stripe dashboard</button></div>
<p class="hint" id="payout-locked" hidden>To set up payouts, first verify your email address on your <a href="/account">account page</a>.</p>
<p class="hint" id="payout-rules"></p>
</div>
<p id="payouts-off" hidden>n-dexed doesn't make payouts yet. The <a href="/terms#machines">terms of service</a> will say when and how they're made before they begin.</p>
<p id="payouts-paused" hidden>Payouts are paused. Your payouts so far are listed here.</p>
<div class="table-wrap" id="payouts-table" hidden>
<table>
<thead><tr><th scope="col">Date</th><th scope="col" class="opt">Pays earnings through</th><th scope="col">Status</th><th scope="col" class="num">Amount</th></tr></thead>
<tbody id="payout-rows"></tbody>
</table>
</div>
</section>
<section class="card" aria-labelledby="chart-title">
<div class="card-head"><h2 id="chart-title">By month</h2><p class="hint">Choose a month to see each machine's share.</p></div>
<div class="chart" id="chart">
<div class="ticks" id="ticks" aria-hidden="true"></div>
<div class="cols" id="columns" role="group" aria-labelledby="chart-title"></div>
<div class="tip" id="tip" aria-hidden="true" hidden></div>
</div>
</section>
<section class="card" aria-labelledby="month-title">
<div class="card-head"><h2 id="month-title"></h2><p class="hint" id="month-note"></p></div>
<div class="table-wrap" id="month-table">
<table>
<thead><tr><th scope="col">Machine</th><th scope="col" class="num opt">Requests</th><th scope="col" class="num opt">Tokens</th><th scope="col" class="num opt">Members paid</th><th scope="col" class="num">Earned</th></tr></thead>
<tbody id="rows"></tbody>
<tfoot><tr><th scope="row">Total</th><td class="num opt" id="total-requests"></td><td class="num opt" id="total-tokens"></td><td class="num opt" id="total-charged"></td><td class="num" id="total-earned"></td></tr></tfoot>
</table>
</div>
<p class="empty" id="no-machines" hidden></p>
</section>
<p class="foot">Months are calendar months in UTC. Only requests your machines serve for other members earn: they are the requests counted here. Requests from your own account, the <a href="/playground">playground</a>'s among them, are left out. The figures come from the API's <a href="/docs#getEarnings">earnings</a> and <a href="/docs#getPayouts">payouts</a> endpoints.</p>
</section>`,

  billing: () => `<p class="lead" id="loading">Loading your balance…</p>
<p class="alert" id="load-error" role="alert"></p>
<section id="main" hidden>
<h1 id="title" tabindex="-1">Billing</h1>
<p class="lead">Requests your own machines serve cost nothing. When none of them can take a request, it goes to another member's machine on the network, and is paid from your credit.</p>
<div class="notice" id="return" role="status" hidden><p id="return-text"></p></div>
<div class="tiles">
<div class="tile"><p class="tile-label">Credit</p><p class="tile-value" id="balance"></p><p class="tile-sub" id="balance-sub"></p></div>
<div class="tile"><p class="tile-label">Spent, past 30 days</p><p class="tile-value" id="spent"></p><p class="tile-sub" id="spent-sub"></p></div>
<div class="tile"><p class="tile-label">Network requests, past 30 days</p><p class="tile-value" id="requests"></p><p class="tile-sub" id="requests-sub"></p></div>
</div>

<section class="card" aria-labelledby="add-title">
<div class="card-head"><h2 id="add-title">Add credit</h2><p class="hint">From $${CREDIT_MIN_USD} to $${CREDIT_MAX_USD.toLocaleString('en-US')}, in whole dollars</p></div>
<form id="add" method="post" novalidate>
<fieldset class="amounts">
<legend class="sr">Amount</legend>
${CREDIT_SUGGESTED_USD.map((a, i) => `<label class="amount"><input type="radio" name="amount" value="${a}"${i === 1 ? ' checked' : ''}><span>$${a}</span></label>`).join('\n')}
<label class="amount"><input type="radio" name="amount" value="other" id="amount-other"><span>Other</span></label>
</fieldset>
<div class="field" id="other-field" hidden>
<label for="other">Amount in dollars</label>
<input id="other" type="number" inputmode="numeric" min="${CREDIT_MIN_USD}" max="${CREDIT_MAX_USD}" step="1" aria-describedby="other-error">
<p class="error" id="other-error"></p>
</div>
<p class="alert" id="add-error" role="alert"></p>
<div class="actions pay"><button type="submit" id="pay-card" class="primary" value="card">Pay by card</button><button type="submit" id="pay-bitcoin" class="secondary" value="bitcoin">Pay with Bitcoin</button></div>
<p class="hint" id="pay-hint">You finish paying on Stripe's page for a card, or BTCPay Server's for Bitcoin, then come back here.</p>
</form>
<p class="hint" id="add-locked" hidden>To add credit, first verify your email address on your <a href="/account">account page</a>.</p>
<p class="hint" id="add-unavailable" hidden>Payments are not set up on this server yet.</p>
</section>

<section class="card" aria-labelledby="payments-title">
<div class="card-head"><h2 id="payments-title">Payments</h2></div>
<div class="table-wrap" id="payments-table">
<table>
<thead><tr><th scope="col">Date</th><th scope="col">Method</th><th scope="col">Status</th><th scope="col" class="num">Amount</th></tr></thead>
<tbody id="payments"></tbody>
</table>
</div>
<p class="empty" id="no-payments" hidden>No payments yet.</p>
<p class="alert" id="payments-error" role="alert"></p>
<p class="more"><button type="button" id="more-payments" class="link" hidden>Show older payments</button></p>
<span class="sr" id="payments-status" role="status"></span>
</section>

<section class="card" aria-labelledby="spending-title">
<div class="card-head"><h2 id="spending-title">Spending by day</h2><p class="hint">Past 30 days, in UTC</p></div>
<div class="table-wrap" id="spending-table">
<table>
<thead><tr><th scope="col">Day</th><th scope="col" class="num">Requests</th><th scope="col" class="num opt">Tokens</th><th scope="col" class="num">Cost</th></tr></thead>
<tbody id="spending"></tbody>
</table>
</div>
<p class="empty" id="no-spending" hidden>No requests went to the network in the past 30 days.</p>
</section>

<section class="card" aria-labelledby="charges-title">
<div class="card-head"><h2 id="charges-title">How requests are charged</h2></div>
<ul class="rules">
<li>Requests go to your own machines first. When none of them serves the model you named, or none is online, the request goes to a machine another member opened to the network.</li>
<li>Name a model by its id, as <a href="/docs#listModels">the models list</a> gives it, or by size: <code>small</code>, <code>medium</code>, <code>large</code> or <code>frontier</code>.</li>
<li>A request costs its prompt and answer tokens at the price of the answering model's size. A machine's error costs nothing.</li>
<li>With no credit left, requests to the network are refused. The last one before it runs out can take your credit a little below zero.</li>
<li><strong>Machines on the network belong to other people, and they process your prompts and answers.</strong> Don't send what you would not share with them.</li>
</ul>
<div class="table-wrap">
<table>
<thead><tr><th scope="col">Size</th><th scope="col" class="opt">Parameters</th><th scope="col" class="num">Prompt</th><th scope="col" class="num">Answer</th></tr></thead>
<tbody>
${TIERS.map((t) => `<tr><th scope="row"><code>${t.id}</code></th><td class="opt">${esc(t.size)}</td><td class="num">${dollars(t.input)}</td><td class="num">${dollars(t.output)}</td></tr>`).join('\n')}
</tbody>
</table>
</div>
<p class="hint">Per million tokens. More on the <a href="/pricing">pricing page</a>.</p>
</section>
<p class="foot">Your balance and payments are also in the API: <a href="/docs#getBilling">billing</a>. If you delete your account, any credit left on it is lost.</p>
</section>`,

  admin: () => `<p class="lead" id="loading">Loading every machine…</p>
<p class="alert" id="load-error" role="alert"></p>
<section id="denied" hidden>
<h1>Admin</h1>
<p class="lead">This page is for the administrators of n-dexed cloud. Your own machines are on the <a href="/machines">Machines</a> page.</p>
</section>
<section id="main" hidden>
<div class="page-head"><h1 id="title" tabindex="-1">Every machine</h1><div class="refresh"><span class="hint" id="updated"></span><button type="button" id="refresh" class="secondary">Refresh</button></div></div>
<p class="lead">The machines enrolled in the network, from every account. Only their owners can change them, on their own Machines page. Every account that has signed up is on the <a href="/users">Users</a> page, and the companies that run private AI on their own networks are on the <a href="/customers">Customers</a> page.</p>
<div class="tiles four">
<div class="tile"><p class="tile-label">Machines</p><p class="tile-value" id="t-machines"></p><p class="tile-sub" id="t-accounts"></p></div>
<div class="tile"><p class="tile-label">Online</p><p class="tile-value" id="t-online"></p><p class="tile-sub" id="t-busy"></p></div>
<div class="tile"><p class="tile-label">Offline</p><p class="tile-value" id="t-offline"></p><p class="tile-sub" id="t-pending"></p></div>
<div class="tile"><p class="tile-label">Serving the network</p><p class="tile-value" id="t-network"></p><p class="tile-sub" id="t-network-online"></p></div>
</div>
<section class="card" aria-labelledby="list-title">
<div class="card-head"><h2 id="list-title">Machines</h2><p class="hint" id="shown" aria-live="polite"></p></div>
<div class="filters" role="search" aria-label="Machines">
<div class="field grow"><label for="search">Search</label><input type="search" id="search" spellcheck="false" autocomplete="off" placeholder="Name, owner, model, address or id"></div>
<div class="field"><label for="status">Status</label><select id="status">
<option value="">All but removed</option>
<option value="online">Online</option>
<option value="offline">Offline</option>
<option value="pending">Not checked yet</option>
<option value="paused">Paused</option>
<option value="network">Serving the network</option>
<option value="removed">Removed</option>
<option value="all">All, removed too</option>
</select></div>
</div>
<div class="table-wrap">
<table class="fleet">
<thead><tr>
<th scope="col" data-sort="name"><button type="button" class="sort">Machine</button></th>
<th scope="col" data-sort="owner"><button type="button" class="sort">Owner</button></th>
<th scope="col" data-sort="status"><button type="button" class="sort">Status</button></th>
<th scope="col">Models</th>
<th scope="col" class="num opt" data-sort="requests"><button type="button" class="sort">Requests</button></th>
<th scope="col" class="num" data-sort="tokens"><button type="button" class="sort">Tokens</button></th>
<th scope="col" class="opt" data-sort="added" aria-sort="descending"><button type="button" class="sort">Added</button></th>
</tr></thead>
<tbody id="rows"></tbody>
</table>
</div>
<p class="empty" id="none" hidden></p>
<span class="sr" id="list-status" role="status"></span>
</section>
<p class="foot">Removed machines keep their history, and are listed under Removed. The figures come from the API's <a href="/docs#listAllMachines">admin endpoint</a>, which reads the whole network, so this page loads it only when opened and on Refresh.</p>
</section>`,

  users: () => `<p class="lead" id="loading">Loading every account…</p>
<p class="alert" id="load-error" role="alert"></p>
<section id="denied" hidden>
<h1>Users</h1>
<p class="lead">This page is for the administrators of n-dexed cloud. Your own account is on the <a href="/account">Account</a> page.</p>
</section>
<section id="main" hidden>
<div class="page-head"><h1 id="title" tabindex="-1">Users</h1><div class="refresh"><span class="hint" id="updated"></span><button type="button" id="refresh" class="secondary">Refresh</button></div></div>
<p class="lead">Every account that has signed up to n-dexed cloud, newest first. The machines on the network are on the <a href="/admin">Admin</a> page, and the companies that run private AI on the <a href="/customers">Customers</a> page.</p>
<div class="tiles four">
<div class="tile"><p class="tile-label">Accounts</p><p class="tile-value" id="t-users"></p><p class="tile-sub" id="t-verified"></p></div>
<div class="tile"><p class="tile-label">New in 7 days</p><p class="tile-value" id="t-week"></p><p class="tile-sub" id="t-month"></p></div>
<div class="tile"><p class="tile-label">With machines</p><p class="tile-value" id="t-owners"></p><p class="tile-sub" id="t-online"></p></div>
<div class="tile"><p class="tile-label">With credit</p><p class="tile-value" id="t-credit"></p><p class="tile-sub" id="t-credit-total"></p></div>
</div>
<section class="card" aria-labelledby="list-title">
<div class="card-head"><h2 id="list-title">Accounts</h2><p class="hint" id="shown" aria-live="polite"></p></div>
<div class="filters" role="search" aria-label="Accounts">
<div class="field grow"><label for="search">Search</label><input type="search" id="search" spellcheck="false" autocomplete="off" placeholder="Email, name or id"></div>
<div class="field"><label for="filter">Show</label><select id="filter">
<option value="">All</option>
<option value="verified">Verified</option>
<option value="unverified">Not verified</option>
<option value="machines">With machines</option>
<option value="credit">With credit</option>
<option value="payouts">Payouts started</option>
<option value="admins">Administrators</option>
</select></div>
</div>
<div class="table-wrap">
<table class="fleet">
<thead><tr>
<th scope="col" data-sort="email"><button type="button" class="sort">Account</button></th>
<th scope="col">Status</th>
<th scope="col" class="num" data-sort="machines"><button type="button" class="sort">Machines</button></th>
<th scope="col" class="num" data-sort="credit"><button type="button" class="sort">Credit</button></th>
<th scope="col" data-sort="joined" aria-sort="descending"><button type="button" class="sort">Signed up</button></th>
</tr></thead>
<tbody id="rows"></tbody>
</table>
</div>
<p class="empty" id="none" hidden></p>
<span class="sr" id="list-status" role="status"></span>
</section>
<p class="foot">The list comes from the API's <a href="/docs#listUsers">admin endpoint</a>, which reads every account, so this page loads it only when opened and on Refresh.</p>
</section>`,

  emails: () => `<p class="lead" id="loading">Loading emails…</p>
<p class="alert" id="load-error" role="alert"></p>
<section id="denied" hidden>
<h1>Emails</h1>
<p class="lead">This page is for the administrators of n-dexed cloud. Your own account is on the <a href="/account">Account</a> page.</p>
</section>
<section id="main" hidden>
<div class="page-head"><h1 id="title" tabindex="-1">Emails</h1><div class="refresh"><span class="hint" id="updated"></span><label class="sr" for="days">Period</label><select id="days">
${EMAIL_PERIODS.map((d) => `<option value="${d}"${d === 30 ? ' selected' : ''}>Last ${d} days</option>`).join('\n')}
</select><button type="button" id="refresh" class="secondary">Refresh</button></div></div>
<p class="lead">Whether new accounts confirmed their address, and every email n-dexed cloud sent. Sent means the mail service accepted an email; whether it arrived is not recorded.</p>
<div class="tiles four">
<div class="tile"><p class="tile-label">Sign-ups</p><p class="tile-value" id="t-signups"></p><p class="tile-sub" id="t-since"></p></div>
<div class="tile"><p class="tile-label">Confirmed</p><p class="tile-value" id="t-confirmed"></p><p class="tile-sub" id="t-confirmed-of"></p></div>
<div class="tile"><p class="tile-label">Emails sent</p><p class="tile-value" id="t-sent"></p><p class="tile-sub" id="t-failed"></p></div>
<div class="tile"><p class="tile-label">Verification emails</p><p class="tile-value" id="t-verify"></p><p class="tile-sub" id="t-verify-to"></p></div>
</div>
<section class="card" aria-labelledby="welcome-title">
<div class="card-head"><h2 id="welcome-title">Welcome email</h2><p class="hint" id="welcome-counts"></p></div>
<p>“${esc(WELCOME_SUBJECT)}” goes once to each account with a confirmed address. It shows their address, and links to the <a href="/#faq">FAQ</a> and to their <a href="/messages">Messages</a> page. New accounts get it as soon as they confirm their address; sending it here reaches the confirmed accounts that haven't had it: those confirmed before it was sent automatically, and any whose email failed. It ends with a link to unsubscribe, and mail programs show their own Unsubscribe button for it; an account that unsubscribed is not sent it.</p>
<div class="actions"><button type="button" id="welcome-send" class="primary" hidden></button><button type="button" id="welcome-test" class="secondary">Email it to me</button></div>
<p class="hint" id="welcome-status" role="status" tabindex="-1"></p>
</section>
<section class="card" aria-labelledby="signups-title">
<div class="card-head"><h2 id="signups-title">Sign-ups</h2><p class="hint" id="signups-shown" aria-live="polite"></p></div>
<div class="filters" role="search" aria-label="Sign-ups">
<div class="field grow"><label for="signup-search">Search</label><input type="search" id="signup-search" spellcheck="false" autocomplete="off" placeholder="Email or id"></div>
<div class="field"><label for="signup-filter">Show</label><select id="signup-filter">
<option value="">All</option>
<option value="confirmed">Confirmed</option>
<option value="waiting">Not confirmed</option>
</select></div>
</div>
<div class="table-wrap">
<table class="fleet">
<thead><tr><th scope="col">Account</th><th scope="col">Address</th><th scope="col">Verification emails</th><th scope="col">Signed up</th></tr></thead>
<tbody id="signup-rows"></tbody>
</table>
</div>
<p class="empty" id="signups-none" hidden></p>
</section>
<section class="card" aria-labelledby="emails-title">
<div class="card-head"><h2 id="emails-title">Emails sent</h2><p class="hint" id="emails-shown" aria-live="polite"></p></div>
<div class="filters" role="search" aria-label="Emails sent">
<div class="field grow"><label for="email-search">Search</label><input type="search" id="email-search" spellcheck="false" autocomplete="off" placeholder="Address or account id"></div>
<div class="field"><label for="email-kind">Kind</label><select id="email-kind">
<option value="">All</option>
${Object.entries(EMAIL_KIND_LABELS).map(([kind, label]) => `<option value="${kind}">${label}</option>`).join('\n')}
</select></div>
<div class="field"><label for="email-status">Status</label><select id="email-status">
<option value="">All</option>
<option value="sent">Sent</option>
<option value="failed">Failed</option>
</select></div>
</div>
<div class="table-wrap">
<table class="fleet">
<thead><tr><th scope="col">To</th><th scope="col">Kind</th><th scope="col">Status</th><th scope="col">Sent</th></tr></thead>
<tbody id="email-rows"></tbody>
</table>
</div>
<p class="empty" id="emails-none" hidden></p>
<p class="hint" id="truncated" hidden>Only the newest ${EMAIL_LIST_MAX.toLocaleString('en-US')} emails of these days are listed, so older sign-ups may show fewer verification emails than were sent.</p>
<span class="sr" id="list-status" role="status"></span>
</section>
<p class="foot">The record of emails began when this page was added, so earlier sign-ups show none. Each email is kept for ${EMAIL_LOG_DAYS} days, and deleting an account deletes its emails; the messages themselves are never kept. The lists come from the API's admin endpoints for <a href="/docs#listEmails">emails</a>, <a href="/docs#listUsers">accounts</a> and <a href="/docs#getWelcomeEmail">the welcome email</a>, so this page loads them only when opened, on Refresh and when the period changes.</p>
</section>

<dialog id="confirm-dialog" aria-labelledby="confirm-title" aria-describedby="confirm-text">
<h2 id="confirm-title">Send the welcome email?</h2>
<p id="confirm-text"></p>
<p class="alert" id="confirm-error" role="alert"></p>
<div class="actions end"><button type="button" id="confirm-cancel" class="secondary">Cancel</button><button type="button" id="confirm-ok" class="primary">Send</button></div>
</dialog>`,

  messages: () => `<p class="lead" id="loading">Loading your messages…</p>
<p class="alert" id="load-error" role="alert"></p>
<section id="main" hidden>
<h1 id="title" tabindex="-1">Messages</h1>
<p class="lead">Questions, problems or ideas? Write to the people who run n-dexed cloud. Their answers appear here, and we email you a link when one does.</p>

<section id="list-view">
<section class="card" aria-labelledby="new-title">
<div class="card-head"><h2 id="new-title">New message</h2></div>
<div class="notice" id="unverified" hidden>
<p><strong>Verify your email address to send messages.</strong> Open the link we emailed you when you signed up, or send it again from the <a href="/account">Account</a> page.</p>
</div>
<form id="compose" method="post" novalidate>
<div class="field">
<label for="subject">Subject</label>
<input id="subject" name="subject" type="text" maxlength="${CONVERSATION_SUBJECT_MAX_LENGTH}" autocomplete="off" required aria-describedby="subject-error">
<p class="error" id="subject-error"></p>
</div>
<div class="field">
<label for="message">Message</label>
<textarea id="message" name="message" rows="6" maxlength="${CONVERSATION_MESSAGE_MAX_LENGTH}" required aria-describedby="message-error"></textarea>
<p class="error" id="message-error"></p>
</div>
<p class="alert" id="compose-error" role="alert"></p>
<div class="actions"><button type="submit" id="compose-submit" class="primary">Send message</button></div>
</form>
</section>

<section class="card" aria-labelledby="list-title">
<div class="card-head"><h2 id="list-title" tabindex="-1">Your messages</h2></div>
<ul class="conversations" id="conversations"></ul>
<p class="empty" id="no-conversations" hidden>No messages yet. What you send appears here, with the answers.</p>
<span class="sr" id="list-status" role="status"></span>
</section>
</section>

<section class="card" id="thread" aria-labelledby="thread-title" hidden>
<p class="back"><a href="/messages" id="back">All messages</a></p>
<div class="card-head"><h2 id="thread-title" tabindex="-1"></h2></div>
<p class="alert" id="thread-error" role="alert"></p>
<ol class="thread" id="thread-messages"></ol>
<form id="reply" method="post" novalidate>
<div class="field">
<label for="reply-message">Write back</label>
<textarea id="reply-message" name="message" rows="4" maxlength="${CONVERSATION_MESSAGE_MAX_LENGTH}" required aria-describedby="reply-message-error"></textarea>
<p class="error" id="reply-message-error"></p>
</div>
<p class="alert" id="reply-error" role="alert"></p>
<div class="actions"><button type="submit" id="reply-submit" class="primary">Send</button><span class="status" id="reply-status" role="status"></span></div>
</form>
<p class="hint" id="thread-full" hidden>This conversation holds ${CONVERSATION_MAX_MESSAGES} messages, the most it can. To write again, start a new one from <a href="/messages">all messages</a>.</p>
</section>
<p class="foot">Messages are kept with your account, and deleted with it. The API has the same: <a href="/docs#listConversations">conversations</a>.</p>
</section>`,

  inbox: () => `<p class="lead" id="loading">Loading messages…</p>
<p class="alert" id="load-error" role="alert"></p>
<section id="denied" hidden>
<h1>Inbox</h1>
<p class="lead">This page is for the administrators of n-dexed cloud. To write to them, use the <a href="/messages">Messages</a> page.</p>
</section>
<section id="main" hidden>
<div class="page-head"><h1 id="title" tabindex="-1">Inbox</h1><div class="refresh"><span class="hint" id="updated"></span><button type="button" id="refresh" class="secondary">Refresh</button></div></div>
<p class="lead">The messages accounts send from their Messages page. Each is emailed to you as well. Answer here: the account is emailed a link to your answer, and reads it signed in.</p>
<div class="tiles">
<div class="tile"><p class="tile-label">Waiting for an answer</p><p class="tile-value" id="t-waiting"></p><p class="tile-sub">The account wrote last</p></div>
<div class="tile"><p class="tile-label">Conversations</p><p class="tile-value" id="t-total"></p><p class="tile-sub" id="t-accounts"></p></div>
<div class="tile"><p class="tile-label">Latest message</p><p class="tile-value" id="t-latest"></p><p class="tile-sub" id="t-latest-sub"></p></div>
</div>

<section class="card" id="detail" aria-labelledby="detail-title" hidden>
<div class="card-head"><h2 id="detail-title" tabindex="-1"></h2><button type="button" id="detail-close" class="link">Close</button></div>
<p class="hint" id="detail-meta"></p>
<p class="alert" id="detail-error" role="alert"></p>
<ol class="thread" id="detail-messages"></ol>
<form id="answer" method="post" novalidate>
<div class="field">
<label for="answer-message">Your answer</label>
<textarea id="answer-message" name="message" rows="5" maxlength="${CONVERSATION_MESSAGE_MAX_LENGTH}" required aria-describedby="answer-hint answer-message-error"></textarea>
<p class="hint" id="answer-hint">The account is emailed a link to it, not the answer itself.</p>
<p class="error" id="answer-message-error"></p>
</div>
<p class="alert" id="answer-error" role="alert"></p>
<div class="actions"><button type="submit" id="answer-submit" class="primary">Send answer</button><span class="status" id="answer-status" role="status"></span></div>
</form>
<p class="hint" id="detail-full" hidden>This conversation holds ${CONVERSATION_MAX_MESSAGES} messages, the most it can: the account has to start a new one.</p>
</section>

<section class="card" aria-labelledby="list-title">
<div class="card-head"><h2 id="list-title" tabindex="-1">Conversations</h2><p class="hint" id="shown" aria-live="polite"></p></div>
<div class="filters" role="search" aria-label="Conversations">
<div class="field grow"><label for="search">Search</label><input type="search" id="search" spellcheck="false" autocomplete="off" placeholder="Subject, address or account id"></div>
<div class="field"><label for="filter">Show</label><select id="filter">
<option value="">All</option>
<option value="waiting">Waiting for an answer</option>
<option value="answered">Answered</option>
</select></div>
</div>
<div class="table-wrap">
<table class="fleet">
<thead><tr><th scope="col">Subject</th><th scope="col">From</th><th scope="col">Status</th><th scope="col" class="num">Messages</th><th scope="col">Latest</th></tr></thead>
<tbody id="rows"></tbody>
</table>
</div>
<p class="empty" id="none" hidden></p>
<p class="hint" id="truncated" hidden>Only the ${CONVERSATION_LIST_MAX.toLocaleString('en-US')} conversations with the latest messages are listed.</p>
<span class="sr" id="list-status" role="status"></span>
</section>
<p class="foot">Conversations are kept until their account is deleted. The list comes from the API's admin endpoint for <a href="/docs#listAllConversations">conversations</a>, so this page loads it only when opened and on Refresh.</p>
</section>`,

  'verify-email': () => `<h1 id="title" tabindex="-1">Verifying your email…</h1>
<p class="lead" id="message"></p>
<div class="actions" id="next" hidden>
<a class="primary" id="continue" href="/account">Continue to your account</a>
<button type="button" id="retry" class="secondary" hidden>Try again</button>
</div>`,

  unsubscribe: () => `<h1 id="title" tabindex="-1">Unsubscribing…</h1>
<p class="lead" id="message"></p>
<div class="actions" id="next" hidden>
<a class="primary" href="/">Go to n-dexed cloud</a>
<button type="button" id="toggle" class="secondary" hidden></button>
</div>`,

  customers: () => `<p class="lead" id="loading">Loading customers…</p>
<p class="alert" id="load-error" role="alert"></p>
<section id="denied" hidden>
<h1>Private AI customers</h1>
<p class="lead">This page is for the administrators of n-dexed cloud. Your own machines are on the <a href="/machines">Machines</a> page.</p>
</section>
<section id="main" hidden>
<h1 id="title" tabindex="-1">Private AI customers</h1>
<p class="lead">Companies that run the n-dexed router on their own network. Each has a license key, made here, that its routers use to report how many machines are enrolled and to download n-dexed. The machines on the n-dexed network are on the <a href="/admin">Admin</a> page, and every account that has signed up on the <a href="/users">Users</a> page.</p>
<div class="tiles">
<div class="tile"><p class="tile-label">Machines in use</p><p class="tile-value" id="total-machines"></p><p class="tile-sub">Enrolled in the routers below</p></div>
<div class="tile"><p class="tile-label">Routers</p><p class="tile-value" id="total-routers"></p><p class="tile-sub">That reported in the last 24 hours</p></div>
<div class="tile"><p class="tile-label">Customers</p><p class="tile-value" id="total-customers"></p><p class="tile-sub" id="total-active"></p></div>
</div>

<section class="card" aria-labelledby="add-title">
<div class="card-head"><h2 id="add-title">Add a customer</h2></div>
<form id="add" method="post" novalidate>
<div class="field">
<label for="customer-name">Company</label>
<input id="customer-name" name="name" type="text" maxlength="${CUSTOMER_NAME_MAX_LENGTH}" autocomplete="off" required aria-describedby="customer-name-error">
<p class="error" id="customer-name-error"></p>
</div>
<div class="field">
<label for="contact">Contact email</label>
<input id="contact" name="contact" type="email" maxlength="${CONTACT_EMAIL_MAX_LENGTH}" autocomplete="off" spellcheck="false" aria-describedby="contact-hint contact-error">
<p class="hint" id="contact-hint">Optional: who to write to about the license.</p>
<p class="error" id="contact-error"></p>
</div>
<div class="field">
<label for="notes">Notes</label>
<textarea id="notes" name="notes" rows="2" maxlength="${NOTES_MAX_LENGTH}" aria-describedby="notes-hint"></textarea>
<p class="hint" id="notes-hint">Optional: anything other admins should know, such as the terms or who asked.</p>
</div>
<p class="alert" id="add-error" role="alert"></p>
<div class="actions"><button type="submit" id="add-submit" class="primary">Add customer</button></div>
</form>
<div class="key new-key" id="new-key" hidden>
<p>The license key for <strong id="new-key-name"></strong>. Copy it now: it is not shown again. Their admins enter it in the router's settings.</p>
<div class="copy"><code id="new-key-value"></code><button type="button" id="copy-key" class="secondary">Copy</button></div>
<p><button type="button" id="new-key-done" class="secondary">I've copied it</button></p>
</div>
<span class="sr" id="copy-status" role="status"></span>
</section>

<section class="card" aria-labelledby="list-title">
<div class="card-head"><h2 id="list-title" tabindex="-1">Customers</h2></div>
<div class="table-wrap" id="customers-table">
<table>
<thead><tr><th scope="col">Customer</th><th scope="col">Status</th><th scope="col" class="num">Machines</th><th scope="col" class="num opt">Routers</th><th scope="col" class="opt">Last report</th><th scope="col"><span class="sr">Actions</span></th></tr></thead>
<tbody id="customers"></tbody>
</table>
</div>
<p class="empty" id="no-customers" hidden>No customers yet. Add one above to make its license key.</p>
<span class="sr" id="list-status" role="status"></span>
</section>

<section class="card" id="detail" aria-labelledby="detail-title" hidden>
<div class="card-head"><h2 id="detail-title" tabindex="-1"></h2><button type="button" id="detail-close" class="link">Close</button></div>
<p class="hint" id="detail-meta"></p>
<p id="detail-notes"></p>
<div class="actions" id="detail-actions"><button type="button" id="detail-status" class="secondary"></button><button type="button" id="detail-key" class="secondary">New license key</button><button type="button" id="detail-delete" class="secondary danger-text">Delete</button></div>
<h3>Routers</h3>
<div class="table-wrap" id="routers-table">
<table>
<thead><tr><th scope="col">Router</th><th scope="col" class="num">Machines</th><th scope="col" class="opt">Version</th><th scope="col">Last report</th></tr></thead>
<tbody id="routers"></tbody>
</table>
</div>
<p class="empty" id="no-routers" hidden>No router has reported with this key yet.</p>
<h3>Most machines each day</h3>
<div class="table-wrap" id="days-table">
<table>
<thead><tr><th scope="col">Day (UTC)</th><th scope="col" class="num">Machines</th></tr></thead>
<tbody id="days"></tbody>
</table>
</div>
<p class="empty" id="no-days" hidden>No reports in the last ${CUSTOMER_DAYS} days.</p>
<p class="alert" id="detail-error" role="alert"></p>
</section>
<p class="foot">A customer's machines are the latest reports of its routers that reported in the last 24 hours. The API has the same: <a href="/docs#listCustomers">customers</a>.</p>
</section>

<dialog id="confirm-dialog" aria-labelledby="confirm-title" aria-describedby="confirm-text">
<h2 id="confirm-title"></h2>
<p id="confirm-text"></p>
<p class="alert" id="confirm-error" role="alert"></p>
<div class="actions end"><button type="button" id="confirm-cancel" class="secondary">Cancel</button><button type="button" id="confirm-ok" class="danger"></button></div>
</dialog>`,

  'reset-password': (o) => `<section id="request">
<h1>Reset your password</h1>
<p class="lead">Enter the email address of your account, and we will send you a link to choose a new password.</p>
<form id="request-form" method="post" novalidate>
${emailField('username')}
${TRAP_FIELD}
${formEnd('Send link', 'request-')}
</form>
<p class="foot"><a href="/login">Back to log in</a></p>
</section>

<section id="sent" hidden>
<h1 id="sent-title" tabindex="-1">Check your email</h1>
<p class="lead">If an account uses <strong class="address" id="sent-to"></strong>, a link to choose a new password is on its way. It works for ${duration(o.resetMinutes)}.</p>
<p class="hint">Nothing after a few minutes? Look in your spam folder, or <a href="/reset-password">try again</a>.</p>
<p class="foot"><a href="/login">Back to log in</a></p>
</section>

<section id="choose" hidden>
<h1>Choose a new password</h1>
<p class="lead">This also signs you out everywhere else.</p>
<form id="choose-form" method="post" novalidate>
${newPasswordFields('New password')}
${formEnd('Change password', 'choose-')}
</form>
</section>

<section id="invalid" hidden>
<h1 id="invalid-title" tabindex="-1">This link no longer works</h1>
<p class="lead">Reset links work once, for ${duration(o.resetMinutes)}, and stop working when the password changes. Ask for a new one.</p>
<p><a class="primary" href="/reset-password">Send a new link</a></p>
</section>`,
};
