// The pricing page at /pricing: each tier exactly 10% below the Claude price
// it is set against, the tier a model of a given size falls in, and the page
// that shows them.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANTHROPIC_PRICING, DISCOUNT_PERCENT, TIERS, discounted, dollars, requestCost, tierFor } from '../src/pricing/rates.js';
import { EXAMPLE, renderPricingPage } from '../src/web/pricing/page.js';
import { type Harness, startHarness } from './support/harness.js';

describe('pricing tiers', () => {
  it("are 10% below Anthropic's standard prices, exactly", () => {
    expect(DISCOUNT_PERCENT).toBe(10);
    const table = TIERS.map((t) => [t.name, t.benchmark.model, dollars(t.benchmark.input), dollars(t.benchmark.output), dollars(t.input), dollars(t.output)]);
    // Anthropic's prices as checked on its pricing page; change them only from there, with ANTHROPIC_PRICING.checked.
    expect(table).toEqual([
      ['Small', 'Claude Haiku 5.5', '$0.10', '$0.50', '$0.09', '$0.45'],
      ['Medium', 'Claude Sonnet 5.5', '$2.00', '$10.00', '$1.80', '$9.00'],
      ['Large', 'Claude Opus 5.5', '$4.00', '$20.00', '$3.60', '$18.00'],
      ['Frontier', 'Claude Fable 5.2', '$8.00', '$40.00', '$7.20', '$36.00'],
    ]);
    for (const t of TIERS) {
      expect(t.input * 100).toBe(t.benchmark.input * 90);
      expect(t.output * 100).toBe(t.benchmark.output * 90);
    }
    expect(ANTHROPIC_PRICING.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // A price whose discount is not a whole number of micros is refused rather than rounded.
    expect(() => discounted(1)).toThrow(/whole number/);
  });

  it('put a model in the tier of its size, the limits included in the lower tier', () => {
    const tiers = [0.5, 1, 8, 8.1, 32, 40, 70, 200, 201, 671].map((b) => [b, tierFor(b).id]);
    expect(tiers).toEqual([
      [0.5, 'small'], [1, 'small'], [8, 'small'], [8.1, 'medium'], [32, 'medium'],
      [40, 'medium'], [70, 'large'], [200, 'large'], [201, 'frontier'], [671, 'frontier'],
    ]);
  });

  it('price requests to the token, and write dollars without losing digits', () => {
    expect(requestCost(TIERS[0]!, EXAMPLE.input, EXAMPLE.output)).toBe(405);
    expect(dollars(405)).toBe('$0.000405');
    expect(dollars(90_000)).toBe('$0.09');
    expect(dollars(18_000_000)).toBe('$18.00');
    expect(dollars(1_234_560_000)).toBe('$1,234.56');
    expect(dollars(0)).toBe('$0.00');
    expect(() => dollars(0.5)).toThrow();
  });
});

describe('the /pricing page', () => {
  let h: Harness;
  let page: string;
  beforeAll(async () => {
    h = await startHarness();
    page = await (await fetch(`${h.base}/pricing`)).text();
  });
  afterAll(async () => {
    await h.close();
  });

  it('is served under the strict policy, with the website stylesheet and its own, and no script', async () => {
    const res = await fetch(`${h.base}/pricing`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/html/);
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(page).not.toMatch(/<script|<style|style="| on[a-z]+="/);
    const assets = [...page.matchAll(/(?:href|src)="(\/static\/[\w-]+\.(?:css|js)\?v=\w+)"/g)].map((m) => m[1]!);
    expect(assets).toEqual([expect.stringMatching(/^\/static\/site\.css\?/), expect.stringMatching(/^\/static\/pricing\.css\?/)]);
    for (const asset of assets) expect((await fetch(h.base + asset)).status).toBe(200);
    expect((await fetch(`${h.base}/pricing/`, { redirect: 'manual' })).headers.get('location')).toBe('/pricing');
  });

  it("shows every tier's prices beside the Claude price it is set against", () => {
    for (const t of TIERS) {
      const card = page.match(new RegExp(`<article class="tier" id="${t.id}">[\\s\\S]*?</article>`))?.[0] ?? '';
      expect(card, t.id).toContain(`<h3>${t.name}</h3>`);
      expect(card, t.id).toContain(t.size);
      expect(card, t.id).toContain(`<strong>${dollars(t.input)}</strong>`);
      expect(card, t.id).toContain(`<strong>${dollars(t.output)}</strong>`);
      expect(card, t.id).toContain(`10% below ${t.benchmark.model}`);
      expect(card, t.id).toContain(`Anthropic charges ${dollars(t.benchmark.input)} input and ${dollars(t.benchmark.output)} output`);
    }
    expect(page).toContain('for prompts up to 100,000 tokens');
    expect(page).toContain('costs <strong>$0.000405</strong>: $0.00018 for the prompt and $0.000225 for the answer');
  });

  it('says requests to the network are paid from credit, naming only the ways to pay that are set up', () => {
    // The test server has no payments set up, so the page names no way to pay.
    expect(page).toContain('<h3>Paid from prepaid credit</h3>');
    expect(page).toContain('Add credit on your <a href="/billing">Billing</a> page, from $5.');
    expect(page).toContain('Requests your own machines serve cost nothing.');
    const render = (card: boolean, bitcoin: boolean) => renderPricingPage({ siteCss: '/a.css', css: '/b.css', year: 2026, payments: { card, bitcoin } });
    expect(render(true, true)).toContain('Add credit by card or with Bitcoin on your');
    expect(render(true, false)).toContain('Add credit by card on your');
    expect(render(false, true)).toContain('Add credit with Bitcoin on your');
  });

  it('says where the Claude prices come from, and that n-dexed does not serve Claude', () => {
    expect(page).toContain(`href="${ANTHROPIC_PRICING.url}" rel="noopener"`);
    expect(page).toContain('on December 12, 2026');
    expect(page).toContain('it does not serve Claude and is not affiliated with Anthropic');
  });

  it('is linked from the website and listed in the service information', async () => {
    const home = await (await fetch(`${h.base}/`, { headers: { accept: 'text/html' } })).text();
    expect(home).toContain('<a href="/pricing">Pricing</a>');
    const header = (html: string) => html.match(/<header class="nav">[\s\S]*?<\/header>/)![0];
    expect(header(page)).toBe(header(await (await fetch(`${h.base}/downloads`)).text()));
    expect(page.match(/<footer[\s\S]*?<\/footer>/)![0]).toContain('<a href="/pricing">Pricing</a>');
    expect((await h.call('GET', '/')).body.pricing).toBe('/pricing');
    // Its links into the docs lead somewhere.
    const docs = await (await fetch(`${h.base}/docs`)).text();
    for (const [, anchor] of page.matchAll(/href="\/docs#([\w-]+)"/g)) expect(docs, anchor).toContain(`id="${anchor}"`);
    expect([...page.matchAll(/href="\/docs#/g)]).toHaveLength(2);
  });
});
