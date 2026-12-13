// Counts page views and sign-ups for the daily report (stats/report.ts). Views
// are kept in memory and added to the day's totals about once a minute, so a
// busy page costs one write a minute per task, not one per view. Sign-ups are
// written at once. Nothing about the visitor is kept: a view adds one to its
// page's count, or to the bots' count for known bots and programs.

import type { FastifyBaseLogger } from 'fastify';
import type { StatsRepo } from '../db/stats.js';
import { dayPeriod } from '../util.js';

/** How often views reach the database. */
export const FLUSH_INTERVAL_MS = 60_000;

/**
 * Crawlers, link previews, uptime checks and HTTP libraries, by their
 * User-Agent. A request without one counts as a program too.
 */
const BOT = /bot|crawl|spider|slurp|archiver|preview|facebookexternalhit|embedly|monitor|uptime|pingdom|lighthouse|headless|scan|curl|wget|python|httpx|aiohttp|go-http|java\/|okhttp|node-fetch|undici|axios|libwww|postman|insomnia/i;

export function isBot(userAgent: string | undefined): boolean {
  return !userAgent || BOT.test(userAgent);
}

interface Pending {
  views: Map<string, number>;
  bots: number;
}

export class TrafficCounter {
  /** Counts not yet written, by UTC day. */
  private pending = new Map<string, Pending>();
  private timer: NodeJS.Timeout | undefined;
  private flushing: Promise<void> | undefined;

  constructor(
    private readonly repo: StatsRepo,
    private readonly log: FastifyBaseLogger,
  ) {}

  /** Counts a view of a page: its route, such as "/pricing". */
  view(page: string, userAgent: string | undefined, now = Date.now()): void {
    const day = dayPeriod(now);
    let p = this.pending.get(day);
    if (!p) this.pending.set(day, (p = { views: new Map(), bots: 0 }));
    if (isBot(userAgent)) p.bots++;
    else p.views.set(page, (p.views.get(page) ?? 0) + 1);
  }

  /** Counts a new account, in the background: a failure is logged, never shown to the person signing up. */
  signup(now = Date.now()): void {
    this.repo.add(dayPeriod(now), { signups: 1 }).catch((err: unknown) => this.log.error({ err }, 'could not count a sign-up'));
  }

  /** Starts writing views every minute, and records when counting began. */
  start(): void {
    this.repo.begin().catch((err: unknown) => this.log.error({ err }, 'could not record when counting began'));
    this.timer = setInterval(() => void this.flush(), FLUSH_INTERVAL_MS);
    this.timer.unref();
  }

  /** Stops the timer and writes what is left. */
  async stop(): Promise<void> {
    clearInterval(this.timer);
    await this.flush();
  }

  /** Writes the views counted so far. Counts that fail to write are kept for the next try. */
  async flush(): Promise<void> {
    if (this.flushing) await this.flushing;
    const batch = this.pending;
    if (!batch.size) return;
    this.pending = new Map();
    this.flushing = (async () => {
      for (const [day, counts] of batch) {
        try {
          await this.repo.add(day, counts);
        } catch (err) {
          this.log.error({ err, day }, 'could not write page views; keeping them for the next try');
          this.merge(day, counts);
        }
      }
    })();
    try {
      await this.flushing;
    } finally {
      this.flushing = undefined;
    }
  }

  private merge(day: string, counts: Pending): void {
    let p = this.pending.get(day);
    if (!p) this.pending.set(day, (p = { views: new Map(), bots: 0 }));
    for (const [page, n] of counts.views) p.views.set(page, (p.views.get(page) ?? 0) + n);
    p.bots += counts.bots;
  }
}
