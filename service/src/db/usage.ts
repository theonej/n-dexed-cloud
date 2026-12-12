import { GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { dayPeriod, hourPeriod, nowIso } from '../util.js';
import type { Db } from './client.js';
import type { MachineRepo } from './machines.js';
import { key, pk } from './table.js';

export type RequestOutcome =
  /** The machine answered with 2xx and the response reached the client. */
  | 'completed'
  /** The machine answered with an error status. */
  | 'upstream_error'
  /** The machine's connection broke while the response was being sent. */
  | 'upstream_failed'
  /** The client disconnected before the response was complete. */
  | 'client_closed';

/** One proxied request, as recorded for usage statistics. */
export interface UsageEvent {
  requestId: string;
  accountId: string;
  machineId: string;
  apiKeyId?: string;
  /** Model the machine reported serving. */
  model?: string;
  route: 'chat.completions' | 'completions';
  stream: boolean;
  outcome: RequestOutcome;
  httpStatus: number;
  promptTokens: number;
  completionTokens: number;
  /**
   * False when the machine sent no usage figures (for example, the client
   * disconnected mid-stream). Then completionTokens counts streamed chunks,
   * an approximation, and promptTokens is 0.
   */
  usageReported: boolean;
  startedAt: number;
  durationMs: number;
  timeToFirstByteMs?: number;
}

export interface UsageBucket {
  period: string;
  requests: number;
  errors: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** Sum of request durations, for average latency. */
  durationMs: number;
}

export type Granularity = 'hour' | 'day';

const SK_PREFIX: Record<Granularity, string> = { hour: 'USAGE#H#', day: 'USAGE#D#' };
const COUNTERS = ['requests', 'errors', 'promptTokens', 'completionTokens', 'totalTokens', 'durationMs'] as const;
type Counter = (typeof COUNTERS)[number];
/** Tries per usage report; each try loses only to a report that changed the record. */
const MAX_REPORT_ATTEMPTS = 10;

/** Token counts sent to POST /v1/requests/:id/usage. */
export interface UsageReport {
  promptTokens: number;
  completionTokens: number;
}

export type ReportResult =
  /** The record now holds the reported figures. */
  | { status: 'updated'; record: Record<string, unknown> }
  /** It held them already. */
  | { status: 'unchanged'; record: Record<string, unknown> }
  /** The machine reported other figures itself; those stand. */
  | { status: 'machine_reported'; record: Record<string, unknown> }
  /** Other reports kept changing the record. */
  | { status: 'contended' }
  | { status: 'not_found' };

export class UsageRepo {
  constructor(
    private readonly db: Db,
    private readonly machines: MachineRepo,
    private readonly recordTtlDays: number,
  ) {}

  /**
   * Persists one request: a request record (expires after recordTtlDays),
   * hourly and daily rollups for the machine, a daily rollup for the account,
   * and the machine's lifetime totals. Rollups use atomic ADD, so concurrent
   * writers from any number of tasks add up correctly.
   */
  async record(e: UsageEvent): Promise<void> {
    const counters = {
      requests: 1,
      errors: e.outcome === 'completed' ? 0 : 1,
      promptTokens: e.promptTokens,
      completionTokens: e.completionTokens,
      totalTokens: e.promptTokens + e.completionTokens,
      durationMs: e.durationMs,
    };
    const startedIso = nowIso(e.startedAt);
    const recordKey = { PK: pk.machine(e.machineId), SK: `REQ#${startedIso}#${e.requestId}` };
    const expiresAt = this.expiry(e.startedAt, 1);
    await Promise.all([
      this.db.doc.send(
        new PutCommand({
          TableName: this.db.table,
          Item: {
            ...recordKey,
            type: 'request',
            ...e,
            startedAt: startedIso,
            totalTokens: e.promptTokens + e.completionTokens,
            expiresAt,
          },
        }),
      ),
      // Finds the record by request id alone, for GET and POST /v1/requests/:id.
      this.db.doc.send(
        new PutCommand({
          TableName: this.db.table,
          Item: { ...key.request(e.requestId), type: 'requestRef', accountId: e.accountId, recordKey, expiresAt },
        }),
      ),
      ...this.rollups(e.accountId, e.machineId, e.startedAt, counters).map((u) => this.db.doc.send(new UpdateCommand(u))),
      this.machines.addUsage(e.machineId, {
        requests: 1,
        promptTokens: e.promptTokens,
        completionTokens: e.completionTokens,
      }),
    ]);
  }

  /**
   * A request's record, if it belongs to the account. The record is written
   * a moment after the request ends, so a lookup right after may miss it.
   */
  async getRequest(accountId: string, requestId: string): Promise<{ key: { PK: string; SK: string }; item: Record<string, unknown> } | null> {
    const ref = (
      await this.db.doc.send(new GetCommand({ TableName: this.db.table, Key: key.request(requestId), ConsistentRead: true }))
    ).Item;
    if (!ref || ref.accountId !== accountId) return null;
    const recordKey = ref.recordKey as { PK: string; SK: string };
    const item = (await this.db.doc.send(new GetCommand({ TableName: this.db.table, Key: recordKey, ConsistentRead: true }))).Item;
    return item ? { key: recordKey, item } : null;
  }

  /**
   * Replaces a request's token counts with reported ones, and corrects every
   * total that counted the old figures: the hourly and daily rollups, the
   * account's daily rollup and the machine's lifetime totals. One transaction
   * does all of it, conditional on the record being unchanged since it was
   * read, so concurrent reports cannot count twice.
   *
   * Figures the machine sent in its response stand; estimates (a client
   * disconnected mid-stream) and earlier reports can be replaced.
   */
  async reportUsage(accountId: string, requestId: string, report: UsageReport): Promise<ReportResult> {
    for (let attempt = 1; ; attempt++) {
      const found = await this.getRequest(accountId, requestId);
      if (!found) return { status: 'not_found' };
      const r = found.item;
      const old = { promptTokens: r.promptTokens as number, completionTokens: r.completionTokens as number };
      const same = old.promptTokens === report.promptTokens && old.completionTokens === report.completionTokens;
      if (r.usageReported === true && same) return { status: 'unchanged', record: r };
      if (r.usageReported === true && r.reportedAt === undefined) return { status: 'machine_reported', record: r };

      const machineId = r.machineId as string;
      const delta = {
        promptTokens: report.promptTokens - old.promptTokens,
        completionTokens: report.completionTokens - old.completionTokens,
        totalTokens: report.promptTokens + report.completionTokens - old.promptTokens - old.completionTokens,
      };
      const reportedAt = nowIso();
      try {
        await this.db.doc.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Update: {
                  TableName: this.db.table,
                  Key: found.key,
                  UpdateExpression:
                    'SET promptTokens = :p, completionTokens = :c, totalTokens = :t, usageReported = :yes, reportedAt = :at',
                  ConditionExpression: 'promptTokens = :oldP AND completionTokens = :oldC AND usageReported = :oldReported',
                  ExpressionAttributeValues: {
                    ':p': report.promptTokens,
                    ':c': report.completionTokens,
                    ':t': report.promptTokens + report.completionTokens,
                    ':yes': true,
                    ':at': reportedAt,
                    ':oldP': old.promptTokens,
                    ':oldC': old.completionTokens,
                    ':oldReported': r.usageReported,
                  },
                },
              },
              ...this.rollups(accountId, machineId, Date.parse(r.startedAt as string), delta).map((Update) => ({ Update })),
              { Update: this.machines.tokenCorrection(machineId, delta) },
            ],
          }),
        );
      } catch (err) {
        const reasons = (err as { name?: string; CancellationReasons?: { Code?: string }[] }).CancellationReasons;
        if ((err as Error).name !== 'TransactionCanceledException' || !reasons) throw err;
        // The machine item is gone: its account is being deleted.
        if (reasons.at(-1)?.Code === 'ConditionalCheckFailed') return { status: 'not_found' };
        // Another report changed the record first: start again from what it holds now.
        if (reasons[0]?.Code === 'ConditionalCheckFailed') {
          if (attempt < MAX_REPORT_ATTEMPTS) continue;
          return { status: 'contended' };
        }
        throw err;
      }
      return {
        status: 'updated',
        record: { ...r, ...report, totalTokens: report.promptTokens + report.completionTokens, usageReported: true, reportedAt },
      };
    }
  }

  /** The rollup updates that count a request: machine by hour and by day, account by day. */
  private rollups(accountId: string, machineId: string, startedAt: number, counters: Partial<Record<Counter, number>>) {
    const names = Object.keys(counters) as Counter[];
    const update = (pkValue: string, g: Granularity, period: string, expiresAt?: number) => {
      const forMachine = pkValue.startsWith('MACHINE#');
      return {
        TableName: this.db.table,
        Key: { PK: pkValue, SK: SK_PREFIX[g] + period },
        // The SET part makes the item complete even if this update creates it.
        UpdateExpression:
          'SET #type = :type, granularity = :g, period = :p, accountId = :acct' +
          (forMachine ? ', machineId = :mid' : '') +
          (expiresAt ? ', expiresAt = :exp' : '') +
          ' ADD ' +
          names.map((c) => `${c} :${c}`).join(', '),
        ExpressionAttributeNames: { '#type': 'type' },
        ExpressionAttributeValues: {
          ':type': 'usage',
          ':g': g,
          ':p': period,
          ':acct': accountId,
          ...(forMachine ? { ':mid': machineId } : {}),
          ...(expiresAt ? { ':exp': expiresAt } : {}),
          ...Object.fromEntries(names.map((c) => [`:${c}`, counters[c]])),
        },
      };
    };
    return [
      update(pk.machine(machineId), 'hour', hourPeriod(startedAt), this.expiry(startedAt, 4)),
      update(pk.machine(machineId), 'day', dayPeriod(startedAt)),
      update(pk.account(accountId), 'day', dayPeriod(startedAt)),
    ];
  }

  /** TTL, in epoch seconds, for items about a request: request records keep for recordTtlDays, hourly rollups for a multiple. */
  private expiry(startedAt: number, multiple: number): number {
    return Math.floor(startedAt / 1000) + this.recordTtlDays * multiple * 86_400;
  }

  machineBuckets(machineId: string, g: Granularity, from: string, to: string) {
    return this.buckets(pk.machine(machineId), g, from, to);
  }

  accountBuckets(accountId: string, from: string, to: string) {
    return this.buckets(pk.account(accountId), 'day', from, to);
  }

  /** Rollups whose period lies in [from, to], both inclusive, as period strings. */
  private async buckets(pkValue: string, g: Granularity, from: string, to: string): Promise<UsageBucket[]> {
    const out: UsageBucket[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const page = await this.db.doc.send(
        new QueryCommand({
          TableName: this.db.table,
          KeyConditionExpression: 'PK = :pk AND SK BETWEEN :a AND :b',
          ExpressionAttributeValues: { ':pk': pkValue, ':a': SK_PREFIX[g] + from, ':b': SK_PREFIX[g] + to },
          ExclusiveStartKey: start,
        }),
      );
      for (const i of page.Items ?? []) {
        const b = { period: i.period as string } as UsageBucket;
        for (const c of COUNTERS) b[c] = (i[c] as number | undefined) ?? 0;
        out.push(b);
      }
      start = page.LastEvaluatedKey;
    } while (start);
    return out;
  }

  /** A machine's request records, newest first. */
  async machineRequests(machineId: string, limit: number, cursor?: Record<string, unknown>) {
    // A cursor is client input: only accept one that points into this machine's records.
    const valid =
      cursor && cursor.PK === pk.machine(machineId) && typeof cursor.SK === 'string' && cursor.SK.startsWith('REQ#');
    const out = await this.db.doc.send(
      new QueryCommand({
        TableName: this.db.table,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: { ':pk': pk.machine(machineId), ':prefix': 'REQ#' },
        ScanIndexForward: false,
        Limit: limit,
        ExclusiveStartKey: valid ? { PK: cursor.PK, SK: cursor.SK } : undefined,
      }),
    );
    return { records: (out.Items ?? []).map(requestView), next: out.LastEvaluatedKey };
  }
}

/** A request record as the API returns it: without the table's own attributes. */
export function requestView(item: Record<string, unknown>): Record<string, unknown> {
  const { PK: _pk, SK: _sk, type: _t, expiresAt: _e, ...rest } = item;
  return rest;
}

export function sumBuckets(buckets: UsageBucket[]): Omit<UsageBucket, 'period'> {
  const total = { requests: 0, errors: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0, durationMs: 0 };
  for (const b of buckets) for (const c of COUNTERS) total[c] += b[c];
  return total;
}
