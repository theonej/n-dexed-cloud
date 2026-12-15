// The terms of service at /terms, in the website's style: the agreement
// between n-dexed and the people who use the network, as customers sending
// requests and as owners of the machines that serve them. Its fee section
// states n-dexed's share of every amount paid (pricing/rates.ts). Where the
// deployment makes payouts, the machine owners' section says when and how,
// from its settings (config.payouts); otherwise it says payouts aren't made
// yet. It has no script.
//
// The terms name no legal entity, governing law or contact address yet: those
// are to be decided before launch.

import type { PayoutConfig } from '../../config.js';
import { NETWORK_FEE_PERCENT, OWNER_SHARE_PERCENT, dollars } from '../../pricing/rates.js';
import { keepName, ordinal } from '../shared.js';
import { siteFooter, siteHead, siteHeader } from '../site/page.js';

export interface TermsPageOptions {
  /** URLs of the website's stylesheet and this page's own. */
  siteCss: string;
  css: string;
  year: number;
  /** How long request records are kept, in days (config.usageRecordTtlDays). */
  recordDays: number;
  /** The deployment's payout schedule (config.payouts); null when it makes no payouts. */
  payouts: PayoutConfig | null;
}

/** The day these terms last changed, without payouts. Change it with the text. */
export const TERMS_UPDATED = '2026-12-12';
/** The day the terms with payouts last changed. Change it with their text. */
export const PAYOUT_TERMS_UPDATED = '2026-12-14';

/** The machine owners' section on being paid: the deployment's schedule, or that payouts aren't made yet. */
export function payoutTerms(payouts: PayoutConfig | null): string {
  if (!payouts) {
    return "n-dexed doesn't make payouts yet. Before payouts begin, we'll publish when and how they're made, and any minimum amount. We may ask for information about your identity and taxes before paying you, and you're responsible for any taxes on what you earn.";
  }
  const days = `${payouts.holdDays} ${payouts.holdDays === 1 ? 'day' : 'days'}`;
  return (
    'n-dexed pays you through Stripe, to a Stripe account you set up from your Earnings page. You give Stripe your identity, tax and bank details there, and Stripe may ask for more before you can be paid. ' +
    'For now, payouts are made only to Stripe accounts in the United States. ' +
    `Payouts are made once a month, on the ${ordinal(payouts.day)} (UTC). A payout pays what you earned on days that ended at least ${days} before it, less what earlier payouts paid, once that comes to at least $${payouts.minimumUsd}; a smaller amount waits for a later payout. ` +
    'Payouts are in US dollars, rounded down to the cent, and the rest waits for a later payout too. If a payout fails, its amount is paid with a later one. ' +
    "Stripe pays what you receive into your bank account on its own schedule. You're responsible for any taxes on what you earn."
  );
}

const DESCRIPTION = `The terms of service of the n-dexed network, including n-dexed's ${NETWORK_FEE_PERCENT}% fee on every amount paid for requests.`;

/** "December 12, 2026". */
const longDate = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** The fee example: what a $1.00 request pays each side, in micros. */
const EXAMPLE_MICROS = 1_000_000;
export const FEE_EXAMPLE = {
  paid: dollars(EXAMPLE_MICROS),
  owner: dollars((EXAMPLE_MICROS * OWNER_SHARE_PERCENT) / 100),
  fee: dollars((EXAMPLE_MICROS * NETWORK_FEE_PERCENT) / 100),
};

interface Section {
  id: string;
  title: string;
  body: string;
  /** Extra classes for the section. */
  className?: string;
}

const sections = (o: TermsPageOptions): Section[] => [
  {
    id: 'agreement',
    title: 'Agreeing to these terms',
    body: `<p>These Terms of Service ("terms") are an agreement between you and n-dexed ("n-dexed", "we" or "us"). They cover the n-dexed website, the n-dexed API, the n-dexed software you download, and your account: together, "the service".</p>
<p>You accept these terms when you create an account, send a request to the API, or enroll a machine. If you do that for a company or another organization, you accept them on its behalf and confirm that you're allowed to. If you don't agree to them, don't use the service.</p>
<p>You must be at least 18 years old, or the age of majority where you live if that is higher, to use the service.</p>`,
  },
  {
    id: 'service',
    title: 'The service',
    body: `<p>n-dexed is a network of machines that run open-weight language models. <em>Customers</em> send requests to the API, and n-dexed passes each request to one machine running the model it asks for, then returns that machine's response. <em>Machine owners</em> enroll their machines to serve those requests. One account can be both.</p>
<p>n-dexed is in early access. Features, limits and prices may change, and parts of the service may be unavailable or may not work as described. We may add, change or remove features at any time.</p>`,
  },
  {
    id: 'account',
    title: 'Your account',
    body: `<ul>
<li>Give an email address you can receive mail at, and keep it current. We send notices about the service and these terms to it.</li>
<li>Keep your password and API keys secret. You're responsible for everything done with your account and your keys. If you think a key has been exposed, revoke it on your account page.</li>
<li>Don't share your account, and don't create accounts to get around limits or a suspension.</li>
</ul>`,
  },
  {
    id: 'prices',
    title: 'Prices and payment',
    body: `<p>Customers pay for each request by the tokens it uses: input tokens, which the request sends, and output tokens, which the model generates. The price is the one shown on the <a href="/pricing">Pricing</a> page for the model's tier when the request is served. Prices are in US dollars and don't include taxes, which you pay where they apply.</p>
<p>Token counts are the ones the serving machine reports, as n-dexed records them. If a machine reports none, for example because the client disconnected partway through a response, n-dexed estimates the count from what was sent, and the request's record says that it was estimated.</p>
<p>We may change prices. A new price applies only to requests served after it is posted on the Pricing page.</p>
<p>n-dexed doesn't charge for requests yet. Before it does, we'll tell you how payment works, and you'll need to add a way to pay.</p>`,
  },
  {
    id: 'fee',
    title: "n-dexed's fee",
    className: 'fee',
    body: `<p class="fee-lead"><strong>n-dexed keeps ${NETWORK_FEE_PERCENT}% of the proceeds of every transaction on the network as its service fee.</strong> A transaction is a request served on the network and the amount paid for it. Of each amount paid, n-dexed keeps ${NETWORK_FEE_PERCENT}%, and the owner of the machine that served the request gets ${OWNER_SHARE_PERCENT}%.</p>
<dl class="fee-split" aria-label="An example">
<div><dt>A request costs</dt><dd>${FEE_EXAMPLE.paid}</dd></div>
<div><dt>The machine's owner gets</dt><dd>${FEE_EXAMPLE.owner} <span>${OWNER_SHARE_PERCENT}%</span></dd></div>
<div><dt>n-dexed keeps</dt><dd>${FEE_EXAMPLE.fee} <span>${NETWORK_FEE_PERCENT}%</span></dd></div>
</dl>
<p>The fee is the same for every request, whatever the model, its tier or the machine that serves it. If an amount is refunded or a payment is reversed, the owner's share and n-dexed's fee for it are reversed as well.</p>
<p>We may change the fee by changing these terms, with at least 30 days' notice. A new fee applies only to requests served after it takes effect.</p>`,
  },
  {
    id: 'machines',
    title: 'Machine owners',
    body: `<p>If you enroll a machine:</p>
<ul>
<li><strong>It must be yours to enroll.</strong> Enroll only machines you own or are allowed to use this way. You're responsible for the machine, its power and its internet connection, and for following the terms of your internet provider, landlord or employer.</li>
<li><strong>Serve only models you may serve.</strong> Run models whose licenses allow you to serve them to others, and follow those licenses. Publish your machine's models accurately, with their real names and sizes.</li>
<li><strong>Keep requests private.</strong> Requests may contain personal or confidential information. Use each request and its response only to serve it. Don't keep, read, share or use them for anything else, including training models.</li>
<li><strong>Report honestly.</strong> Don't change the software to alter token counts, pass one model off as another, or otherwise misrepresent the work your machine does.</li>
</ul>
<p>You earn ${OWNER_SHARE_PERCENT}% of what customers pay for the requests your machines serve, as described under <a href="#fee">n-dexed's fee</a>. ${payoutTerms(o.payouts)} We may hold back earnings from requests that we reasonably believe were fraudulent, misreported or served in breach of these terms.</p>
<p>n-dexed doesn't promise any number of requests or any amount of earnings. You take part as an independent party, not as an employee, partner or agent of n-dexed.</p>
<p>You can stop serving at any time. <code>n-dexed cloud deregister</code> removes a machine from the network and revokes the network's certificate for it.</p>`,
  },
  {
    id: 'content',
    title: 'Requests and content',
    body: `<p>You keep whatever rights you have in the prompts you send and the responses you receive ("your content"). You allow n-dexed, and the owner of the machine that serves a request, to process your content only as needed to serve that request.</p>
<p><strong>Requests are processed on machines that other people own and run.</strong> These terms require machine owners to keep requests private, but n-dexed can't see or control what happens on their machines. Don't send information you aren't comfortable having processed this way, or that law or a contract requires you to keep on systems you control.</p>
<p>n-dexed passes requests and responses through without storing them. For each request, it records the model, the token counts, the timing and outcome, the machine that served it and the API key used. Those records are deleted after ${o.recordDays} days; totals by hour and by day are kept longer.</p>
<p>Responses are generated by language models. They can be wrong, incomplete, biased or offensive. Check them before you rely on them, and don't let them alone decide anything that affects people's health, safety, rights or money.</p>`,
  },
  {
    id: 'use',
    title: 'Acceptable use',
    body: `<p>Don't use the service to:</p>
<ul>
<li>break the law, or infringe anyone's rights, including their privacy and intellectual property;</li>
<li>create or share content that sexually exploits children, or content meant to harass, threaten, defraud or deceive people;</li>
<li>build malware, or attack, probe or overload any system, including the network and the machines on it;</li>
<li>reach machines, accounts or data that aren't yours, or get around the service's access controls, certificate checks or limits;</li>
<li>break the license of a model you send requests to or serve.</li>
</ul>`,
  },
  {
    id: 'software',
    title: 'The software',
    body: `<p>If the n-dexed software you download comes with its own license, that license governs it. Otherwise, n-dexed gives you a personal, non-exclusive, non-transferable and revocable license to install and run the software to take part in the network. Open-source parts of the software are covered by their own licenses.</p>`,
  },
  {
    id: 'ending',
    title: 'Suspension and ending',
    body: `<p>You can stop using the service at any time: revoke your API keys and remove your machines.</p>
<p>We may suspend or end your access, including your account, keys and machines, if you break these terms, if we need to in order to protect the network, its users or anyone else, or if the law requires it. We'll tell you why when we can. We may also stop offering the service; where we can, we'll give reasonable notice first.</p>
<p>When your access ends, amounts you owe and earnings you're due stay owed, subject to <a href="#machines">Machine owners</a>. The sections on n-dexed's fee, requests and content, disclaimers, liability, indemnity and general terms continue to apply.</p>`,
  },
  {
    id: 'disclaimers',
    title: 'Disclaimers',
    body: `<p><strong>The service is provided "as is" and "as available", without warranties of any kind, whether express, implied or statutory, including warranties of merchantability, fitness for a particular purpose, title and non-infringement.</strong> n-dexed doesn't promise that the service will be uninterrupted, secure or free of errors, that a machine will be available to serve any request, or that any response will be accurate.</p>
<p>Machines on the network are run by independent owners. n-dexed isn't responsible for what they do or for the models they run.</p>`,
  },
  {
    id: 'liability',
    title: 'Limitation of liability',
    body: `<p><strong>To the fullest extent the law allows, n-dexed will not be liable for any indirect, incidental, special, consequential or punitive damages, or for lost profits, revenue, data or goodwill, arising from or related to the service or these terms, even if it was told they were possible. n-dexed's total liability for all claims related to the service or these terms is limited to the greater of the amounts you paid n-dexed in the 12 months before the claim arose and $100.</strong></p>
<p>Some places don't allow these limits. Where they don't, they apply as far as the law allows.</p>`,
  },
  {
    id: 'indemnity',
    title: 'Indemnity',
    body: `<p>You'll defend n-dexed against any claim by someone else that arises from your content, from a machine you enrolled and what it served, from your breach of these terms, or from your breaking the law or someone else's rights. You'll also pay the losses, damages and reasonable costs, including legal fees, that result from such a claim.</p>`,
  },
  {
    id: 'changes',
    title: 'Changes to these terms',
    body: `<p>We may change these terms. We'll post the new version on this page with a new date. For a significant change, including any change to n-dexed's fee, we'll tell you by email or on the website at least 30 days before it takes effect. If you keep using the service after a change takes effect, you accept the new terms; if you don't accept them, stop using the service.</p>`,
  },
  {
    id: 'general',
    title: 'General',
    body: `<ul>
<li>These terms, with the pages they refer to, such as the Pricing page, are the whole agreement between you and n-dexed about the service.</li>
<li>If part of these terms can't be enforced, the rest still applies.</li>
<li>If we don't enforce part of these terms, we haven't given up the right to.</li>
<li>You may not transfer these terms or your account without our written consent. We may transfer them as part of a merger, an acquisition or a sale of assets.</li>
<li>Neither of us is responsible for a delay or failure caused by events beyond reasonable control, except in paying what is owed.</li>
<li>We send notices to the email address on your account.</li>
</ul>`,
  },
];

export function renderTermsPage(o: TermsPageOptions): string {
  const list = sections(o);
  const day = o.payouts ? PAYOUT_TERMS_UPDATED : TERMS_UPDATED;
  return `${siteHead({ title: 'Terms of Service · n-dexed', description: DESCRIPTION, css: [o.siteCss, o.css] })}
</head>
<body>
${siteHeader(false)}

${keepName(main(list, day, o.payouts))}

${siteFooter(o.year)}
</body>
</html>
`;
}

const main = (list: Section[], day: string, payouts: PayoutConfig | null) => `<main id="main">
<section class="hero terms-hero">
<div class="wrap narrow">
<p class="kicker">Legal</p>
<h1>Terms of Service</h1>
<p class="lede">The agreement between you and n-dexed for using the n-dexed network: as a customer sending requests, as the owner of a machine that serves them, or both.</p>
<p class="updated">Last updated <time datetime="${day}">${longDate(day)}</time></p>
</div>
</section>

<div class="wrap terms-layout">
<nav class="terms-toc" aria-labelledby="toc-title">
<h2 id="toc-title">Contents</h2>
<ol>
${list.map((s, i) => `<li><a href="#${s.id}">${i + 1}. ${s.title}</a></li>`).join('\n')}
</ol>
</nav>

<div class="terms-text">
<section class="terms-summary" aria-labelledby="summary-title">
<h2 id="summary-title">The short version</h2>
<p>A summary to help you read the terms. It doesn't replace them.</p>
<ul>
<li>Customers pay for each request by the tokens it uses, at the prices on the <a href="/pricing">Pricing</a> page.</li>
<li><strong>n-dexed keeps ${NETWORK_FEE_PERCENT}% of every amount paid on the network.</strong> The owner of the machine that served the request gets the other ${OWNER_SHARE_PERCENT}%.</li>
<li>Requests run on machines that other people own. They must keep requests private, but don't send anything you couldn't let them process.</li>
<li>Machine owners serve only models they're allowed to, report tokens honestly, and can leave at any time.</li>${
      payouts
        ? `\n<li>Machine owners are paid once a month through Stripe, once they're owed at least $${payouts.minimumUsd}, for earnings at least ${payouts.holdDays} ${payouts.holdDays === 1 ? 'day' : 'days'} old.</li>`
        : ''
    }
<li>n-dexed is in early access. It's provided as is, and its liability is limited.</li>
</ul>
</section>

${list
  .map(
    (s, i) => `<section class="terms-section${s.className ? ` ${s.className}` : ''}" id="${s.id}" aria-labelledby="${s.id}-title">
<h2 id="${s.id}-title"><span class="n">${i + 1}.</span> ${s.title}</h2>
${s.body}
</section>`,
  )
  .join('\n\n')}
</div>
</div>
</main>`;
