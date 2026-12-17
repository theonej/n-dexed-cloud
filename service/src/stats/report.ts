// The daily report: yesterday's page views and sign-ups, emailed to the
// addresses in REPORT_EMAIL_TO once each UTC day, after REPORT_HOUR_UTC.
// Every task checks every few minutes; the one that claims the day in the
// database sends it (db/stats.ts), so it goes out once however many tasks
// run. If sending fails, the claim lapses and a task tries again later.

import type { FastifyBaseLogger } from 'fastify';
import type { DayStats, StatsRepo } from '../db/stats.js';
import type { Email, Outbox } from '../email/mailer.js';
import { esc } from '../web/shared.js';
import { dayPeriod } from '../util.js';

/** How often each task looks for a report that is due. */
export const CHECK_INTERVAL_MS = 5 * 60_000;
/** How long a task holds a claim before another may try: a failed send is retried after it. */
export const LEASE_MS = 30 * 60_000;
const DAY_MS = 86_400_000;

export interface ReportOptions {
  /** Recipients; none turns the report off. */
  to: string[];
  /** The hour (UTC) after which the previous day's report is sent. */
  hourUtc: number;
  /** The website, linked from the report. */
  siteUrl: string;
}

export type TickResult = 'off' | 'before-counting' | 'claimed' | 'failed' | 'sent';

/** The day whose report is due at a time: the day before, once hourUtc has passed; until then, the day before that. */
export function dueDay(now: number, hourUtc: number): string {
  return dayPeriod(now - hourUtc * 3_600_000 - DAY_MS);
}

export class DailyReport {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<unknown> | undefined;
  private stopped = false;

  constructor(
    private readonly repo: StatsRepo,
    private readonly outbox: Outbox,
    private readonly opts: ReportOptions,
    private readonly log: FastifyBaseLogger,
  ) {}

  start(): void {
    if (!this.opts.to.length) return;
    this.stopped = false;
    const tick = () => {
      if (this.stopped) return;
      this.running = this.tick()
        .catch((err: unknown) => this.log.error({ err }, 'daily report failed'))
        .finally(() => {
          if (!this.stopped) {
            this.timer = setTimeout(tick, CHECK_INTERVAL_MS * (0.8 + Math.random() * 0.4));
            this.timer.unref();
          }
        });
    };
    // Soon after starting, then every few minutes; tasks drift apart on their own.
    this.timer = setTimeout(tick, 15_000 + Math.random() * 30_000);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }

  /** Sends the report that is due now, unless it has been sent or another task is sending it. */
  async tick(now = Date.now()): Promise<TickResult> {
    if (!this.opts.to.length) return 'off';
    const day = dueDay(now, this.opts.hourUtc);
    const since = await this.repo.since();
    // Nothing was counted that day.
    if (!since || day < dayPeriod(Date.parse(since))) return 'before-counting';
    if (!(await this.repo.claimReport(day, LEASE_MS, now))) return 'claimed';

    const week = Array.from({ length: 7 }, (_, i) => dayPeriod(Date.parse(`${day}T00:00:00Z`) - i * DAY_MS));
    const stats = await this.repo.days(week);
    const email = renderReport({ days: stats, since, siteUrl: this.opts.siteUrl });
    try {
      for (const to of this.opts.to) await this.outbox.send({ ...email, to });
    } catch (err) {
      this.log.error({ err, day }, 'daily report not sent; another try after the claim lapses');
      return 'failed';
    }
    await this.repo.markReportSent(day);
    this.log.info({ day, recipients: this.opts.to.length }, 'daily report sent');
    return 'sent';
  }
}

const n = (x: number) => x.toLocaleString('en-US');
const plural = (x: number, one: string, many: string) => `${n(x)} ${x === 1 ? one : many}`;
const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
const date = (day: string, o: Intl.DateTimeFormatOptions) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { ...o, timeZone: 'UTC' });

/** The report of days[0], with days[1..6] the six days before it. */
export function renderReport(o: { days: DayStats[]; since: string; siteUrl: string }): Omit<Email, 'to'> {
  const sinceDay = dayPeriod(Date.parse(o.since));
  const today = o.days[0]!;
  // The day before is compared with only if counting had begun by then.
  const yesterday = o.days[1] && o.days[1].day >= sinceDay ? o.days[1] : undefined;
  const hadDayBefore = Boolean(yesterday);
  const views = sum(today.views);
  const viewsBefore = yesterday ? sum(yesterday.views) : 0;
  // The week counts only days since counting began.
  const week = o.days.filter((d) => d.day >= sinceDay);
  const weekViews = week.reduce((a, d) => a + sum(d.views), 0);
  const weekSignups = week.reduce((a, d) => a + d.signups, 0);
  const weekLabel = week.length < 7 ? `Since counting began (${plural(week.length, 'day', 'days')})` : 'Last 7 days';
  const weekShort = week.length < 7 ? 'since counting began' : 'last 7 days';

  const pages = [...new Set([...Object.keys(today.views), ...Object.keys(yesterday?.views ?? {})])]
    .map((page) => ({ page, views: today.views[page] ?? 0, before: yesterday?.views[page] ?? 0 }))
    .sort((a, b) => b.views - a.views || b.before - a.before || a.page.localeCompare(b.page));

  const long = date(today.day, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const short = date(today.day, { weekday: 'short', month: 'short', day: 'numeric' });
  const subject = `n-dexed, ${short}: ${plural(views, 'page view', 'page views')}, ${plural(today.signups, 'sign-up', 'sign-ups')}`;

  const notes = [
    `Page views count pages people opened. Known bots and programs fetched pages ${plural(today.bots, 'more time', 'more times')}, not counted above.`,
    ...(sinceDay === today.day
      ? [`Counting began at ${new Date(o.since).toISOString().slice(11, 16)} UTC that day, so the day is not complete.`]
      : []),
    'Days are UTC.',
  ];
  const summary = [
    { label: 'Page views', value: views, before: viewsBefore, week: weekViews },
    { label: 'Sign-ups', value: today.signups, before: yesterday?.signups ?? 0, week: weekSignups },
  ];

  const text = [
    `n-dexed daily report: ${long}`,
    '',
    ...summary.map((s) => `${s.label}: ${n(s.value)}${hadDayBefore ? ` (day before: ${n(s.before)})` : ''}. ${weekLabel}: ${n(s.week)}.`),
    '',
    ...(pages.length
      ? ['Views by page:', ...pages.map((p) => `  ${p.page}  ${n(p.views)}${hadDayBefore ? ` (day before: ${n(p.before)})` : ''}`), '']
      : ['No pages were viewed.', '']),
    ...notes,
    '',
    o.siteUrl,
  ].join('\n');

  const cell = 'padding:8px 0;border-top:1px solid #e8e8e5';
  const num = `${cell};text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap`;
  const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:32px 16px;background:#fbfbfa;color:#2b2c30;font:15px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<div style="max-width:520px;margin:0 auto">
<p style="margin:0 0 28px;font-weight:600">n-dexed</p>
<h1 style="margin:0 0 20px;font-size:20px;font-weight:600;line-height:1.3">${esc(long)}</h1>
<table role="presentation" style="width:100%;border-collapse:collapse;margin:0 0 28px">
${summary
  .map(
    (s) => `<tr><td style="padding:10px 0;border-top:1px solid #e8e8e5">${esc(s.label)}</td><td style="padding:10px 0;border-top:1px solid #e8e8e5;text-align:right"><strong style="font-size:22px;font-variant-numeric:tabular-nums">${n(s.value)}</strong><br><span style="color:#62656d;font-size:13px">${hadDayBefore ? `day before ${n(s.before)} · ` : ''}${weekShort} ${n(s.week)}</span></td></tr>`,
  )
  .join('\n')}
</table>
${
  pages.length
    ? `<h2 style="margin:0 0 6px;font-size:15px;font-weight:600">Views by page</h2>
<table style="width:100%;border-collapse:collapse;margin:0 0 24px;font-size:14px">
<tr><th style="padding:6px 0;text-align:left;color:#62656d;font-weight:500">Page</th><th style="padding:6px 0;text-align:right;color:#62656d;font-weight:500">Views</th>${hadDayBefore ? '<th style="padding:6px 0;text-align:right;color:#62656d;font-weight:500">Day before</th>' : ''}</tr>
${pages
  .map(
    (p) => `<tr><td style="${cell};font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px">${esc(p.page)}</td><td style="${num}">${n(p.views)}</td>${hadDayBefore ? `<td style="${num};color:#62656d">${n(p.before)}</td>` : ''}</tr>`,
  )
  .join('\n')}
</table>`
    : '<p style="margin:0 0 24px">No pages were viewed.</p>'
}
${notes.map((s) => `<p style="margin:0 0 10px;color:#62656d;font-size:13px">${esc(s)}</p>`).join('\n')}
<p style="margin:24px 0 0"><a href="${esc(o.siteUrl)}" style="color:#3a63c8">${esc(o.siteUrl.replace(/^https?:\/\//, ''))}</a></p>
</div>
</body>
</html>
`;
  return { kind: 'daily_report', subject, text, html };
}
