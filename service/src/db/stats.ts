// Site statistics: page views and sign-ups, counted per UTC day, and the
// daily report about them. Only counts are kept: no addresses, cookies or
// other trace of who viewed a page.
//
//   Item              PK      SK
//   Day's counts      STATS   DAY#<yyyy-mm-dd>     "view <path>" per page, bots, signups
//   Counting began    STATS   SINCE                since: ISO time
//   Report claim      STATS   REPORT#<yyyy-mm-dd>  leaseUntil, attempts, sentAt
//
// Counts are added with ADD, so every task adds its own without reading
// first. A report is claimed with a conditional write, so one task sends it.

import { GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { nowIso } from '../util.js';
import { type Db, batchGet, isConditionFailed } from './client.js';

const PK = 'STATS';
const VIEW = 'view ';
const BOTS = 'bots';
const SIGNUPS = 'signups';
/** Report claims expire a while after their day. */
const REPORT_TTL_DAYS = 90;

/** One day's counts. */
export interface DayStats {
  day: string;
  /** Page views by page (the route, such as "/pricing"), people only. */
  views: Record<string, number>;
  /** Pages fetched by known bots and programs, all pages together. */
  bots: number;
  signups: number;
}

/** What to add to a day: views per page, bot views, sign-ups. */
export interface DayCounts {
  views?: Map<string, number>;
  bots?: number;
  signups?: number;
}

export class StatsRepo {
  constructor(private readonly db: Db) {}

  /** Adds counts to a day's totals. */
  async add(day: string, counts: DayCounts): Promise<void> {
    const adds: [string, number][] = [...(counts.views ?? [])].map(([path, n]) => [VIEW + path, n]);
    if (counts.bots) adds.push([BOTS, counts.bots]);
    if (counts.signups) adds.push([SIGNUPS, counts.signups]);
    const nonzero = adds.filter(([, n]) => n > 0);
    if (!nonzero.length) return;
    await this.db.doc.send(
      new UpdateCommand({
        TableName: this.db.table,
        Key: { PK, SK: `DAY#${day}` },
        UpdateExpression: `ADD ${nonzero.map((_, i) => `#a${i} :n${i}`).join(', ')}`,
        ExpressionAttributeNames: Object.fromEntries(nonzero.map(([name], i) => [`#a${i}`, name])),
        ExpressionAttributeValues: Object.fromEntries(nonzero.map(([, n], i) => [`:n${i}`, n])),
      }),
    );
  }

  /** The counts of the days asked for, in their order; a day with none has zeros. */
  async days(days: string[]): Promise<DayStats[]> {
    const items = await batchGet<Record<string, unknown>>(
      this.db,
      [...new Set(days)].map((d) => ({ PK, SK: `DAY#${d}` })),
    );
    const byDay = new Map(items.map((item) => [String(item.SK).slice(4), item]));
    return days.map((day) => {
      const item = byDay.get(day) ?? {};
      const views: Record<string, number> = {};
      for (const [name, value] of Object.entries(item)) {
        if (name.startsWith(VIEW) && typeof value === 'number') views[name.slice(VIEW.length)] = value;
      }
      return { day, views, bots: Number(item[BOTS] ?? 0), signups: Number(item[SIGNUPS] ?? 0) };
    });
  }

  /** Records when counting began, the first time only. Returns that time. */
  async begin(at = nowIso()): Promise<string> {
    try {
      await this.db.doc.send(
        new PutCommand({
          TableName: this.db.table,
          Item: { PK, SK: 'SINCE', since: at },
          ConditionExpression: 'attribute_not_exists(PK)',
        }),
      );
      return at;
    } catch (err) {
      if (!isConditionFailed(err)) throw err;
      return (await this.since()) ?? at;
    }
  }

  /** When counting began; null if it never has. */
  async since(): Promise<string | null> {
    const { Item } = await this.db.doc.send(new GetCommand({ TableName: this.db.table, Key: { PK, SK: 'SINCE' } }));
    return typeof Item?.since === 'string' ? Item.since : null;
  }

  /**
   * Claims the report of a day, for leaseMs: false if it was sent already, or
   * another task holds it. A claim whose lease ran out without the report
   * being sent can be taken again.
   */
  async claimReport(day: string, leaseMs: number, now = Date.now()): Promise<boolean> {
    try {
      await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: { PK, SK: `REPORT#${day}` },
          UpdateExpression: 'SET leaseUntil = :until, expiresAt = if_not_exists(expiresAt, :expires) ADD attempts :one',
          ConditionExpression: 'attribute_not_exists(PK) OR (attribute_not_exists(sentAt) AND leaseUntil < :now)',
          ExpressionAttributeValues: {
            ':until': nowIso(now + leaseMs),
            ':now': nowIso(now),
            ':one': 1,
            ':expires': Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000) + REPORT_TTL_DAYS * 86_400,
          },
        }),
      );
      return true;
    } catch (err) {
      if (isConditionFailed(err)) return false;
      throw err;
    }
  }

  async markReportSent(day: string, at = nowIso()): Promise<void> {
    await this.db.doc.send(
      new UpdateCommand({
        TableName: this.db.table,
        Key: { PK, SK: `REPORT#${day}` },
        UpdateExpression: 'SET sentAt = :at',
        ExpressionAttributeValues: { ':at': at },
      }),
    );
  }

  /** The report claim of a day, for tests and diagnosis. */
  async report(day: string): Promise<{ attempts: number; sentAt?: string; leaseUntil: string } | null> {
    const { Item } = await this.db.doc.send(new GetCommand({ TableName: this.db.table, Key: { PK, SK: `REPORT#${day}` } }));
    return Item ? { attempts: Number(Item.attempts ?? 0), leaseUntil: String(Item.leaseUntil), ...(Item.sentAt ? { sentAt: String(Item.sentAt) } : {}) } : null;
  }
}
