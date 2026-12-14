// The pricing page at /pricing, in the website's style: what requests cost,
// by the size of the model that serves them, and the Claude price each tier is
// set against. The figures come from pricing/rates.ts. It has no script.

import { ANTHROPIC_PRICING, DISCOUNT_PERCENT, TIERS, type Tier, dollars, requestCost } from '../../pricing/rates.js';
import { PRICE_PER_MACHINE } from '../private-ai/page.js';
import { esc } from '../shared.js';
import { siteFooter, siteHead, siteHeader } from '../site/page.js';

export interface PricingPageOptions {
  /** URLs of the website's stylesheet and this page's own. */
  siteCss: string;
  css: string;
  year: number;
}

const DESCRIPTION = `n-dexed pricing: pay per token for requests to open models on the n-dexed network, ${DISCOUNT_PERCENT}% below the matching Claude model.`;

/** "December 12, 2026". */
const longDate = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** The example request: a 2,000-token prompt and a 500-token answer. */
export const EXAMPLE = { input: 2_000, output: 500 };

const card = (t: Tier) => `<article class="tier" id="${t.id}">
<h3>${esc(t.name)}</h3>
<p class="tier-size">${esc(t.size)}</p>
<dl class="rates">
<div><dt>Input</dt><dd><strong>${dollars(t.input)}</strong> <span>per 1M tokens</span></dd></div>
<div><dt>Output</dt><dd><strong>${dollars(t.output)}</strong> <span>per 1M tokens</span></dd></div>
</dl>
<p class="vs"><span class="off">${DISCOUNT_PERCENT}% below ${esc(t.benchmark.model)}</span> Anthropic charges ${dollars(t.benchmark.input)} input and ${dollars(t.benchmark.output)} output${t.benchmark.note ? `, ${esc(t.benchmark.note)}` : ''}.</p>
</article>`;

export function renderPricingPage(o: PricingPageOptions): string {
  const small = TIERS[0]!;
  const input = (EXAMPLE.input * small.input) / 1_000_000;
  const output = (EXAMPLE.output * small.output) / 1_000_000;
  return `${siteHead({ title: 'Pricing · n-dexed', description: DESCRIPTION, css: [o.siteCss, o.css] })}
</head>
<body>
${siteHeader(false)}

<main id="main">
<section class="hero price-hero">
<div class="wrap narrow">
<p class="kicker">Pricing</p>
<h1>Pay by the token, for less</h1>
<p class="lede">Send requests to open models running on machines across the n-dexed network, through one OpenAI-compatible API. You pay for the tokens each request uses, and every tier costs ${DISCOUNT_PERCENT}% less than the Claude model of its class.</p>
</div>
</section>

<section class="section price-tiers" aria-labelledby="tiers-title">
<div class="wrap">
<h2 class="sr" id="tiers-title">Prices by model size</h2>
<div class="tiers">
${TIERS.map(card).join('\n')}
</div>
<p class="tiers-note">Prices are in US dollars per million tokens. Input tokens are the prompt; output tokens are what the model writes.</p>
<p class="tiers-note">Running AI for your company on its own computers? <a href="/private-ai">Private AI</a> starts at $${PRICE_PER_MACHINE} per machine per month.</p>
</div>
</section>

<section class="section alt" id="details">
<div class="wrap">
<div class="section-head">
<p class="kicker">How it adds up</p>
<h2>Every request, to the token</h2>
<p>The API records the tokens of every request, as the machine that served it reports them, so you can see what each request used in <a href="/docs#getAccountUsage">your usage</a>.</p>
</div>
<div class="facts-list">
<article>
<h3>A model's tier is its size</h3>
<p>The tier follows the model's parameter count, as its maker publishes it. A model of exactly 8B parameters is Small; one just over is Medium.</p>
</article>
<article>
<h3>An example</h3>
<p>A request to a Small model with a ${EXAMPLE.input.toLocaleString('en-US')}-token prompt and a ${EXAMPLE.output}-token answer costs <strong>${dollars(requestCost(small, EXAMPLE.input, EXAMPLE.output))}</strong>: ${dollars(input)} for the prompt and ${dollars(output)} for the answer.</p>
</article>
<article>
<h3>Set against Claude</h3>
<p>Each tier is ${DISCOUNT_PERCENT}% below Anthropic's standard API price for the Claude model shown, as published on <a href="${esc(ANTHROPIC_PRICING.url)}" rel="noopener">Anthropic's pricing page</a> on ${longDate(ANTHROPIC_PRICING.checked)}. n-dexed runs open models; it does not serve Claude and is not affiliated with Anthropic.</p>
</article>
</div>
</div>
</section>

<section class="section price-end">
<div class="wrap narrow">
<h2>Start sending requests</h2>
<p class="lede">Create an account, make an API key, and point any OpenAI SDK at n-dexed.</p>
<div class="cta">
<a class="btn btn-primary" href="/signup">Create an account</a>
<a class="btn btn-ghost" href="/docs#quick-start">Read the quick start</a>
</div>
</div>
</section>
</main>

${siteFooter(o.year)}
</body>
</html>
`;
}
