// The website at /: browsers get the page, under the same strict policy as
// the other pages; programs still get the service information as JSON.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prefersHtml } from '../src/routes/site.js';
import { type Harness, startHarness } from './support/harness.js';

const CHROME = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7';
const FIREFOX = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

let h: Harness;
let page: Response;
let html: string;

beforeAll(async () => {
  h = await startHarness({ publicUrl: 'https://api.example.test' });
  page = await fetch(`${h.base}/`, { headers: { accept: CHROME } });
  html = await page.text();
});
afterAll(async () => {
  await h.close();
});

describe('the website', () => {
  it('is what a browser gets at /, under a strict content security policy', async () => {
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toMatch(/^text\/html/);
    expect(page.headers.get('vary')).toMatch(/accept/i);
    const csp = page.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(page.headers.get('x-content-type-options')).toBe('nosniff');
    expect(html).toMatch(/<title>[^<]*paid by the token[^<]*<\/title>/i);
    // No script at all, and no inline styles or handlers the policy would block.
    expect(html).not.toMatch(/<script|<style| style="| on[a-z]+="/);

    const css = html.match(/<link rel="stylesheet" href="(\/static\/site\.css\?v=\w+)">/)?.[1];
    expect(css).toBeTruthy();
    const res = await fetch(h.base + css);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/css/);
    expect(res.headers.get('cache-control')).toContain('max-age');
    expect(res.headers.get('content-security-policy')).toBe(csp);
    await res.arrayBuffer(); // read it, or the open response keeps the server from closing
  });

  it('gives every page the same tab icon, and the account pages the same mark', async () => {
    const tag = (page: string) => page.match(/<link rel="icon" href="([^"]+)">/)?.[1];
    const icon = tag(html);
    expect(icon).toMatch(/^data:image\/svg\+xml,/);
    const mark = html.match(/<svg class="mark"[\s\S]*?<\/svg>/)?.[0];
    expect(mark).toBeTruthy();
    const account = ['/signup', '/login', '/account', '/machines', '/api-keys', '/earnings', '/verify-email', '/reset-password'];
    for (const path of [...account, '/docs', '/downloads', '/models', '/pricing', '/private-ai', '/terms']) {
      const page = await (await fetch(h.base + path, { headers: { accept: CHROME } })).text();
      expect(tag(page), path).toBe(icon);
      // The mark and name lead back to the website.
      if (account.includes(path)) expect(page, path).toContain(`<a class="brand" href="/">${mark}<span>n-dexed cloud</span></a>`);
    }
  });

  it('leaves programs the JSON service information', async () => {
    for (const accept of [undefined, '*/*', 'application/json', 'application/json, text/html;q=0.5']) {
      const res = await h.call('GET', '/', accept ? { headers: { accept } } : {});
      expect(res.status, accept).toBe(200);
      expect(res.headers.get('content-type'), accept).toMatch(/^application\/json/);
      expect(res.headers.get('vary'), accept).toMatch(/accept/i);
      expect(res.body.signup, accept).toBe('/signup');
    }
  });

  it('tells browsers from programs by their Accept header', () => {
    expect(prefersHtml(CHROME)).toBe(true);
    expect(prefersHtml(FIREFOX)).toBe(true);
    expect(prefersHtml('text/html')).toBe(true);
    expect(prefersHtml(undefined)).toBe(false);
    expect(prefersHtml('')).toBe(false);
    expect(prefersHtml('*/*')).toBe(false);
    expect(prefersHtml('application/json')).toBe(false);
    expect(prefersHtml('text/html;q=0')).toBe(false);
    expect(prefersHtml('application/json, text/html;q=0.5')).toBe(false);
  });

  it('links only to places that exist', async () => {
    const ids = new Set([...html.matchAll(/\sid="([\w-]+)"/g)].map((m) => m[1]));
    const anchors = [...html.matchAll(/href="#([\w-]+)"/g)].map((m) => m[1]!);
    expect(anchors.length).toBeGreaterThan(4);
    for (const anchor of anchors) expect(ids, `#${anchor}`).toContain(anchor);

    const paths = new Set([...html.matchAll(/href="(\/[\w-]*)"/g)].map((m) => m[1]!));
    expect([...paths]).toEqual(expect.arrayContaining(['/signup', '/login', '/docs']));
    for (const path of paths) {
      const res = await fetch(h.base + path, { headers: { accept: CHROME } });
      expect(res.status, path).toBe(200);
      expect(res.headers.get('content-type'), path).toMatch(/^text\/html/);
      await res.arrayBuffer();
    }
  });

  it("shows this deployment's API address in its code sample", () => {
    expect(html).toContain('base_url="https://api.example.test/v1"');
  });

  // When the website has its own name (example.test), the sample still shows the API's.
  it('shows the API address in its code sample when people use another one', async () => {
    const site = await startHarness({ publicUrl: 'https://example.test', apiUrl: 'https://api.example.test' });
    try {
      const home = await (await fetch(`${site.base}/`, { headers: { accept: CHROME } })).text();
      expect(home).toContain('base_url="https://api.example.test/v1"');
      expect(home).not.toContain('base_url="https://example.test/v1"');
    } finally {
      await site.close();
    }
  });

  // Payouts have not begun, so the page shows token counts, never amounts: only
  // the owner's share of what customers pay, as the terms of service set it.
  it('quotes no prices or earnings, only the share of each payment', () => {
    const text = html.replaceAll('<span class="nd">n-dexed</span>', 'n-dexed').replace(/<[^>]+>/g, ' ');
    expect(text).not.toMatch(/[$€£¥]\s?\d|\d\s?(usd|dollars?|cents?)\b/i);
    expect(text).toContain('you get 95% of what customers pay for each request your machines serve, and n-dexed keeps 5% as its fee');
    expect(text).toContain('when and how payouts are made will be published before they begin');
  });

  // The section describes the sandbox that n-dexed serve runs in. It claims
  // only what that sandbox enforces wherever it runs: files, programs, the
  // check before serving.
  it('says, near the top, how the server is sealed off from the rest of the computer', () => {
    const text = html
      .replaceAll('<span class="nd">n-dexed</span>', 'n-dexed')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ');
    expect(html).toContain('<a class="nav-home" href="#privacy">Privacy</a>');
    expect(html.indexOf('id="privacy"')).toBeLessThan(html.indexOf('id="how"'));
    expect(text).toContain('works inside a sandbox that your operating system enforces');
    expect(text).toContain("It can't open, read, list or change any other file");
    expect(text).toContain("If the sandbox isn't in place, it doesn't serve.");
    // Only where the sandbox exists: Windows has none yet.
    expect(text).toContain('On macOS and Linux, the n-dexed server');
    expect(text).toContain('Windows has no sandbox for the server yet');
    expect(text).toContain('Can n-dexed see my files?');
    expect(text).not.toMatch(/virtual machine|\bVM\b|encrypt(ed|s) your/i);
  });
});
