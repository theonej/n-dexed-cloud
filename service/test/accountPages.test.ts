// The account pages (/signup, /login, /account, /machines, /api-keys,
// /billing, /verify-email, /reset-password): they are served under a strict policy,
// their forms follow the API's rules, their scripts find the elements they
// look up, and the API answers the way those scripts expect.

import vm from 'node:vm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CREDIT_MAX_USD, CREDIT_MIN_USD, CREDIT_SUGGESTED_USD } from '../src/billing/service.js';
import { DOCS_JS } from '../src/docs/assets.js';
import { MACHINE_NAME_MAX_LENGTH } from '../src/machines/service.js';
import { EMAIL_MAX_LENGTH, NAME_MAX_LENGTH, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../src/routes/account.js';
import { TIERS, dollars } from '../src/pricing/rates.js';
import { PAGES, type PageName } from '../src/web/account/pages.js';
import { PAGE_SCRIPTS, SCRIPT_PARTS, SESSION_KEY } from '../src/web/account/scripts.js';
import { FORM_CHECK_JS, TRAP_FIELD } from '../src/web/shared.js';
import { FakeNode } from './support/fakeNode.js';
import { type Harness, eventually, startHarness } from './support/harness.js';
import { sampleNetwork } from './support/network.js';
import { FakePayments } from './support/payments.js';

let h: Harness;
const html = {} as Record<PageName, string>;

beforeAll(async () => {
  h = await startHarness();
  for (const name of PAGES) html[name] = await (await fetch(`${h.base}/${name}`)).text();
});
afterAll(async () => {
  await h.close();
});

/** The opening tag of the element with this id on a page. */
function tag(page: PageName, id: string): string {
  const match = html[page].match(new RegExp(`<[a-z][a-z0-9]* [^>]*\\bid="${id}"[^>]*>`));
  if (!match) throw new Error(`no element with id ${id} on /${page}`);
  return match[0];
}

/** A page's own fields: all but the trap for bots, which people never see. */
const fields = (page: PageName) => html[page].replace(TRAP_FIELD, '');

/** The ids a piece of script looks up with $("…"). */
const lookups = (code: string) => new Set([...code.matchAll(/\$\("([\w-]+)"\)/g)].map((m) => m[1]!));

describe('the account pages', () => {
  it.each(PAGES)('/%s is served without credentials, under a strict content security policy', async (name) => {
    const page = await fetch(`${h.base}/${name}`);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toMatch(/^text\/html/);
    const csp = page.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("form-action 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(page.headers.get('x-content-type-options')).toBe('nosniff');
    expect(page.headers.get('referrer-policy')).toBe('no-referrer');
    expect(html[name]).toMatch(/<title>[^<]+ · n-dexed cloud<\/title>/);
    expect(html[name]).not.toMatch(/<script>|<style|style="| on[a-z]+="/);

    const assets = [...html[name].matchAll(/(?:href|src)="(\/static\/[\w-]+\.(?:css|js)\?v=\w+)"/g)].map((m) => m[1]!);
    expect(assets).toEqual([expect.stringMatching(/^\/static\/account\.css\?/), expect.stringMatching(new RegExp(`^/static/${name}\\.js\\?`))]);
    for (const asset of assets) {
      const res = await fetch(h.base + asset);
      expect(res.status, asset).toBe(200);
      expect(res.headers.get('cache-control')).toContain('max-age');
      expect(res.headers.get('content-security-policy')).toBe(csp);
      if (asset.includes('.js')) {
        const code = await res.text();
        expect(code).toBe(PAGE_SCRIPTS[name]);
        new vm.Script(code); // throws on a syntax error
      }
    }
    expect((await fetch(`${h.base}/${name}/`, { redirect: 'manual' })).headers.get('location')).toBe(`/${name}`);
  });

  it('are listed at the root', async () => {
    const root = await h.call('GET', '/');
    expect(root.body.signup).toBe('/signup');
    expect(root.body.login).toBe('/login');
  });

  it('ask for what the API requires, and let password managers help', () => {
    // Without the script a form must not send the password anywhere, least of all in a URL.
    const forms: [PageName, string][] = [['signup', 'signup'], ['login', 'login'], ['reset-password', 'request-form'], ['reset-password', 'choose-form']];
    for (const [page, id] of forms) {
      expect(tag(page, id), id).not.toContain('action=');
      expect(tag(page, id), id).toContain('method="post"');
    }

    for (const page of ['signup', 'login', 'reset-password'] as const) {
      expect(tag(page, 'email'), page).toContain('type="email"');
      expect(tag(page, 'email'), page).toContain(`maxlength="${EMAIL_MAX_LENGTH}"`);
      expect(tag(page, 'email'), page).toContain('autocomplete="');
    }
    // A new account's address; the address an account is known by.
    expect(tag('signup', 'email')).toContain('autocomplete="email"');
    expect(tag('login', 'email')).toContain('autocomplete="username"');
    expect(tag('reset-password', 'email')).toContain('autocomplete="username"');

    for (const page of ['signup', 'reset-password'] as const) {
      expect(tag(page, 'password'), page).toContain('autocomplete="new-password"');
      expect(tag(page, 'password'), page).toContain(`minlength="${PASSWORD_MIN_LENGTH}"`);
      expect(tag(page, 'password'), page).toContain(`maxlength="${PASSWORD_MAX_LENGTH}"`);
      expect(tag(page, 'confirm'), page).toContain('autocomplete="new-password"');
      expect(html[page], page).toContain(`At least ${PASSWORD_MIN_LENGTH} characters.`);
    }
    expect(tag('login', 'password')).toContain('autocomplete="current-password"');
    expect(tag('login', 'password')).not.toContain('minlength');
    expect(html.login).toContain('href="/reset-password"');

    for (const page of PAGES) {
      for (const [, id] of fields(page).matchAll(/<input id="([\w-]+)"/g)) {
        expect(html[page], `${page} ${id}`).toContain(`<label for="${id}">`);
        expect(tag(page, id!), `${page} ${id}`).toContain(`${id}-error`); // aria-describedby
      }
    }
  });

  it('hide a trap for bots in the forms that create accounts or send email, and send it with a form token', () => {
    expect(TRAP_FIELD).toMatch(/^<div class="trap" aria-hidden="true">.*tabindex="-1" autocomplete="off">/);
    for (const page of PAGES) {
      const form = html[page].match(/<form id="(?:signup|request-form)"[\s\S]*?<\/form>/)?.[0];
      expect(Boolean(form), page).toBe(page === 'signup' || page === 'reset-password');
      if (form) expect(form, page).toContain(TRAP_FIELD);
      if (form) expect(PAGE_SCRIPTS[page], page).toContain(FORM_CHECK_JS);
    }
    expect(SCRIPT_PARTS.common).toContain('"invalid_form_token"');
  });

  it('say how long the emailed links work', () => {
    expect(html.account).toContain(`It works for ${h.config.emailVerificationTtlHours} hours.`);
    expect(html['reset-password']).toContain('It works for 1 hour.');
  });

  it('have every element their scripts look up', () => {
    for (const page of PAGES) {
      const ids = lookups(SCRIPT_PARTS.pages[page]);
      expect(ids.size, page).toBeGreaterThan(2);
      for (const id of ids) tag(page, id);
      // Field errors are found as <field id>-error.
      for (const [, id] of fields(page).matchAll(/<input id="([\w-]+)"/g)) tag(page, `${id}-error`);
      // The shared code's own lookups, on the pages that use it.
      if (SCRIPT_PARTS.pages[page].includes('newPassword(')) for (const id of lookups(SCRIPT_PARTS.common)) tag(page, id);
    }
    expect(lookups(SCRIPT_PARTS.common)).toEqual(new Set(['password-hint']));
    for (const id of ['request', 'sent', 'choose', 'invalid']) tag('reset-password', id);
    // The docs page reads the session from the same place.
    expect(SCRIPT_PARTS.common).toContain(`const SESSION_KEY = "${SESSION_KEY}"`);
    expect(DOCS_JS).toContain(`"${SESSION_KEY}"`);
  });
});

// The scripts rely on these answers: the status, and the fields or codes they read.
describe('what the pages rely on from the API', () => {
  const password = 'a perfectly fine password';
  const script = PAGE_SCRIPTS;

  it('signs up unverified; the account page then shows the address to verify and locks API keys', async () => {
    expect(script.signup).toContain('api("POST", "/v1/auth/signup", { email: email.value, password: password.value, ...(await formCheck(form)) })');
    const email = `page-${Date.now()}@example.com`;
    const res = await h.call('POST', '/v1/auth/signup', { body: { email, password } });
    expect(res.status).toBe(201);
    expect(typeof res.body.session.token).toBe('string');
    const token = res.body.session.token;

    expect(script.account).toContain('api("GET", "/v1/account"');
    const me = await h.call('GET', '/v1/account', { token });
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ email, emailVerified: false, pendingEmail: null });

    const locked = await h.call('POST', '/v1/account/api-keys', { token, body: { name: 'default' } });
    expect(locked.status).toBe(403);
    expect(locked.body.error.code).toBe('email_not_verified');
    expect(script.account).toContain('"email_not_verified"');

    expect(script.account).toContain('api("POST", "/v1/account/verification-email"');
    const resent = await h.call('POST', '/v1/account/verification-email', { token });
    expect(resent.status).toBe(202);
    expect(resent.body.sentTo).toBe(email);

    // The emailed link opens the verify page, which posts the token after "#".
    const link = (await h.inbox(email)).at(-1)!.text.match(/https?:\/\/\S+\/verify-email#[\w-]+/)![0];
    expect((await fetch(h.base + new URL(link).pathname)).status).toBe(200);
    expect(script['verify-email']).toContain('api("POST", "/v1/auth/verify-email", { token })');
    const verified = await h.call('POST', '/v1/auth/verify-email', { body: { token: new URL(link).hash.slice(1) } });
    expect(verified.status).toBe(200);
    expect(verified.body.account).toMatchObject({ email, emailVerified: true });

    // Opened again: refused, and the page then asks the account.
    const again = await h.call('POST', '/v1/auth/verify-email', { body: { token: new URL(link).hash.slice(1) } });
    expect(again.status).toBe(400);
    expect((await h.call('GET', '/v1/account', { token })).body.emailVerified).toBe(true);

    const done = await h.call('POST', '/v1/account/verification-email', { token });
    expect(done.status).toBe(409);
    expect(done.body.error.code).toBe('already_verified');
    expect(script.account).toContain('"already_verified"');

    expect(script.account).toContain('api("POST", "/v1/account/api-keys", { name: "default" }, token)');
    const key = await h.call('POST', '/v1/account/api-keys', { token, body: { name: 'default' } });
    expect(key.status).toBe(201);
    expect(key.body.key).toMatch(/^ndx_/);
    // The key works where the page says it does.
    expect((await h.call('GET', '/v1/models', { token: key.body.key })).status).toBe(200);
  });

  it('says why a sign-up was refused, in a way the page can place on the right field', async () => {
    const { email } = await h.signup();
    const taken = await h.call('POST', '/v1/auth/signup', { body: { email: email.toUpperCase(), password } });
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe('email_taken');
    expect(script.signup).toContain('r.error.code === "email_taken"');

    // Browsers accept some addresses the API does not, such as one without a dot in the domain.
    const invalid = await h.call('POST', '/v1/auth/signup', { body: { email: 'name@localhost', password } });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.message).toMatch(/^email/);

    const short = 'x'.repeat(PASSWORD_MIN_LENGTH - 1);
    const weak = await h.call('POST', '/v1/auth/signup', { body: { email: `short-${Date.now()}@example.com`, password: short } });
    expect(weak.status).toBe(400);
    expect(weak.body.error.message).toMatch(/^password/);
    const enough = 'x'.repeat(PASSWORD_MIN_LENGTH);
    expect((await h.call('POST', '/v1/auth/signup', { body: { email: `enough-${Date.now()}@example.com`, password: enough } })).status).toBe(201);
  });

  it('logs in, and refuses a wrong password with 401', async () => {
    expect(script.login).toContain('api("POST", "/v1/auth/login"');
    const { email, password: right } = await h.signup();
    const wrong = await h.call('POST', '/v1/auth/login', { body: { email, password: `${right}?` } });
    expect(wrong.status).toBe(401);
    expect(script.login).toContain('r.status === 401');
    const unknown = await h.call('POST', '/v1/auth/login', { body: { email: `nobody-${Date.now()}@example.com`, password: right } });
    expect(unknown.status).toBe(401);
    const ok = await h.call('POST', '/v1/auth/login', { body: { email: email.toUpperCase(), password: right } });
    expect(ok.status).toBe(200);
    expect(typeof ok.body.session.token).toBe('string');
  });

  it('resets a password from the emailed link, then signs in', async () => {
    const { email } = await h.signup();
    expect(script['reset-password']).toContain('api("POST", "/v1/auth/password-reset", { email: email.value, ...(await formCheck(form)) })');
    const asked = await h.call('POST', '/v1/auth/password-reset', { body: { email } });
    expect(asked.status).toBe(202);

    const link = (await h.inbox(email)).at(-1)!.text.match(/https?:\/\/\S+\/reset-password#[\w-]+/)![0];
    expect((await fetch(h.base + new URL(link).pathname)).status).toBe(200);
    const token = new URL(link).hash.slice(1);

    // A password the API refuses is placed on the field, and leaves the link usable.
    expect(script['reset-password']).toContain('api("POST", "/v1/auth/password-reset/confirm", { token, password: password.value })');
    const short = await h.call('POST', '/v1/auth/password-reset/confirm', { body: { token, password: 'x' } });
    expect(short.status).toBe(400);
    expect(short.body.error.message).toMatch(/^password/);

    const ok = await h.call('POST', '/v1/auth/password-reset/confirm', { body: { token, password } });
    expect(ok.status).toBe(200);
    expect(typeof ok.body.session.token).toBe('string');
    expect((await h.call('GET', '/v1/account', { token: ok.body.session.token })).status).toBe(200);

    // Used up: the page shows that the link no longer works.
    const reused = await h.call('POST', '/v1/auth/password-reset/confirm', { body: { token, password } });
    expect(reused.status).toBe(400);
    expect(reused.body.error.message).not.toMatch(/^password/);
  });

  it('tells a rate-limited page how long to wait', async () => {
    const limited = await startHarness({ signupsPerHourPerIp: 1 }, { dynamo: h.dynamo, config: h.config });
    try {
      expect((await limited.call('POST', '/v1/auth/signup', { body: { email: `one-${Date.now()}@example.com`, password } })).status).toBe(201);
      const res = await limited.call('POST', '/v1/auth/signup', { body: { email: `two-${Date.now()}@example.com`, password } });
      expect(res.status).toBe(429);
      expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
      expect(SCRIPT_PARTS.common).toContain('res.headers.get("retry-after")');
    } finally {
      await limited.close();
    }
  });

  it('says when an email could not be sent', async () => {
    const { token } = await h.signup(undefined, undefined, { verify: false });
    h.mailer.failing = true;
    try {
      const res = await h.call('POST', '/v1/account/verification-email', { token });
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('email_unavailable');
      expect(SCRIPT_PARTS.common).toContain('"email_unavailable"');
    } finally {
      h.mailer.failing = false;
    }
  });
});

describe('the machines and API keys pages', () => {
  const TABS = ['account', 'chat', 'machines', 'playground', 'api-keys', 'earnings', 'billing', 'messages'] as const;
  const ADMIN_PAGES = ['admin', 'users', 'inbox', 'emails', 'customers'] as const;
  const SIGNED_IN = [...TABS, ...ADMIN_PAGES] as const;

  it('link the signed-in pages to one another, each marking itself, in a bar with the mark and Log out', () => {
    for (const page of SIGNED_IN) {
      const bar = html[page].match(/<header class="top signed">[\s\S]*?<\/header>/)?.[0] ?? '';
      const nav = bar.match(/<nav class="nav" aria-label="Your account">[\s\S]*?<\/nav>/)?.[0] ?? '';
      // The tabs, then the Admin tab's menu of the administrators' pages.
      expect([...nav.matchAll(/href="\/([\w-]+)"/g)].map((m) => m[1]), page).toEqual([...TABS, ...ADMIN_PAGES]);
      expect(nav, page).toContain(`<a href="/${page}" aria-current="page">`);
      expect(nav.match(/aria-current/g), page).toHaveLength(1);
      const admin = (ADMIN_PAGES as readonly string[]).includes(page);
      // The Admin tab is a button opening a closed menu. It is hidden until the script knows an
      // administrator is signed in, except on the administrators' pages, where it is marked.
      expect(nav, page).toContain(
        `<div class="drop"${admin ? '' : ' hidden'}><button type="button" class="drop-button${admin ? ' current' : ''}" aria-expanded="false" aria-controls="admin-menu">Admin<svg`,
      );
      expect(nav, page).toMatch(/<div class="drop-menu" id="admin-menu" hidden><a href="\/admin"[^>]*>All machines<\/a><a href="\/users"[^>]*>Users<\/a><a href="\/inbox"[^>]*>Inbox<\/a><a href="\/emails"[^>]*>Emails<\/a><a href="\/customers"[^>]*>Customers<\/a><\/div><\/div><\/nav>$/);
      expect(nav.match(/ hidden/g) ?? [], page).toHaveLength(admin ? 1 : 2);
      // The mark leads to the website; Log out comes after the tabs.
      expect(bar, page).toMatch(/^<header class="top signed"><div class="masthead"><a class="brand" href="\/"><svg class="mark"/);
      expect(bar.indexOf('id="logout"'), page).toBeGreaterThan(bar.indexOf('</nav>'));
      // It comes before the page's main content, which follows it.
      expect(html[page].indexOf('<header class="top signed">'), page).toBeLessThan(html[page].indexOf('<main'));
    }
    for (const page of ['signup', 'login', 'verify-email', 'reset-password'] as const) expect(html[page], page).not.toContain('id="logout"');
  });

  it("check names against the API's limits, and ask before what can't be undone", () => {
    expect(tag('api-keys', 'key-name')).toContain(`maxlength="${NAME_MAX_LENGTH}"`);
    expect(tag('api-keys', 'key-count')).toContain(`data-max="${h.config.maxApiKeysPerAccount}"`);
    expect(PAGE_SCRIPTS.machines).toContain(`const MAX_NAME = ${MACHINE_NAME_MAX_LENGTH};`);
    // The rename field the script makes has a label and an error, like the fields on the pages.
    for (const part of ['label.htmlFor = id;', 'input.setAttribute("aria-describedby", id + "-error");', 'error.id = id + "-error";']) {
      expect(SCRIPT_PARTS.pages.machines).toContain(part);
    }
    expect(tag('machines', 'remove-dialog')).toMatch(/^<dialog /);
    expect(tag('api-keys', 'revoke-dialog')).toMatch(/^<dialog /);
    // A machine is added by the installer, which the page points to.
    expect(html.machines).toContain('href="/downloads#install"');
  });

  it('lists, creates and revokes API keys the way the API keys page expects', async () => {
    const script = PAGE_SCRIPTS['api-keys'];
    const { token } = await h.signup();
    expect(script).toContain('api("GET", "/v1/account/api-keys", undefined, token)');
    expect((await h.call('GET', '/v1/account/api-keys', { token })).body).toEqual({ object: 'list', data: [] });

    expect(script).toContain('api("POST", "/v1/account/api-keys", { name: label }, token)');
    const created = await h.call('POST', '/v1/account/api-keys', { token, body: { name: '  laptop  ' } });
    expect(created.status).toBe(201);
    const key = created.body.apiKey;
    expect(key).toEqual({ id: expect.any(String), object: 'api_key', name: 'laptop', prefix: expect.any(String), createdAt: expect.any(String), lastUsedAt: null });
    // The page shows the prefix, and the secret once.
    expect(created.body.key.startsWith(key.prefix)).toBe(true);
    expect((await h.call('GET', '/v1/account/api-keys', { token })).body.data).toEqual([key]);

    // Once used, the list says when.
    expect((await h.call('GET', '/v1/models', { token: created.body.key })).status).toBe(200);
    await eventually(async () => (await h.call('GET', '/v1/account/api-keys', { token })).body.data[0].lastUsedAt);

    expect(script).toContain('api("DELETE", "/v1/account/api-keys/" + encodeURIComponent(k.id), undefined, token)');
    expect((await h.call('DELETE', `/v1/account/api-keys/${key.id}`, { token })).status).toBe(204);
    expect((await h.call('GET', '/v1/models', { token: created.body.key })).status).toBe(401);
    expect((await h.call('GET', '/v1/account/api-keys', { token })).body.data).toEqual([]);
    // Revoked again, from another tab: the page takes the 404 as done.
    expect((await h.call('DELETE', `/v1/account/api-keys/${key.id}`, { token })).status).toBe(404);
    expect(script).toContain('r.status !== 404');
  });

  it('shows, turns off and forgets memory the way the API keys page expects', async () => {
    const script = PAGE_SCRIPTS['api-keys'];
    const html = await (await fetch(`${h.base}/api-keys`)).text();
    expect(html).toContain('id="memory-switch" class="switch" role="switch"');
    expect(html).toContain('id="forget-dialog"');
    const { token, account } = await h.signup();
    await h.services.memories.remember(account.id, 'alice', ['The user is a nurse']);

    expect(script).toContain('api("GET", "/v1/memories?all=true", undefined, token)');
    const listed = (await h.call('GET', '/v1/memories?all=true', { token })).body;
    expect(listed).toMatchObject({ enabled: true, data: [{ fact: 'The user is a nurse', user: 'alice' }] });
    expect(script).toContain('memoryOn = a.body.memory !== false');
    expect((await h.call('GET', '/v1/account', { token })).body.memory).toBe(true);

    expect(script).toContain('api("PATCH", "/v1/account", { memory: on }, token)');
    expect((await h.call('PATCH', '/v1/account', { token, body: { memory: false } })).body.memory).toBe(false);

    expect(script).toContain('api("DELETE", "/v1/memories/" + encodeURIComponent(x.id), undefined, token)');
    expect((await h.call('DELETE', `/v1/memories/${listed.data[0].id}`, { token })).status).toBe(200);
    expect((await h.call('DELETE', `/v1/memories/${listed.data[0].id}`, { token })).status).toBe(404);
    expect(script).toContain('api("DELETE", "/v1/memories?all=true", undefined, token)');
    expect((await h.call('DELETE', '/v1/memories?all=true', { token })).body).toEqual({ object: 'list', deleted: 0 });
  });

  it('tells the API keys page when the account is unverified, or has all the keys it can', async () => {
    const script = PAGE_SCRIPTS['api-keys'];
    const unverified = await h.signup(undefined, undefined, { verify: false });
    const refused = await h.call('POST', '/v1/account/api-keys', { token: unverified.token, body: { name: 'ci' } });
    expect(refused.body.error.code).toBe('email_not_verified');
    expect(script).toContain('"email_not_verified"');
    expect(script).toContain('verified = a.body.emailVerified');

    const small = await startHarness({ maxApiKeysPerAccount: 1 });
    try {
      expect(await (await fetch(`${small.base}/api-keys`)).text()).toContain('data-max="1"');
      const { token } = await small.signup();
      expect((await small.call('POST', '/v1/account/api-keys', { token, body: { name: 'one' } })).status).toBe(201);
      const full = await small.call('POST', '/v1/account/api-keys', { token, body: { name: 'two' } });
      expect(full.status).toBe(400);
      expect(full.body.error.code).toBe('api_key_limit');
      expect(script).toContain('"api_key_limit"');
    } finally {
      await small.close();
    }
  });

  it('lists, pauses, renames, checks and removes machines the way the machines page expects', async () => {
    const script = PAGE_SCRIPTS.machines;
    const node = await FakeNode.start();
    try {
      const { token } = await h.signup();
      const registered = await h.registerMachine(token, node, { name: 'studio' });
      const path = `/v1/machines/${registered.id}`;

      expect(script).toContain('api("GET", "/v1/machines", undefined, token)');
      const [m] = (await h.call('GET', '/v1/machines', { token })).body.data;
      // Every field a card shows.
      expect(m).toMatchObject({ id: registered.id, name: 'studio', endpoint: node.url, enabled: true, busy: false, auth: { type: 'bearer', clientCert: null } });
      expect(['pending', 'online', 'offline']).toContain(m.status);
      expect(m.models).toEqual(expect.any(Array));
      expect(m).toHaveProperty('published');
      expect(Object.keys(m.health).sort()).toEqual(['consecutiveFailures', 'couldNotConnect', 'lastCheckedAt', 'lastError', 'lastOnlineAt']);
      expect(m.network).toBeNull();
      expect(m.usage).toMatchObject({ requests: 0, totalTokens: 0 });
      expect(typeof m.createdAt).toBe('string');

      expect(script).toContain('api("PATCH", path(card), { enabled }, token)');
      const paused = await h.call('PATCH', path, { token, body: { enabled: false } });
      expect(paused.status).toBe(200);
      expect(paused.body.machine.enabled).toBe(false);
      expect((await h.call('PATCH', path, { token, body: { enabled: true } })).body.machine.enabled).toBe(true);

      expect(script).toContain('api("PATCH", path(card), { name }, token)');
      expect((await h.call('PATCH', path, { token, body: { name: ' garage ' } })).body.machine.name).toBe('garage');
      expect((await h.call('PATCH', path, { token, body: { name: 'x'.repeat(MACHINE_NAME_MAX_LENGTH + 1) } })).status).toBe(400);

      expect(script).toContain('api("POST", path(card, "/check"), undefined, token)');
      const checked = await h.call('POST', `${path}/check`, { token });
      expect(checked.status).toBe(200);
      expect(checked.body).toMatchObject({ id: registered.id, status: 'online' });
      expect(checked.body.health.lastCheckedAt).toEqual(expect.any(String));

      expect(script).toContain('api("DELETE", path(card), undefined, token)');
      expect((await h.call('DELETE', path, { token })).status).toBe(204);
      expect((await h.call('GET', '/v1/machines', { token })).body.data).toEqual([]);
      // Removed again, from another tab: the page takes the 404 as done.
      expect((await h.call('DELETE', path, { token })).status).toBe(404);
      expect(script).toContain('r.status !== 404');
      for (const action of ['/check', '']) expect((await h.call(action ? 'POST' : 'PATCH', path + action, { token, body: action ? undefined : { enabled: false } })).status).toBe(404);
      expect(script).toContain('if (r.status === 404) return gone(card);');
    } finally {
      await node.close();
    }
  });

  it('get what the port forwarding help shows for a machine that could not be connected to', async () => {
    const script = PAGE_SCRIPTS.machines;
    const { token } = await h.signup();
    const res = await h.call('POST', '/v1/machines', {
      token,
      body: { name: 'home', endpoint: 'http://127.0.0.1:1', auth: { type: 'bearer', apiKey: 'whatever-key-123456' }, network: sampleNetwork() },
    });
    const m = res.body.machine;
    expect(script).toContain('m.status !== "online" && m.health.couldNotConnect');
    expect(m.status).toBe('offline');
    expect(m.health.couldNotConnect).toBe(true);

    // Every field the help reads, present on the machine.
    const n = m.network;
    for (const field of ['situation', 'explanation', 'routers', 'reportedAt', 'localAddress', 'port']) {
      expect(script).toContain(`n.${field}`);
      expect(n).toHaveProperty(field);
    }
    for (const field of ['name', 'address', 'forwarding', 'externalPort', 'forwardTo', 'methods', 'steps', 'adminUrl', 'note']) {
      expect(script).toContain(`r.${field}`);
      for (const r of n.routers) expect(r).toHaveProperty(field);
    }
    expect(script).toContain('r.forwardTo.address');
    expect(script).toContain('r.forwardTo.port');
    for (const situation of ['carrier_nat', 'vpn', 'public_address']) expect(script).toContain(`"${situation}"`);
    for (const forwarding of ['unsupported', 'automatic']) expect(script).toContain(`"${forwarding}"`);
    // Text from the machine is only ever set as text, never parsed as HTML.
    expect(script).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML/);
  });
});

describe('the billing page', () => {
  it('offers amounts within what a checkout takes, and states the prices and who sees prompts', () => {
    for (const amount of CREDIT_SUGGESTED_USD) expect(html.billing).toContain(`<input type="radio" name="amount" value="${amount}"`);
    expect(html.billing.match(/name="amount"[^>]* checked/g)).toHaveLength(1);
    expect(tag('billing', 'other')).toContain(`min="${CREDIT_MIN_USD}"`);
    expect(tag('billing', 'other')).toContain(`max="${CREDIT_MAX_USD}"`);
    expect(tag('billing', 'other')).toContain('step="1"');
    expect(tag('billing', 'add')).not.toContain('action=');
    expect(tag('billing', 'pay-card')).toContain('value="card"');
    expect(tag('billing', 'pay-bitcoin')).toContain('value="bitcoin"');
    for (const t of TIERS) {
      expect(html.billing).toContain(`<code>${t.id}</code></th><td class="opt">${t.size}</td><td class="num">${dollars(t.input)}</td><td class="num">${dollars(t.output)}</td>`);
    }
    expect(html.billing).toContain('Machines on the network belong to other people');
    expect(html.billing).toContain('href="/pricing"');
    // The account page points those without a machine here.
    expect(html.account).toContain('href="/billing"');
    // Money is shown exactly, from micros; a checkout opens with a navigation, which the policy allows.
    expect(PAGE_SCRIPTS.billing).toContain('location.assign(r.body.url)');
    expect(PAGE_SCRIPTS.billing).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML/);
  });

  it('sends a signed-out visitor to log in and back, with the payment it was waiting for', () => {
    expect(PAGE_SCRIPTS.billing).toContain('location.replace("/login?next=" + encodeURIComponent(location.pathname + location.search))');
    const login = PAGE_SCRIPTS.login.match(/const back = (\/.+\/);/)?.[1];
    expect(login).toBeDefined();
    const back = vm.runInNewContext(login!) as RegExp;
    for (const ok of ['/billing', '/billing?payment=pay_0123456789abcdef0123', '/billing?payment=pay_0123456789abcdef0123&cancelled=1']) expect(back.test(ok), ok).toBe(true);
    for (const bad of ['/billing?payment=x', '//evil.example/billing', '/billing?payment=pay_0123456789abcdef0123&next=//x', 'https://evil.example/billing']) {
      expect(back.test(bad), bad).toBe(false);
    }
  });

  it('gets the balance, the methods, the spending and the payments the way the page expects', async () => {
    const script = PAGE_SCRIPTS.billing;
    const pay = await FakePayments.start();
    const paid = await startHarness({ ...pay.config, publicUrl: 'https://n-dexed.test' }, { dynamo: h.dynamo, config: h.config });
    try {
      const { token } = await paid.signup();
      expect(script).toContain('api("GET", "/v1/billing", undefined, token)');
      const billing = (await paid.call('GET', '/v1/billing', { token })).body;
      expect(billing).toMatchObject({ balanceMicros: 0, methods: { card: true, bitcoin: true } });

      expect(script).toContain('api("GET", "/v1/account", undefined, token)');
      expect((await paid.call('GET', '/v1/account', { token })).body.emailVerified).toBe(true);

      expect(script).toContain('api("GET", "/v1/usage", undefined, token)');
      const usage = (await paid.call('GET', '/v1/usage', { token })).body;
      expect(usage.totals).toMatchObject({ networkRequests: 0, networkTokens: 0, costMicros: 0 });
      expect(usage.daily).toEqual(expect.any(Array));

      expect(script).toContain('api("POST", "/v1/billing/checkout", { method, amount }, token)');
      const started = await paid.call('POST', '/v1/billing/checkout', { token, body: { method: 'card', amount: 25 } });
      expect(started.status).toBe(201);
      expect(started.body.url).toMatch(/^https?:\/\//);
      const id = started.body.payment.id;
      expect(id).toMatch(new RegExp(script.match(/const PAYMENT_ID = \/(.+)\/;/)![1]!));

      expect(script).toContain('"/v1/billing/payments?limit=20" + query');
      const list = (await paid.call('GET', '/v1/billing/payments?limit=20', { token })).body;
      expect(list.data).toEqual([expect.objectContaining({ id, method: 'card', status: 'pending', amountMicros: 25_000_000, createdAt: expect.any(String) })]);
      expect(list.data[0].checkoutUrl).toBe(started.body.url);
      expect(list).toHaveProperty('nextCursor', null);

      expect(script).toContain('api("GET", "/v1/billing/payments/" + encodeURIComponent(id), undefined, token)');
      expect((await paid.call('GET', `/v1/billing/payments/${id}`, { token })).body.status).toBe('pending');
      for (const status of ['pending', 'processing', 'paid', 'expired', 'failed']) expect(script).toContain(`${status}: [`);

      // The checkout sends the payer back here.
      const session = [...pay.sessions.values()].find((x) => x.metadata.paymentId === id)!;
      expect(session.form.success_url).toBe(`https://n-dexed.test/billing?payment=${id}`);
      expect(session.form.cancel_url).toBe(`https://n-dexed.test/billing?payment=${id}&cancelled=1`);

      // A visitor whose address is not verified is told to verify it first.
      const unverified = await paid.signup(undefined, undefined, { verify: false });
      const refused = await paid.call('POST', '/v1/billing/checkout', { token: unverified.token, body: { method: 'card', amount: 25 } });
      expect(refused.body.error.code).toBe('email_not_verified');
      expect(script).toContain('"email_not_verified"');
      expect((await paid.call('POST', '/v1/billing/checkout', { token, body: { method: 'card', amount: 4 } })).status).toBe(400);
    } finally {
      await paid.close();
      await pay.close();
    }

    // Without payments set up, the page says so, and a checkout is refused with a code it knows.
    const { token } = await h.signup();
    expect((await h.call('GET', '/v1/billing', { token })).body.methods).toEqual({ card: false, bitcoin: false });
    expect((await h.call('POST', '/v1/billing/checkout', { token, body: { method: 'card', amount: 25 } })).body.error.code).toBe('payments_unavailable');
    expect(script).toContain('"payments_unavailable"');
  });
});

describe("the machines page's network switch", () => {
  it('turns serving the network on and off the way the page expects', async () => {
    const script = PAGE_SCRIPTS.machines;
    const node = await FakeNode.start();
    try {
      const { token } = await h.signup();
      const registered = await h.registerMachine(token, node, { name: 'studio' });
      const path = `/v1/machines/${registered.id}`;
      expect((await h.call('GET', path, { token })).body.serveNetwork).toBe(false);

      expect(script).toContain('api("PATCH", path(card), { serveNetwork }, token)');
      const on = await h.call('PATCH', path, { token, body: { serveNetwork: true } });
      expect(on.status).toBe(200);
      expect(on.body.machine.serveNetwork).toBe(true);
      expect((await h.call('PATCH', path, { token, body: { serveNetwork: false } })).body.machine.serveNetwork).toBe(false);

      // The hint reads whether a confirmed model has a published size.
      const key = (await h.call('POST', '/v1/account/api-keys', { token, body: { name: 'machine' } })).body.key as string;
      await h.call('PUT', `${path}/models`, { token: key, body: { models: [{ id: 'llama3.3-70b', parameters: 70_553_706_496 }] } });
      const m = (await h.call('GET', path, { token })).body;
      expect(m.published.models[0]).toMatchObject({ id: 'llama3.3-70b', parameters: 70_553_706_496, confirmed: expect.any(Boolean) });
      expect(script).toContain('m.published.models.some((p) => p.confirmed && p.parameters)');
      expect(script).toContain('card.serve.setAttribute("role", "switch")');
    } finally {
      await node.close();
    }
  });
});

describe('the admin page', () => {
  it('sends a signed-out visitor to log in and back', () => {
    expect(PAGE_SCRIPTS.admin).toContain('location.replace("/login?next=/admin")');
    expect(PAGE_SCRIPTS.login).toContain('next === "/admin"');
  });

  it('gets every machine, and is refused for anyone but an administrator, the way the page expects', async () => {
    const script = PAGE_SCRIPTS.admin;
    const admin = 'pages-admin@example.com';
    const other = await startHarness({ adminEmails: [admin] });
    const node = await FakeNode.start();
    try {
      // Logging in and the account page read whether to show the Admin tab.
      expect(script).toContain('api("GET", "/v1/admin/machines?includeRemoved=true", undefined, token)');
      expect(PAGE_SCRIPTS.login).toContain('session.admin(r.body.account && r.body.account.admin === true)');
      expect(PAGE_SCRIPTS.account).toContain('session.admin(account.admin === true)');
      const owner = await other.signup();
      await other.registerMachine(owner.token, node, { name: 'studio' });
      const { password } = await other.signup(admin);
      const login = await other.call('POST', '/v1/auth/login', { body: { email: admin, password } });
      expect(login.body.account.admin).toBe(true);
      const token = login.body.session.token;
      expect((await other.call('GET', '/v1/account', { token })).body.admin).toBe(true);

      const res = await other.call('GET', '/v1/admin/machines?includeRemoved=true', { token });
      expect(res.status).toBe(200);
      const [m] = res.body.data;
      // The fields the table and its search read.
      expect(m).toMatchObject({
        id: expect.any(String),
        name: 'studio',
        endpoint: node.url,
        status: expect.stringMatching(/^(pending|online|offline|deleted)$/),
        enabled: true,
        busy: false,
        serveNetwork: false,
        models: expect.any(Array),
        createdAt: expect.any(String),
        health: { lastCheckedAt: expect.anything(), lastOnlineAt: expect.anything(), lastError: null },
        usage: { requests: 0, totalTokens: 0 },
        owner: { id: owner.account.id, email: owner.email, name: expect.any(String) },
      });
      for (const field of ['m.owner.email', 'm.owner.name', 'm.owner.id', 'm.usage.requests', 'm.usage.totalTokens', 'h.lastOnlineAt', 'h.lastError', 'm.deletedAt']) {
        expect(script, field).toContain(field);
      }

      // Anyone else: the page says it is for administrators.
      const refused = await other.call('GET', '/v1/admin/machines?includeRemoved=true', { token: owner.token });
      expect(refused.status).toBe(403);
      expect(script).toContain('if (r.status === 403)');
      expect(tag('admin', 'denied')).toContain('hidden');
      expect(html.admin).toContain('This page is for the administrators of n-dexed cloud.');
    } finally {
      await node.close();
      await other.close();
    }
  });

  it('filters by every status the API has, and sorts by the columns it marks', () => {
    const options = [...html.admin.matchAll(/<option value="([\w]*)">/g)].map((m) => m[1]);
    expect(options).toEqual(['', 'online', 'offline', 'pending', 'paused', 'network', 'removed', 'all']);
    for (const value of options) expect(PAGE_SCRIPTS.admin).toMatch(new RegExp(`\\n    ${value ? `${value}[,:]` : '"":'}`));
    const sorts = [...html.admin.matchAll(/data-sort="(\w+)"/g)].map((m) => m[1]!);
    expect(sorts).toEqual(['name', 'owner', 'status', 'requests', 'tokens', 'added']);
    for (const key of sorts) expect(PAGE_SCRIPTS.admin).toContain(`    ${key}: (a, b) =>`);
    expect(tag('admin', 'search')).toContain('type="search"');
  });
});
