// The website at /, for people deciding whether to enroll a machine in the
// n-dexed network: what they get (paid by the token for idle time), how the
// server is sealed off from the rest of their computer, how it works, what
// stays in their control, and what they need.
//
// The privacy section describes the sandbox that n-dexed's serve command
// runs in (internal/sandbox in the n-dexed repository): keep it to what the
// sandbox enforces on every platform it runs on, macOS and Linux. Windows
// has none yet: the server warns and serves without one, and the page says so.
//
// No script: the page is plain HTML, and its motion is CSS only, so it works
// under the strict content security policy of every page (routes/pages.ts).
// The illustrations show token counts, never money. The FAQ states the
// owner's share of what customers pay, from pricing/rates.ts.

import type { PayoutConfig } from '../../config.js';
import { NETWORK_FEE_PERCENT, OWNER_SHARE_PERCENT } from '../../pricing/rates.js';
import { ordinal } from '../shared.js';
import { FAVICON, MARK, esc, keepName } from '../shared.js';

export interface SiteOptions {
  /** URL of the stylesheet. */
  css: string;
  /** The API's base URL for the code sample, such as https://api.example.com/v1. */
  apiBase: string;
  year: number;
  /** The payout schedule (config.payouts), for the FAQ; null when the deployment makes no payouts. */
  payouts: PayoutConfig | null;
}

/** The FAQ's answer on payouts: the schedule, or that it will be published. */
function payoutAnswer(payouts: PayoutConfig | null): string {
  if (!payouts) return 'n-dexed is in early access: when and how payouts are made will be published before they begin.';
  return (
    `Once a month, on the ${ordinal(payouts.day)} (UTC), n-dexed pays what you've earned through Stripe, once it comes to at least $${payouts.minimumUsd}. ` +
    `Earnings are paid once they're ${payouts.holdDays} ${payouts.holdDays === 1 ? 'day' : 'days'} old. Set up payouts from your Earnings page; for now, they're for Stripe accounts in the United States.`
  );
}

const DESCRIPTION =
  "Enroll your computer in the n-dexed network. When it's idle, it runs AI requests for other people, and every token it generates is metered and credited to you.";

export const icon = (paths: string) =>
  `<svg class="icon" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

export const ICONS = {
  idle: icon('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>'),
  pause: icon('<rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/>'),
  pulse: icon('<path d="M3 12h4l2.5-6 5 12 2.5-6h4"/>'),
  lock: icon('<rect x="5" y="11" width="14" height="10" rx="2.2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
  globe: icon('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'),
  key: icon('<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3M14 9l2 2"/>'),
};

/** The head of a page of the website: its title, description, stylesheets and script. */
export function siteHead(o: { title: string; description: string; css: string[]; js?: string }): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(o.title)}</title>
<meta name="description" content="${esc(o.description)}">
<meta name="theme-color" content="#fbfbfa" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#161719" media="(prefers-color-scheme: dark)">
<link rel="icon" href="${esc(FAVICON)}">
${o.css.map((href) => `<link rel="stylesheet" href="${esc(href)}">`).join('\n')}${o.js ? `\n<script src="${esc(o.js)}" defer></script>` : ''}`;
}

/**
 * The bar at the top of every page of the website. Its section links (nav-home)
 * lead to the home page from other pages; where the bar is too narrow for every
 * link, they give way to the links to other pages.
 */
export function siteHeader(onHome: boolean): string {
  const home = onHome ? '' : '/';
  return `<a class="skip" href="#main">Skip to content</a>

<header class="nav">
<div class="wrap nav-inner">
<a class="logo" href="/">${MARK}<span>n-dexed</span></a>
<nav class="nav-links" aria-label="Sections">
<a class="nav-home" href="${home}#privacy">Privacy</a>
<a class="nav-home" href="${home}#how">How it works</a>
<a class="nav-home" href="${home}#metering">Paid by the token</a>
<a href="/private-ai">Private AI</a>
<a href="/models">Models</a>
<a href="/pricing">Pricing</a>
<a href="/downloads">Download</a>
<a href="/docs">Docs</a>
</nav>
<div class="nav-actions">
<a class="nav-login" href="/login">Log in</a>
<a class="btn btn-primary btn-sm" href="/signup">Enroll a machine</a>
</div>
</div>
</header>`;
}

export function siteFooter(year: number): string {
  return `<footer class="footer">
<div class="wrap footer-inner">
<a class="logo" href="/">${MARK}<span>n-dexed</span></a>
<nav aria-label="Footer"><a href="/private-ai">Private AI</a><a href="/models">Models</a><a href="/pricing">Pricing</a><a href="/downloads">Download</a><a href="/docs">API reference</a><a href="/signup">Sign up</a><a href="/login">Log in</a><a href="/terms">Terms</a></nav>
<span class="copyright">© ${year} n-dexed</span>
</div>
</footer>`;
}

export function renderSitePage(o: SiteOptions): string {
  return `${siteHead({ title: 'n-dexed · Get paid by the token for your idle machine', description: DESCRIPTION, css: [o.css] })}
<meta property="og:type" content="website">
<meta property="og:title" content="n-dexed: your idle machine, paid by the token">
<meta property="og:description" content="${esc(DESCRIPTION)}">
</head>
<body>
${siteHeader(true)}

<main id="main">
<section class="hero">
<div class="wrap hero-grid">
<div class="hero-copy">
<p class="pill"><span class="dot" aria-hidden="true"></span>Early access: now enrolling machines</p>
<h1>Your idle machine,<br> <span class="grad">paid by the token.</span></h1>
<p class="lede">Enroll your computer in the n-dexed network. Whenever it's sitting idle, it runs AI requests for people who need them, and every token it generates is metered and credited to you.</p>
<div class="cta">
<a class="btn btn-primary" href="/signup">Enroll a machine <span aria-hidden="true">→</span></a>
<a class="btn btn-ghost" href="#how">See how it works</a>
</div>
<p class="fine">Runs on macOS, Linux and Windows. Apple Silicon Macs run models on the GPU.</p>
</div>

<div class="device" role="img" aria-label="Illustration: a Mac in the n-dexed network, serving one request after another while idle and counting the tokens of each">
<div class="device-top">
<span class="status"><i></i>Serving</span>
<span class="host">studio.local</span>
<span class="chip">llama3.2-3b</span>
</div>
<p class="device-meta">Apple Silicon · Metal GPU · one request at a time</p>
<ol class="ledger">
<li><span class="id">req_7f3a</span><span class="kind">chat</span><span class="tok">1,204 tok</span><span class="ok">✓</span></li>
<li><span class="id">req_7f3b</span><span class="kind">completion</span><span class="tok">386 tok</span><span class="ok">✓</span></li>
<li><span class="id">req_7f3c</span><span class="kind">chat</span><span class="tok">2,051 tok</span><span class="ok">✓</span></li>
<li class="live"><span class="id">req_7f3d</span><span class="kind">stream</span><span class="tok"><span class="count"></span> tok</span><span class="bar"><i></i></span></li>
</ol>
<div class="device-foot">
<div><span class="label">Tokens metered today</span><strong>1,284,019</strong></div>
<div class="spark"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
</div>
</div>
</div>
</section>

<section class="facts" aria-label="At a glance">
<div class="wrap facts-grid">
<div><strong>Idle time only</strong><span>One request at a time, and only when your machine is free.</span></div>
<div><strong>Metered per token</strong><span>Prompt and completion tokens, recorded for every request.</span></div>
<div><strong>Sandboxed</strong><span>Your operating system keeps the server out of your files.</span></div>
<div><strong>Leave any time</strong><span>One command removes your machine and revokes its access.</span></div>
</div>
</section>

<section id="privacy" class="section alt privacy">
<div class="wrap split">
<div>
<p class="kicker">Privacy</p>
<h2>Sealed off from everything else on your computer</h2>
<p>${keepName('On macOS and Linux, the n-dexed server, the part that takes requests and runs the model, works inside a sandbox that your operating system enforces. It has its own folder, and nothing else: no request, model or bug can make it open your files.')}</p>
<ul class="checks">
<li><strong>Its own folder, and no other.</strong> It reads and writes <code>~/.n-dexed</code>, where its model, certificates and settings live. It can't open, read, list or change any other file: not your documents, photos, email or browser data.</li>
<li><strong>Enforced by the operating system.</strong> The macOS sandbox or Linux's Landlock blocks everything else for the whole server and anything it starts. Nothing inside the sandbox can lift it.</li>
<li><strong>No other programs.</strong> It can't start programs, or reach your keychain or keyring, SSH agents or the system's message bus. One helper, which it starts before it enters the sandbox, loads public web pages when you let your own apps' models read the web. Requests from the network never use it.</li>
<li><strong>Checked before it serves.</strong> The server first makes sure it can't see your home folder. If the sandbox isn't in place, it doesn't serve.</li>
<li><strong>Not on Windows yet.</strong> Windows has no sandbox for the server yet. There it says so, and serves without one: it can reach what your account can.</li>
<li><strong>Requests carry only text.</strong> A request asks the model to write. There is no way to ask for a file, and for the network's requests the model has no tools and doesn't read the web.</li>
</ul>
</div>
<figure class="vault" aria-labelledby="vault-caption">
<div class="vault-host">
<p class="vault-label">Your computer</p>
<div class="vault-box">
<p class="vault-title">${MARK}<span>n-dexed server</span><span class="vault-tag">sandbox</span></p>
<ul class="vault-in" aria-label="What the server can use">
<li>Model</li><li><code>~/.n-dexed</code></li><li>Network</li><li>GPU</li>
</ul>
</div>
<ul class="vault-out" aria-label="Out of the server's reach">
<li>${ICONS.lock}Documents</li><li>${ICONS.lock}Photos</li><li>${ICONS.lock}Downloads</li>
<li>${ICONS.lock}Email</li><li>${ICONS.lock}Browser data</li><li>${ICONS.lock}Passwords</li>
</ul>
</div>
<figcaption id="vault-caption">The server can use only what's inside the sandbox. The rest of your computer is out of its reach.</figcaption>
</figure>
</div>
</section>

<section id="how" class="section">
<div class="wrap">
<header class="section-head">
<p class="kicker">How it works</p>
<h2>From spare cycles to metered work in three steps</h2>
<p>The n-dexed app does the setup and the network does the scheduling. Your machine does the work while you're not using it.</p>
</header>
<ol class="steps">
<li class="step">
<span class="num">1</span>
<h3>Install</h3>
<p>A guided installer checks your hardware, recommends a model that fits, and creates your server's certificates. It forwards the port on your router itself, or shows the exact steps for your router.</p>
<pre><code><span class="prompt">$</span> n-dexed install</code></pre>
</li>
<li class="step">
<span class="num">2</span>
<h3>Enroll</h3>
<p>Register the machine with your n-dexed account. It gets a keypair just for the network, and when your home IP address changes, it moves the registration for you.</p>
<pre><code><span class="prompt">$</span> n-dexed cloud register</code></pre>
</li>
<li class="step">
<span class="num">3</span>
<h3>Earn</h3>
<p>When your machine is idle, the network routes requests to it. The prompt and completion tokens of every response are recorded against your machine.</p>
<pre><code><span class="prompt">$</span> n-dexed cloud status</code></pre>
</li>
</ol>
</div>
</section>

<section id="metering" class="section alt">
<div class="wrap split">
<div>
<p class="kicker">Paid by the token</p>
<h2>Every token your machine generates is counted</h2>
<p>You're not paid for hours online or a flat fee, but for the work itself. Each response reports how many tokens it read and wrote, and the network records both for every request your machine serves.</p>
<ul class="checks">
<li><strong>Per request.</strong> Prompt and completion tokens, with the model that served them.</li>
<li><strong>Rolled up.</strong> Hourly and daily totals for each machine, and a running lifetime total.</li>
<li><strong>Nothing dropped.</strong> If a client hangs up mid-stream, the tokens already generated are estimated and still recorded.</li>
<li><strong>Your own tests marked.</strong> What you send your own machines from the playground is recorded too, as non-billable: it isn't charged or paid.</li>
</ul>
</div>
<div class="meter" role="img" aria-label="Illustration: one machine's prompt and completion tokens for each of the last seven days, with totals">
<div class="meter-head"><span class="host">studio.local</span><span>Last 7 days</span></div>
<div class="bars">
<span class="day"><i class="p"></i><i class="c"></i></span>
<span class="day"><i class="p"></i><i class="c"></i></span>
<span class="day"><i class="p"></i><i class="c"></i></span>
<span class="day"><i class="p"></i><i class="c"></i></span>
<span class="day"><i class="p"></i><i class="c"></i></span>
<span class="day"><i class="p"></i><i class="c"></i></span>
<span class="day"><i class="p"></i><i class="c"></i></span>
</div>
<div class="days"><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span><span>Sun</span></div>
<div class="legend"><span class="key-c">Completion</span><span class="key-p">Prompt</span></div>
<dl class="totals">
<div><dt>Completion tokens</dt><dd>3.2M</dd></div>
<div><dt>Prompt tokens</dt><dd>7.9M</dd></div>
<div><dt>Requests</dt><dd>9,412</dd></div>
</dl>
</div>
</div>
</section>

<section id="control" class="section">
<div class="wrap">
<header class="section-head">
<p class="kicker">Your control</p>
<h2>Built around the time you're not using it</h2>
<p>Your machine works for the network only when it has nothing else to do, and it never stops being yours.</p>
</header>
<div class="features">
<article>${ICONS.idle}<h3>Idle-only scheduling</h3><p>The network leases a machine for one request at a time, and only while it's free. If yours is busy, the request goes to another machine.</p></article>
<article>${ICONS.pause}<h3>Pause any time</h3><p>Stop the server whenever you want the machine to yourself, or switch it off through the API. Requests route around it.</p></article>
<article>${ICONS.pulse}<h3>Health-checked</h3><p>The network checks every machine twice a minute and only sends requests to the ones that answer.</p></article>
<article>${ICONS.lock}<h3>Mutual TLS</h3><p>Your server accepts only clients holding a certificate it issued. The network gets its own, and you can revoke it in one command.</p></article>
<article>${ICONS.globe}<h3>Fixed source addresses</h3><p>Requests from the network come from a small, fixed set of IP addresses, so you can open your port to those alone.</p></article>
<article>${ICONS.key}<h3>Credentials stay sealed</h3><p>The keypair your machine gives the network is encrypted with AWS KMS, bound to that machine, and never shown again.</p></article>
</div>
</div>
</section>

<section id="network" class="section alt">
<div class="wrap split">
<div>
<p class="kicker">Where requests come from</p>
<h2>Developers send requests. Idle machines answer them.</h2>
<p>Developers use the n-dexed API to run open models without buying or managing hardware. It speaks the OpenAI API, so existing code works by changing one URL. Each request goes to a machine that's online, serves the requested model, and is idle.</p>
<pre class="code"><code>client = OpenAI(
    base_url="${esc(o.apiBase)}",
    api_key="ndx_…",
)</code></pre>
<p class="more"><a href="/docs">Read the API reference <span aria-hidden="true">→</span></a></p>
</div>
<div class="route" role="img" aria-label="Diagram: requests from apps go to the n-dexed network, which sends each one to an idle machine and skips busy ones">
<div class="route-node">Apps<small>OpenAI SDKs</small></div>
<div class="wire"></div>
<div class="route-node hub">n-dexed<small>network</small></div>
<div class="wire"></div>
<ul class="machines">
<li class="idle">mac-mini<small>idle</small></li>
<li class="active">studio<small>serving</small></li>
<li class="busy">laptop<small>busy</small></li>
<li class="idle">linux-box<small>idle</small></li>
</ul>
</div>
</div>
</section>

<section id="requirements" class="section">
<div class="wrap split top">
<div>
<p class="kicker">What you need</p>
<h2>A computer that stays on, and a connection that can be reached</h2>
</div>
<ul class="needs">
<li><strong>A Mac, Linux or Windows machine.</strong> Apple Silicon Macs (M1 or newer) run models on the GPU; other machines run them on the CPU.</li>
<li><strong>A little memory and disk.</strong> The built-in models take 370&nbsp;MB to 2&nbsp;GB, and the installer recommends one that fits.</li>
<li><strong>A connection that accepts incoming traffic.</strong> The installer checks it, and tells you if your provider shares one internet address among many customers, which rules out port forwarding.</li>
</ul>
</div>
</section>

<section id="faq" class="section alt">
<div class="wrap narrow">
<header class="section-head">
<p class="kicker">FAQ</p>
<h2>Questions, answered</h2>
</header>
<div class="faq">
<details><summary>Can I still use my computer?</summary><p>Yes. Your machine serves one request at a time, and only when it's free. A request does use the GPU or CPU while it runs, so you may notice it during heavy work. Stop the server whenever you want the machine to yourself.</p></details>
<details><summary>How are tokens counted?</summary><p>From the usage each response reports: prompt tokens, which the request sent, and completion tokens, which your machine generated. If a client disconnects partway through a stream, the completion is estimated from what was already streamed, and the record is marked as estimated.</p></details>
<details><summary>How and when do I get paid?</summary>${keepName(`<p>Earnings follow the tokens your machines serve: you get ${OWNER_SHARE_PERCENT}% of what customers pay for each request your machines serve, and n-dexed keeps ${NETWORK_FEE_PERCENT}% as its fee, as the <a href="/terms#fee">terms of service</a> set out. ${payoutAnswer(o.payouts)}</p>`)}</details>
<details><summary>Can n-dexed see my files?</summary>${keepName('<p>Not on macOS or Linux. There the n-dexed server runs in a sandbox that your operating system enforces: it can read and write its own folder, <code>~/.n-dexed</code>, and no other file, and it can\'t start other programs. It checks that the sandbox is in place before it serves, and won\'t serve without it. Windows has no sandbox for it yet: there the server says so, and serves without one.</p>')}</details>
<details><summary>Is it safe to open a port on my network?</summary><p>Your server accepts only connections that present a certificate it issued, so nobody else can use it. You can also limit the port to the network's fixed addresses. The installer never takes over a port that another device already forwards.</p></details>
<details><summary>Which models can my machine serve?</summary><p>Open-weight models in GGUF format, including Llama 3.2, Qwen 2.5, Qwen 3, SmolLM2 and TinyLlama. The installer measures your hardware and recommends one.</p></details>
<details><summary>Can I leave the network?</summary><p>Any time. <code>n-dexed cloud deregister</code> removes your machine and revokes the network's certificate, which ends its access at once.</p></details>
</div>
</div>
</section>

<section class="final">
<div class="wrap">
<div class="final-inner">
<h2>Put your idle hardware to work.</h2>
<p>Create an account, run <code>n-dexed install</code>, and enroll your machine.</p>
<div class="cta">
<a class="btn btn-primary" href="/signup">Enroll a machine <span aria-hidden="true">→</span></a>
<a class="btn btn-ghost" href="/docs">Read the docs</a>
</div>
</div>
</div>
</section>
</main>

${siteFooter(o.year)}
</body>
</html>
`;
}
