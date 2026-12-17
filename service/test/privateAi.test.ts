// The page for companies at /private-ai: served like the rest of the website,
// it offers private AI on a company's own computers, says that prompts,
// answers and files stay inside the company, states the plan's starting price,
// and ends with the form companies write to (sent by test/contact.test.ts).

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONTACT_COMPANY_MAX_LENGTH, CONTACT_MAX_MACHINES, CONTACT_MESSAGE_MAX_LENGTH, CONTACT_NAME_MAX_LENGTH } from '../src/routes/contact.js';
import { EXAMPLE_MACHINES, PRICE_PER_MACHINE } from '../src/web/private-ai/page.js';
import { FORM_CHECK_JS, TRAP_FIELD } from '../src/web/shared.js';
import { type Harness, startHarness } from './support/harness.js';

const BROWSER = { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' };
/** The words of a page, without its tags or the spans that keep the name together. */
const words = (html: string) =>
  html.replaceAll('<span class="nd">n-dexed</span>', 'n-dexed').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

let h: Harness;
let page: string;
beforeAll(async () => {
  h = await startHarness();
  page = await (await fetch(`${h.base}/private-ai`)).text();
});
afterAll(async () => {
  await h.close();
});

describe('the /private-ai page', () => {
  it('is served under the strict policy, with the website stylesheet, and its own stylesheet and script', async () => {
    const res = await fetch(`${h.base}/private-ai`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/html/);
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
    await res.arrayBuffer();
    expect(page).toMatch(/<title>Private AI for companies · n-dexed<\/title>/);
    // Only its own script, and no inline styles or handlers the policy would block.
    expect(page).not.toMatch(/<script(?! src="\/static\/private-ai\.js\?v=\w+" defer><\/script>)|<style|style="| on[a-z]+="/);
    const assets = [...page.matchAll(/(?:href|src)="(\/static\/[\w-]+\.(?:css|js)\?v=\w+)"/g)].map((m) => m[1]!);
    expect(assets).toEqual([
      expect.stringMatching(/^\/static\/site\.css\?/),
      expect.stringMatching(/^\/static\/private-ai\.css\?/),
      expect.stringMatching(/^\/static\/private-ai\.js\?/),
    ]);
    for (const asset of assets) {
      const file = await fetch(h.base + asset);
      expect(file.status, asset).toBe(200);
      expect(file.headers.get('content-type'), asset).toMatch(asset.includes('.js') ? /^text\/javascript/ : /^text\/css/);
      if (asset.includes('.js')) {
        const js = await file.text();
        expect(js).toContain('fetch("/v1/contact"');
        // With a form token, and the trap (test/forms.test.ts).
        expect(js).toContain(FORM_CHECK_JS);
        expect(js).toContain('JSON.stringify({ ...body, ...(await formCheck(form)) })');
      }
      else await file.arrayBuffer();
    }
    expect((await fetch(`${h.base}/private-ai/`, { redirect: 'manual' })).headers.get('location')).toBe('/private-ai');
  });

  it('says the data stays inside the company, and the one thing n-dexed receives', () => {
    const text = words(page);
    expect(text).toContain('Your data never leaves your company');
    expect(text).toContain('every prompt, answer and file stays inside your company');
    expect(text).toContain('To n-dexed: how many machines are enrolled, for billing. Nothing else.');
    expect(text).toContain('The router sends n-dexed one thing: how many machines are enrolled');
    expect(text).toContain('It never passes through n-dexed.');
  });

  it('states the starting price per machine, and works the example out from it', () => {
    expect(PRICE_PER_MACHINE).toBe(100);
    const text = words(page);
    expect(text).toContain('From $100 per machine per month.');
    expect(text).toContain('Pricing starts at $100 per machine per month.');
    expect(page).toMatch(/<p class="plan-price"><span>From<\/span> <strong>\$100<\/strong> <span>per machine, per month<\/span><\/p>/);
    expect(text).toContain(`an office of ${EXAMPLE_MACHINES} enrolled computers starts at $2,500 a month`);
    expect(text).toContain('No charge per token');
  });

  it('leads every "Talk to us" to the contact form, and gives no email address', () => {
    const talk = [...page.matchAll(/<a [^>]*href="([^"]+)"[^>]*>(?:Talk to us|Tell us about your team)/g)].map((m) => m[1]);
    expect(talk).toEqual(['#contact', '#contact', '#contact']);
    expect(page).not.toMatch(/mailto:|@n-dexed/);
    const form = page.match(/<form class="contact-form" id="contact-form"[\s\S]*?<\/form>/)?.[0] ?? '';
    expect(page.indexOf(form)).toBeGreaterThan(page.indexOf('<section id="contact"'));
    // The browser checks the fields against the limits the API applies.
    const field = (name: string) => form.match(new RegExp(`<(?:input|textarea) id="contact-${name}" name="${name}"[^>]*>`))?.[0] ?? '';
    expect(field('name')).toContain(`required maxlength="${CONTACT_NAME_MAX_LENGTH}"`);
    expect(field('email')).toMatch(/type="email" autocomplete="email" required maxlength="254"/);
    expect(field('company')).toContain(`required maxlength="${CONTACT_COMPANY_MAX_LENGTH}"`);
    expect(field('machines')).toContain(`min="1" max="${CONTACT_MAX_MACHINES}" step="1"`);
    expect(field('machines')).not.toContain('required');
    expect(field('message')).toContain(`maxlength="${CONTACT_MESSAGE_MAX_LENGTH}"`);
    for (const name of ['name', 'email', 'company', 'machines', 'message']) expect(form, name).toContain(`<label for="contact-${name}">`);
    expect(form).toContain('<p class="form-error" id="contact-error" role="alert"></p>');
    expect(form).toContain(TRAP_FIELD);
    expect(page).toContain('<div class="contact-done" id="contact-done" hidden>');
  });

  it('links only to places that exist', async () => {
    const ids = new Set([...page.matchAll(/\sid="([\w-]+)"/g)].map((m) => m[1]));
    const anchors = [...page.matchAll(/href="#([\w-]+)"/g)].map((m) => m[1]!);
    expect(anchors).toEqual(expect.arrayContaining(['main', 'privacy', 'contact']));
    for (const anchor of anchors) expect(ids, `#${anchor}`).toContain(anchor);
    const paths = new Set([...page.matchAll(/href="(\/[\w-]*)"/g)].map((m) => m[1]!));
    for (const path of paths) {
      const res = await fetch(h.base + path, { headers: BROWSER });
      expect(res.status, path).toBe(200);
      await res.arrayBuffer();
    }
  });

  it('is linked from the header and footer of every page of the website, and from the pricing page', async () => {
    const header = (html: string) => html.match(/<header class="nav">[\s\S]*?<\/header>/)![0];
    const footer = (html: string) => html.match(/<footer[\s\S]*?<\/footer>/)![0];
    for (const path of ['/', '/pricing', '/models', '/downloads', '/terms', '/private-ai']) {
      const html = await (await fetch(h.base + path, { headers: BROWSER })).text();
      expect(header(html), path).toContain('<a href="/private-ai">Private AI</a>');
      expect(footer(html), path).toContain('<a href="/private-ai">Private AI</a>');
    }
    const pricing = await (await fetch(`${h.base}/pricing`)).text();
    expect(words(pricing)).toContain('Private AI starts at $100 per machine per month.');
  });
});
