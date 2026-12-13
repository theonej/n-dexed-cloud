// Page views and sign-ups per day, and the daily report about them: what
// counts as a page view, writing counts once a minute without losing any,
// when the report is due, sending it once across tasks, retrying after a
// failed send, and what it says.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import type { StatsRepo } from '../src/db/stats.js';
import { LEASE_MS, dueDay, renderReport } from '../src/stats/report.js';
import { TrafficCounter, isBot } from '../src/stats/traffic.js';
import { dayPeriod } from '../src/util.js';
import { type Harness, eventually, startHarness } from './support/harness.js';

const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HTML = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';
const at = (iso: string) => Date.parse(iso);
const silent = { error() {}, info() {}, warn() {} } as never;

describe('who counts as a person', () => {
  it('is a browser; crawlers, previews, headless browsers and HTTP libraries are bots', () => {
    for (const ua of [SAFARI, CHROME, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1']) {
      expect(isBot(ua), ua).toBe(false);
    }
    for (const ua of [
      undefined,
      '',
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0)',
      'facebookexternalhit/1.1',
      'Slackbot-LinkExpanding 1.0',
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
      'curl/8.7.1',
      'python-requests/2.32.3',
      'Go-http-client/1.1',
    ]) {
      expect(isBot(ua), String(ua)).toBe(true);
    }
  });
});

describe('the daily report is due', () => {
  it('for the day before, once the hour has passed; until then, for the day before that', () => {
    expect(dueDay(at('2026-12-14T13:00:00Z'), 13)).toBe('2026-12-13');
    expect(dueDay(at('2026-12-14T12:59:59Z'), 13)).toBe('2026-12-12');
    expect(dueDay(at('2026-12-14T23:59:59Z'), 13)).toBe('2026-12-13');
    expect(dueDay(at('2026-12-14T00:00:00Z'), 0)).toBe('2026-12-13');
    expect(dueDay(at('2027-01-01T13:00:00Z'), 13)).toBe('2026-12-31');
  });

  it('goes to the addresses in REPORT_EMAIL_TO, after REPORT_HOUR_UTC (13 without it)', () => {
    const base = { JWT_SECRET: 'x'.repeat(32), LOCAL_SECRETS_KEY: Buffer.alloc(32).toString('base64'), TABLE_NAME: 't' };
    expect(loadConfig(base)).toMatchObject({ reportEmailTo: [], reportHourUtc: 13 });
    expect(loadConfig({ ...base, REPORT_EMAIL_TO: ' a@example.com, b.c@example.org ', REPORT_HOUR_UTC: '7' })).toMatchObject({
      reportEmailTo: ['a@example.com', 'b.c@example.org'],
      reportHourUtc: 7,
    });
    expect(() => loadConfig({ ...base, REPORT_EMAIL_TO: 'a@example.com, not an address' })).toThrow(/REPORT_EMAIL_TO/);
    expect(() => loadConfig({ ...base, REPORT_HOUR_UTC: '24' })).toThrow(/REPORT_HOUR_UTC/);
  });
});

describe('counting page views and sign-ups', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness();
  });
  afterAll(async () => {
    await h.close();
  });

  it('counts pages people open, by route, and bots apart; not JSON, files, redirects or missing pages', async () => {
    const day = dayPeriod(Date.now());
    const before = (await h.services.stats.days([day]))[0]!;
    const get = (path: string, ua: string | undefined, accept = HTML) =>
      fetch(`${h.base}${path}`, { headers: { accept, ...(ua === undefined ? {} : { 'user-agent': ua }) }, redirect: 'manual' }).then((r) => r.text());
    await get('/', SAFARI);
    await get('/pricing', SAFARI);
    await get('/pricing?ref=mail', CHROME);
    await get('/terms', CHROME);
    await get('/signup', CHROME);
    await get('/pricing', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)');
    await get('/', 'curl/8.7.1');
    // Not page views:
    await get('/', SAFARI, 'application/json'); // the service information
    await get('/models/', SAFARI); // a redirect
    await get('/static/site.css', SAFARI);
    await get('/no-such-page', SAFARI);
    await fetch(`${h.base}/pricing`, { method: 'HEAD', headers: { 'user-agent': SAFARI } });

    await h.services.traffic.flush();
    const after = (await h.services.stats.days([day]))[0]!;
    const added = Object.fromEntries(
      Object.entries(after.views).map(([page, n]) => [page, n - (before.views[page] ?? 0)]).filter(([, n]) => n),
    );
    expect(added).toEqual({ '/': 1, '/pricing': 2, '/terms': 1, '/signup': 1 });
    expect(after.bots - before.bots).toBe(2);
  });

  it('counts each new account on the day it signs up', async () => {
    const day = dayPeriod(Date.now());
    const before = (await h.services.stats.days([day]))[0]!.signups;
    await h.signup('counted@example.com');
    await h.signup('counted-too@example.com');
    await eventually(async () => (await h.services.stats.days([day]))[0]!.signups === before + 2);
  });

  it('keeps views that failed to write, and writes them with the next ones', async () => {
    const writes: { day: string; views: Record<string, number> }[] = [];
    let failing = true;
    const repo = {
      async add(day: string, counts: { views?: Map<string, number> }) {
        if (failing) throw new Error('throttled');
        writes.push({ day, views: Object.fromEntries(counts.views ?? []) });
      },
    } as unknown as StatsRepo;
    const traffic = new TrafficCounter(repo, silent);
    traffic.view('/', SAFARI, at('2026-12-13T23:59:00Z'));
    traffic.view('/pricing', SAFARI, at('2026-12-14T00:00:30Z'));
    await traffic.flush();
    expect(writes).toEqual([]);
    failing = false;
    traffic.view('/', SAFARI, at('2026-12-14T00:01:00Z'));
    await traffic.flush();
    expect(writes.sort((a, b) => a.day.localeCompare(b.day))).toEqual([
      { day: '2026-12-13', views: { '/': 1 } },
      { day: '2026-12-14', views: { '/pricing': 1, '/': 1 } },
    ]);
    await traffic.flush();
    expect(writes).toHaveLength(2);
  });
});

describe('sending the daily report', () => {
  let a: Harness;
  let b: Harness;
  const to = ['owner@example.com'];
  beforeAll(async () => {
    a = await startHarness({ reportEmailTo: to, reportHourUtc: 13, publicUrl: 'https://example.test' });
    b = await startHarness({ reportEmailTo: to, reportHourUtc: 13, publicUrl: 'https://example.test' }, { dynamo: a.dynamo, config: a.config });
    // Counting began late on December 13; the day before has stray counts it must ignore.
    await a.services.stats.begin('2026-12-13T02:31:00.000Z');
    await a.services.stats.add('2026-12-12', { views: new Map([['/', 999], ['/old-page', 5]]), signups: 9 });
    await a.services.stats.add('2026-12-13', { views: new Map([['/', 3], ['/pricing', 2]]), bots: 7, signups: 2 });
    await a.services.stats.add('2026-12-14', { views: new Map([['/', 4], ['/terms', 1]]), bots: 1, signups: 1 });
  });
  afterAll(async () => {
    await b.close();
    await a.close();
  });
  const reports = () => [...a.mailer.sent, ...b.mailer.sent].filter((m) => m.subject.startsWith('n-dexed, '));

  it('waits for days on which counting had begun', async () => {
    expect(await a.services.report.tick(at('2026-12-13T20:00:00Z'))).toBe('before-counting');
    expect(await a.services.report.tick(at('2026-12-14T12:59:00Z'))).toBe('before-counting');
    expect(reports()).toEqual([]);
  });

  it('is sent once for a day, by one task, however many look at the same time', async () => {
    const now = at('2026-12-14T13:04:00Z');
    const results = await Promise.all([a.services.report.tick(now), b.services.report.tick(now), a.services.report.tick(now)]);
    expect(results.sort()).toEqual(['claimed', 'claimed', 'sent']);
    expect(await b.services.report.tick(at('2026-12-14T18:00:00Z'))).toBe('claimed');
    const sent = reports();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('owner@example.com');
    expect((await a.services.stats.report('2026-12-13'))?.sentAt).toBeTruthy();
  });

  it('says what the day saw, by page, and that counting began partway through it', () => {
    const [email] = reports();
    expect(email!.subject).toBe('n-dexed, Sun, Dec 13: 5 page views, 2 sign-ups');
    expect(email!.text).toContain('n-dexed daily report: Sunday, December 13, 2026');
    // The day before predates counting, so there is nothing to compare with.
    expect(email!.text).toContain('Page views: 5. Since counting began (1 day): 5.');
    expect(email!.text).toContain('Sign-ups: 2. Since counting began (1 day): 2.');
    expect(email!.text).not.toContain('999');
    expect(email!.text).not.toContain('/old-page');
    expect(email!.html).not.toContain('Day before');
    expect(email!.text).toContain('Views by page:\n  /  3\n  /pricing  2\n');
    expect(email!.text).toContain('Known bots and programs fetched pages 7 more times, not counted above.');
    expect(email!.text).toContain('Counting began at 02:31 UTC that day, so the day is not complete.');
    expect(email!.html).toContain('<h1 style="margin:0 0 20px;font-size:20px;font-weight:600;line-height:1.3">Sunday, December 13, 2026</h1>');
    expect(email!.html).toContain('<a href="https://example.test" style="color:#3a63c8">example.test</a>');
  });

  it('is tried again when sending fails, once the claim lapses', async () => {
    a.mailer.failing = true;
    b.mailer.failing = true;
    const due = at('2026-12-15T13:01:00Z');
    expect(await a.services.report.tick(due)).toBe('failed');
    expect(await b.services.report.tick(due + 60_000)).toBe('claimed');
    a.mailer.failing = false;
    b.mailer.failing = false;
    expect(await b.services.report.tick(due + LEASE_MS + 60_000)).toBe('sent');
    expect((await a.services.stats.report('2026-12-14'))?.attempts).toBe(2);

    const email = reports().at(-1)!;
    expect(email.subject).toBe('n-dexed, Mon, Dec 14: 5 page views, 1 sign-up');
    expect(email.text).toContain('Page views: 5 (day before: 5). Since counting began (2 days): 10.');
    expect(email.text).toContain('Sign-ups: 1 (day before: 2). Since counting began (2 days): 3.');
    expect(email.text).toContain('Views by page:\n  /  4 (day before: 3)\n  /terms  1 (day before: 0)\n  /pricing  0 (day before: 2)\n');
    expect(email.text).toContain('fetched pages 1 more time, not counted above.');
    expect(email.text).not.toContain('Counting began at');
  });

  it('is off without recipients', async () => {
    const off = await startHarness({}, { dynamo: a.dynamo, config: a.config });
    try {
      expect(await off.services.report.tick(at('2026-12-16T13:01:00Z'))).toBe('off');
    } finally {
      await off.close();
    }
  });
});

describe('the report of a full week', () => {
  it('compares with the day before and sums the last 7 days', () => {
    const days = Array.from({ length: 7 }, (_, i) => ({
      day: dayPeriod(at('2026-12-20T00:00:00Z') - i * 86_400_000),
      views: { '/': 10 + i },
      bots: 0,
      signups: i,
    }));
    const email = renderReport({ days, since: '2026-12-01T00:00:00.000Z', siteUrl: 'https://example.test' });
    expect(email.subject).toBe('n-dexed, Sun, Dec 20: 10 page views, 0 sign-ups');
    expect(email.text).toContain('Page views: 10 (day before: 11). Last 7 days: 91.');
    expect(email.text).toContain('Sign-ups: 0 (day before: 1). Last 7 days: 21.');
    expect(email.text).toContain('fetched pages 0 more times');
  });
});
