// The terms of service at /terms: n-dexed's 5% fee and the owner's 95%, the
// page's contents and sections, and the links to it from the footer, the
// home page's FAQ and the sign-up form.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NETWORK_FEE_PERCENT, OWNER_SHARE_PERCENT } from '../src/pricing/rates.js';
import { keepName } from '../src/web/shared.js';
import { FEE_EXAMPLE, TERMS_UPDATED } from '../src/web/terms/page.js';
import { type Harness, startHarness } from './support/harness.js';

const asBrowser = { headers: { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } };

describe("n-dexed's fee", () => {
  it('is 5% of every amount paid, and the owner gets the rest', () => {
    expect(NETWORK_FEE_PERCENT).toBe(5);
    expect(OWNER_SHARE_PERCENT).toBe(95);
    expect(FEE_EXAMPLE).toEqual({ paid: '$1.00', owner: '$0.95', fee: '$0.05' });
  });
});

describe('the /terms page', () => {
  let h: Harness;
  let res: Response;
  let raw: string;
  let page: string;
  beforeAll(async () => {
    h = await startHarness();
    res = await fetch(`${h.base}/terms`, asBrowser);
    // The name is wrapped to keep it on one line; the checks read past that.
    raw = await res.text();
    page = raw.replaceAll('<span class="nd">n-dexed</span>', 'n-dexed');
  });
  afterAll(async () => {
    await h.close();
  });

  it('is served under the strict policy, with the website stylesheet and its own, and no script', () => {
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/html/);
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(page).not.toMatch(/<script/i);
    expect(page).toMatch(/<link rel="stylesheet" href="\/static\/site\.css\?v=[\w-]+">/);
    const css = /<link rel="stylesheet" href="(\/static\/terms\.css\?v=[\w-]+)">/.exec(page)?.[1];
    expect(css).toBeTruthy();
    expect(page).toContain('<title>Terms of Service · n-dexed</title>');
    expect(page).toContain('<h1>Terms of Service</h1>');
    expect(page).toContain(`Last updated <time datetime="${TERMS_UPDATED}">December 12, 2026</time>`);
  });

  it("states n-dexed's 5% of every transaction and the owner's 95%, with an example", () => {
    expect(page).toContain('<strong>n-dexed keeps 5% of the proceeds of every transaction on the network as its service fee.</strong>');
    expect(page).toContain('Of each amount paid, n-dexed keeps 5%, and the owner of the machine that served the request gets 95%.');
    expect(page).toMatch(/<dt>A request costs<\/dt><dd>\$1\.00<\/dd>/);
    expect(page).toMatch(/<dt>The machine's owner gets<\/dt><dd>\$0\.95 <span>95%<\/span><\/dd>/);
    expect(page).toMatch(/<dt>n-dexed keeps<\/dt><dd>\$0\.05 <span>5%<\/span><\/dd>/);
    // The summary says it too, and the machine owners' section points back to it.
    expect(page).toContain('<strong>n-dexed keeps 5% of every amount paid on the network.</strong> The owner of the machine that served the request gets the other 95%.');
    expect(page).toContain('You earn 95% of what customers pay for the requests your machines serve, as described under <a href="#fee">n-dexed\'s fee</a>.');
  });

  it('lists every section in its contents, numbered, and links each to its heading', () => {
    const toc = [...page.matchAll(/<li><a href="#([\w-]+)">(\d+)\. ([^<]+)<\/a><\/li>/g)].map((m) => [m[1], Number(m[2]), m[3]]);
    expect(toc.map(([, n]) => n)).toEqual(toc.map((_, i) => i + 1));
    expect(toc.map(([id]) => id)).toEqual([
      'agreement', 'service', 'account', 'prices', 'fee', 'machines', 'content', 'use',
      'software', 'ending', 'disclaimers', 'liability', 'indemnity', 'changes', 'general',
    ]);
    for (const [id, n, title] of toc) {
      expect(page).toContain(`id="${id}" aria-labelledby="${id}-title">\n<h2 id="${id}-title"><span class="n">${n}.</span> ${title}</h2>`);
    }
    // Every link within the page leads somewhere on it.
    for (const [, target] of page.matchAll(/href="#([\w-]+)"/g)) expect(page).toContain(`id="${target}"`);
  });

  it("says what is recorded about requests, and for how long, from the deployment's settings", () => {
    expect(page).toContain('n-dexed passes requests and responses through without storing them.');
    expect(page).toContain(`Those records are deleted after ${h.config.usageRecordTtlDays} days;`);
  });

  it('is linked from the footer of the website, the FAQ and the sign-up form', async () => {
    for (const path of ['/', '/pricing', '/models', '/terms']) {
      const html = await (await fetch(`${h.base}${path}`, asBrowser)).text();
      expect(html, path).toMatch(/<nav aria-label="Footer">.*<a href="\/terms">Terms<\/a><\/nav>/);
    }
    const home = (await (await fetch(`${h.base}/`, asBrowser)).text()).replaceAll('<span class="nd">n-dexed</span>', 'n-dexed');
    expect(home).toContain('you get 95% of what customers pay for each request your machines serve, and n-dexed keeps 5% as its fee, as the <a href="/terms#fee">terms of service</a> set out.');
    const signup = await (await fetch(`${h.base}/signup`, asBrowser)).text();
    expect(signup).toContain('<p class="agree">By creating an account, you agree to the <a href="/terms">Terms of Service</a>.</p>');
  });

  it('keeps the name on one line in the text, and leaves tags and the head alone', () => {
    expect(raw).toContain('<h2 id="fee-title"><span class="n">5.</span> <span class="nd">n-dexed</span>\'s fee</h2>');
    expect(raw).toContain('<title>Terms of Service · n-dexed</title>');
    expect(raw).toContain('<code><span class="nd">n-dexed</span> cloud deregister</code>');
    expect(keepName('<a href="/n-dexed" title="n-dexed">n-dexed</a>')).toBe('<a href="/n-dexed" title="n-dexed"><span class="nd">n-dexed</span></a>');
  });

  it('is in the service information', async () => {
    const info = (await (await fetch(`${h.base}/`)).json()) as { terms: string };
    expect(info.terms).toBe('/terms');
  });
});
