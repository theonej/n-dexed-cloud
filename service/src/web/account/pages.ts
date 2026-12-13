// The account pages, for people rather than programs:
//
//   /signup          create an account, then go to /account
//   /login           log in (with a link to reset the password), then go to /account
//   /account         verify the address, download n-dexed, create an API key, next steps
//   /earnings        what each machine earned, month by month
//   /verify-email    opened from the emailed link: confirms the address
//   /reset-password  ask for a reset link; opened from that link: choose a new password
//
// They call the JSON API from their scripts (scripts.ts) and keep the session
// token for the browser tab, where the docs page's Try it uses it too. Links
// in emails carry their token after "#", which the page reads and then removes
// from the address bar.

import { EMAIL_MAX_LENGTH, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../../routes/account.js';
import { esc } from '../shared.js';

export const PAGES = ['signup', 'login', 'account', 'earnings', 'verify-email', 'reset-password'] as const;
export type PageName = (typeof PAGES)[number];

export interface PageOptions {
  /** URLs of the stylesheet and of this page's script. */
  css: string;
  js: string;
  verifyHours: number;
  resetMinutes: number;
  /** What a machine earns per token, in dollars: "0.0001". */
  pricePerToken: string;
}

const TITLES: Record<PageName, string> = {
  signup: 'Create your account',
  login: 'Log in',
  account: 'Your account',
  earnings: 'Earnings',
  'verify-email': 'Verify your email',
  'reset-password': 'Reset your password',
};

export function renderPage(name: PageName, o: PageOptions): string {
  const header =
    name === 'account' || name === 'earnings'
      ? `<header class="top"><p class="brand">n-dexed cloud</p><nav class="nav" aria-label="Your account">${navLink('/account', 'Account', name === 'account')}${navLink('/earnings', 'Earnings', name === 'earnings')}<button type="button" id="logout" class="link">Log out</button></nav></header>`
      : '<header class="top"><p class="brand">n-dexed cloud</p></header>';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${TITLES[name]} · n-dexed cloud</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="${esc(o.css)}">
<script src="${esc(o.js)}" defer></script>
</head>
<body>
<main${name === 'earnings' ? ' class="wide"' : ''}>
${header}
${BODIES[name](o)}
<noscript><p class="alert">This page needs JavaScript.</p></noscript>
</main>
</body>
</html>
`;
}

const navLink = (href: string, label: string, current: boolean) =>
  `<a href="${href}"${current ? ' aria-current="page"' : ''}>${label}</a>`;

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
<h2>Download n-dexed</h2>
<p>The program that runs models on your machine and enrolls it in the network.</p>
<p class="hint" id="download-loading">Looking for the latest version…</p>
<div class="download" id="download" hidden>
<label for="platform">Platform</label>
<div class="pick"><select id="platform"></select><button type="button" id="download-button" class="primary">Download</button></div>
<p class="hint" id="download-meta"></p>
</div>
<p class="error" id="download-error" role="alert"></p>
<p class="hint"><a href="/downloads">Other versions, and how to install</a></p>
</li>
<li id="step-key">
<h2>Create an API key</h2>
<p>Programs and SDKs use it in place of your password, and the installer asks for it.</p>
<button type="button" id="create-key" class="secondary">Create API key</button>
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
<p>On the machine, run the file you downloaded with <code>install</code>. It sets up the server and registers the machine with your API key. <a href="/downloads#install">Install steps</a></p>
<p>Or run <code>n-dexed serve</code> on a machine that can be reached over HTTPS, then <a href="/docs#registerMachine">register it</a> yourself.</p>
</li>
<li>
<h2>Send a request</h2>
<p>Point any OpenAI SDK at <code id="base-url">/v1</code> and use your API key. <a href="/docs#quick-start">Example</a></p>
</li>
</ol>
<p class="foot">The <a href="/docs">API reference</a> is signed in for this tab, so its Try it forms work as you.</p>
</section>`,

  earnings: (o) => `<p class="lead" id="loading">Loading your earnings…</p>
<p class="alert" id="load-error" role="alert"></p>
<section id="main" hidden>
<h1>Earnings</h1>
<p class="lead">Your machines earn <strong>$${esc(o.pricePerToken)}</strong> for every token they serve, prompt and completion alike.</p>
<div class="tiles">
<div class="tile"><p class="tile-label">This month so far</p><p class="tile-value" id="this-month"></p><p class="tile-sub" id="this-month-tokens"></p></div>
<div class="tile"><p class="tile-label">Last month</p><p class="tile-value" id="last-month"></p><p class="tile-sub" id="last-month-tokens"></p></div>
<div class="tile"><p class="tile-label">Past 12 months</p><p class="tile-value" id="year"></p><p class="tile-sub" id="year-tokens"></p></div>
</div>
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
<thead><tr><th scope="col">Machine</th><th scope="col" class="num opt">Requests</th><th scope="col" class="num">Tokens</th><th scope="col" class="num">Earned</th></tr></thead>
<tbody id="rows"></tbody>
<tfoot><tr><th scope="row">Total</th><td class="num opt" id="total-requests"></td><td class="num" id="total-tokens"></td><td class="num" id="total-earned"></td></tr></tfoot>
</table>
</div>
<p class="empty" id="no-machines" hidden></p>
</section>
<p class="foot">Months are calendar months in UTC. The figures come from the API's <a href="/docs#getEarnings">earnings endpoint</a>.</p>
</section>`,

  'verify-email': () => `<h1 id="title" tabindex="-1">Verifying your email…</h1>
<p class="lead" id="message"></p>
<div class="actions" id="next" hidden>
<a class="primary" id="continue" href="/account">Continue to your account</a>
<button type="button" id="retry" class="secondary" hidden>Try again</button>
</div>`,

  'reset-password': (o) => `<section id="request">
<h1>Reset your password</h1>
<p class="lead">Enter the email address of your account, and we will send you a link to choose a new password.</p>
<form id="request-form" method="post" novalidate>
${emailField('username')}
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
