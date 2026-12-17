// The page for companies at /private-ai: private AI that runs inside a
// company, on the computers its employees already use. The company runs the
// n-dexed router on its own server or cloud account, so prompts, answers and
// files travel only between its apps, its router and its employees' machines.
// The router reports one thing to n-dexed: how many machines are enrolled, for
// billing.
//
// This offers a plan that the service doesn't run yet: here, the router is
// n-dexed's own cloud, which relays each request. Keep the page to what the
// in-house router will do. What it says about the n-dexed server on each
// computer (the sandbox on macOS and Linux, mutual TLS, one request at a time while idle) is what
// the server enforces today, as the home page says: keep the two in step.
//
// Companies get in touch through the form at the end of the page, which its
// script (scripts.ts) sends to POST /v1/contact; every "Talk to us" leads
// there. The page has no other script.

import {
  CONTACT_COMPANY_MAX_LENGTH,
  CONTACT_MAX_MACHINES,
  CONTACT_MESSAGE_MAX_LENGTH,
  CONTACT_NAME_MAX_LENGTH,
} from '../../routes/contact.js';
import { EMAIL_MAX_LENGTH } from '../../routes/account.js';
import { TRAP_FIELD, esc, keepName } from '../shared.js';
import { ICONS, icon, siteFooter, siteHead, siteHeader } from '../site/page.js';

export interface PrivateAiPageOptions {
  /** URLs of the website's stylesheet, and this page's own stylesheet and script. */
  siteCss: string;
  css: string;
  js: string;
  year: number;
}

/** The plan's lowest price: US dollars per enrolled machine, per month. */
export const PRICE_PER_MACHINE = 100;

/** The office in the pricing example. */
export const EXAMPLE_MACHINES = 25;

const usd = (n: number) => `$${n.toLocaleString('en-US')}`;

const DESCRIPTION = `Run private AI for your company on the computers your employees already use. Prompts, answers and files never leave your company. From ${usd(PRICE_PER_MACHINE)} per machine per month.`;

/** Where every "Talk to us" leads: the form. */
const CONTACT = '#contact';

const MORE_ICONS = {
  shield: icon('<path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.4-7.5 9.5-4.3-1.1-7.5-4.9-7.5-9.5V6z"/><path d="M9 12l2 2 4-4"/>'),
  chip: icon('<rect x="7" y="7" width="10" height="10" rx="1.6"/><path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4"/>'),
  remove: icon('<circle cx="9" cy="8" r="3.6"/><path d="M3 20a6 6 0 0 1 12 0M16 11h6"/>'),
  out: icon('<path d="M7 17L17 7M9 7h8v8"/>'),
};

export function renderPrivateAiPage(o: PrivateAiPageOptions): string {
  const price = usd(PRICE_PER_MACHINE);
  const main = `<section class="hero pa-hero">
<div class="wrap hero-grid">
<div class="hero-copy">
<p class="pill">${ICONS.lock}<span>n-dexed for companies</span></p>
<h1>Private AI,<br> <span class="grad">on your own machines.</span></h1>
<p class="lede">Run AI for your whole company on the computers your employees already use. n-dexed pools their idle machines into one internal AI service, and every prompt, answer and file stays inside your company.</p>
<div class="cta">
<a class="btn btn-primary" href="${CONTACT}">Talk to us <span aria-hidden="true">→</span></a>
<a class="btn btn-ghost" href="#privacy">How your data stays private</a>
</div>
<p class="fine">From ${price} per machine per month. For Mac, Linux and Windows computers.</p>
</div>

<div class="estate" role="img" aria-label="Diagram: inside your company network, your apps send requests to the n-dexed router on your own server, which hands each one to an idle employee computer. Prompts, answers and files stay inside. Only the number of machines goes to n-dexed, for billing.">
<div class="estate-net">
<p class="estate-label">${ICONS.lock}Your company network</p>
<div class="route-node">Your apps and tools<small>chat, scripts, OpenAI SDKs</small></div>
<div class="estate-wire"></div>
<div class="route-node hub">n-dexed router<small>on your own server</small></div>
<div class="estate-wire"></div>
<ul class="machines estate-machines">
<li class="idle">design-mbp<small>idle</small></li>
<li class="active">eng-studio<small>serving</small></li>
<li class="busy">sales-laptop<small>in use</small></li>
<li class="idle">ops-linux<small>idle</small></li>
</ul>
<p class="estate-keep">Prompts, answers and files stay in here.</p>
</div>
<p class="estate-out">${MORE_ICONS.out}<span><strong>To n-dexed:</strong> how many machines are enrolled, for billing. Nothing else.</span></p>
</div>
</div>
</section>

<section class="facts" aria-label="At a glance">
<div class="wrap facts-grid">
<div><strong>Never leaves your company</strong><span>Prompts, answers and files stay on machines you control.</span></div>
<div><strong>No new hardware</strong><span>It runs on your employees' computers, while they're idle.</span></div>
<div><strong>Works with your tools</strong><span>It speaks the OpenAI API, so existing code changes one URL.</span></div>
<div><strong>${price} per machine</strong><span>Per month, to start. No charge per token.</span></div>
</div>
</section>

<section id="privacy" class="section alt">
<div class="wrap split top">
<div>
<p class="kicker">Privacy</p>
<h2>Your data never leaves your company</h2>
<p>Everything that handles a prompt runs on hardware you control: the router on your own server or cloud account, and the models on your employees' computers. n-dexed never receives your data, so no one outside your company can store it, read it, leak it or train on it.</p>
<div class="edge">
<p class="edge-title">The only thing that leaves</p>
<p>The number of machines enrolled, which the router reports to n-dexed for your bill.</p>
</div>
</div>
<ul class="checks">
<li><strong>Kept between your own machines.</strong> A request goes from your app to your router to one of your employees' computers, and the answer comes back the same way. It never passes through n-dexed.</li>
<li><strong>No outside AI provider.</strong> Open-weight models run on your own computers. No prompt is sent to an AI company's API.</li>
<li><strong>Nothing for n-dexed to see.</strong> n-dexed runs no part of the system that handles your requests, so it can't read, keep or hand over your prompts, answers or files, and it never trains on them.</li>
<li><strong>Encrypted on the way.</strong> Each computer accepts only connections that present a certificate it issued, so only your router can send it requests.</li>
<li><strong>Your records stay with you.</strong> The router's usage records, by machine and by API key, are kept on your server too.</li>
<li><strong>The web only if you allow it.</strong> Models can search the web and read public pages, for questions about something current, once you turn it on in the router's settings. A search engine then gets the few words searched for, never the prompt.</li>
</ul>
</div>
</section>

<section id="how" class="section">
<div class="wrap">
<header class="section-head">
<p class="kicker">How it works</p>
<h2>An internal AI service in three steps</h2>
<p>You run the router, your team's computers do the work, and your apps call one address inside your network.</p>
</header>
<ol class="steps">
<li class="step">
<span class="num">1</span>
<h3>Run the router</h3>
<p>Install the n-dexed router on a server in your office or in your own cloud account. It's the address your apps call, and it picks the computer that serves each request. It doesn't run models itself.</p>
</li>
<li class="step">
<span class="num">2</span>
<h3>Enroll your team's computers</h3>
<p>Install n-dexed on your employees' Macs, Linux and Windows machines. The installer checks each computer's hardware, picks a model that fits it, and enrolls it with your router.</p>
<pre><code><span class="prompt">$</span> n-dexed install</code></pre>
</li>
<li class="step">
<span class="num">3</span>
<h3>Point your tools at it</h3>
<p>The router speaks the OpenAI API, so chat apps, scripts and SDKs that work with OpenAI work with it: give them your router's address in place of OpenAI's.</p>
<pre><code>https://ai.internal/v1</code></pre>
</li>
</ol>
</div>
</section>

<section id="computers" class="section alt">
<div class="wrap">
<header class="section-head">
<p class="kicker">Your team's computers</p>
<h2>The work fits in the gaps, and each computer stays its owner's</h2>
<p>A computer serves only when it has nothing else to do, and the n-dexed server on it is sealed off from everything else on it.</p>
</header>
<div class="features">
<article>${ICONS.idle}<h3>Idle time only</h3><p>The router gives a computer one request at a time, and only while it's free. If someone is using theirs, the request goes to another.</p></article>
<article>${ICONS.pause}<h3>Pause any time</h3><p>Anyone can stop their computer serving when they need all of it. Requests route around it until it's back.</p></article>
<article>${MORE_ICONS.shield}<h3>Sandboxed</h3><p>On macOS and Linux, the n-dexed server reads and writes only its own folder. The operating system keeps it out of the employee's documents, email and browser data.</p></article>
<article>${ICONS.pulse}<h3>Health-checked</h3><p>The router checks every computer regularly, and sends requests only to the ones that answer.</p></article>
<article>${MORE_ICONS.chip}<h3>Sized to each computer</h3><p>Apple Silicon Macs run models on the GPU, and other computers on the CPU. The installer picks a model each one can run.</p></article>
<article>${MORE_ICONS.remove}<h3>Removed in one command</h3><p>When someone leaves or a laptop is replaced, one command removes the machine and revokes its certificate at once.</p></article>
</div>
</div>
</section>

<section id="pricing" class="section">
<div class="wrap split">
<div>
<p class="kicker">Pricing</p>
<h2>Priced by the machine, not by the token</h2>
<p>You pay a monthly price for each computer enrolled with your router, however many requests it serves. Pricing starts at ${price} per machine per month. Tell us how many machines you have and what you need, and we'll send you a price.</p>
<p class="plan-example">For example, an office of ${EXAMPLE_MACHINES} enrolled computers starts at <strong>${usd(EXAMPLE_MACHINES * PRICE_PER_MACHINE)} a month</strong>.</p>
</div>
<article class="plan" aria-labelledby="plan-name">
<p class="plan-name" id="plan-name">Private AI</p>
<p class="plan-price"><span>From</span> <strong>${price}</strong> <span>per machine, per month</span></p>
<ul class="checks">
<li>The n-dexed router, for your own server or cloud account</li>
<li>The n-dexed server on every enrolled computer</li>
<li>Open-weight models, picked for each computer</li>
<li>No charge per token</li>
</ul>
<a class="btn btn-primary" href="${CONTACT}">Talk to us</a>
<p class="plan-note">Prices are in US dollars.</p>
</article>
</div>
</section>

<section id="faq" class="section alt">
<div class="wrap narrow">
<header class="section-head">
<p class="kicker">FAQ</p>
<h2>Questions, answered</h2>
</header>
<div class="faq">
<details><summary>Does any of our data leave the company?</summary><p>No. Prompts, answers and attached files travel only between your apps, your router and your employees' computers. The router sends n-dexed one thing: how many machines are enrolled, so we can bill you. If you let models read the web, which is off until you turn it on, a search engine gets the few words a model searches for, and the sites it reads see a visit from your network.</p></details>
<details><summary>Can n-dexed see our prompts?</summary><p>No. n-dexed runs no part of the system that handles them, so it never receives them. It can't read them, keep them or train on them.</p></details>
<details><summary>Will employees notice it running?</summary><p>A computer serves one request at a time, and only when it's free. A request does use the GPU or CPU while it runs, so it may be noticeable during heavy work. Anyone can pause serving whenever they want their whole machine.</p></details>
<details><summary>Can the n-dexed server read an employee's files?</summary><p>Not on macOS or Linux. There it runs in a sandbox that the operating system enforces: it can read and write its own folder, <code>~/.n-dexed</code>, and no other file, and it can't start other programs. It checks that the sandbox is in place before it serves, and won't serve without it. Windows has no sandbox for it yet: there the server says so, and serves without one. The router's console shows which machines are sandboxed.</p></details>
<details><summary>Which models can we run?</summary><p>Open-weight models in GGUF format, including Llama 3.2, Qwen 2.5, Qwen 3, SmolLM2 and TinyLlama. The installer measures each computer and recommends a model that fits it.</p></details>
<details><summary>Do we need new hardware?</summary><p>No. Apple Silicon Macs (M1 or newer) run models on the GPU, and other Mac, Linux and Windows computers run them on the CPU. The router needs a server or cloud account of your own, but it doesn't run models.</p></details>
<details><summary>What does it cost?</summary><p>From ${price} per machine per month, with no charge per token. <a href="${CONTACT}">Tell us about your team</a> and we'll send you a price.</p></details>
</div>
</div>
</section>

<section id="contact" class="section contact">
<div class="wrap split top">
<div>
<p class="kicker">Talk to us</p>
<h2>Keep your company's AI inside your company</h2>
<p>Tell us about your company and its computers. Our sales team will write back with a price, and help you set it up.</p>
</div>
<div class="contact-card">
<form class="contact-form" id="contact-form" aria-label="Talk to us">
<div class="field">
<label for="contact-name">Your name</label>
<input id="contact-name" name="name" type="text" autocomplete="name" required maxlength="${CONTACT_NAME_MAX_LENGTH}">
</div>
<div class="field">
<label for="contact-email">Work email</label>
<input id="contact-email" name="email" type="email" autocomplete="email" required maxlength="${EMAIL_MAX_LENGTH}">
</div>
<div class="field-row">
<div class="field">
<label for="contact-company">Company</label>
<input id="contact-company" name="company" type="text" autocomplete="organization" required maxlength="${CONTACT_COMPANY_MAX_LENGTH}">
</div>
<div class="field">
<label for="contact-machines">Number of computers <span class="optional">(optional)</span></label>
<input id="contact-machines" name="machines" type="number" inputmode="numeric" min="1" max="${CONTACT_MAX_MACHINES}" step="1">
</div>
</div>
<div class="field">
<label for="contact-message">What would you use it for? <span class="optional">(optional)</span></label>
<textarea id="contact-message" name="message" rows="5" maxlength="${CONTACT_MESSAGE_MAX_LENGTH}"></textarea>
</div>
${TRAP_FIELD}
<p class="form-error" id="contact-error" role="alert"></p>
<button class="btn btn-primary" type="submit" id="contact-send">Send message</button>
<noscript><p class="form-note">This form needs JavaScript. Turn it on to send your message.</p></noscript>
</form>
<div class="contact-done" id="contact-done" hidden>
<h3 id="contact-done-title" tabindex="-1">Thanks. Your message is on its way.</h3>
<p>Our sales team will write back to you at <strong id="contact-done-email"></strong>.</p>
</div>
</div>
</div>
</section>`;

  return `${siteHead({ title: 'Private AI for companies · n-dexed', description: DESCRIPTION, css: [o.siteCss, o.css], js: o.js })}
<meta property="og:type" content="website">
<meta property="og:title" content="n-dexed: private AI on your own machines">
<meta property="og:description" content="${esc(DESCRIPTION)}">
</head>
<body>
${siteHeader(false)}

<main id="main">
${keepName(main)}
</main>

${siteFooter(o.year)}
</body>
</html>
`;
}
