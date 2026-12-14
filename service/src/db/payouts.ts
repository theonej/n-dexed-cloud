// Payouts of machine owners' earnings (payouts/service.ts): at most one per
// account per month, under the account, keyed by the month's payout run, so a
// run that starts again cannot pay an account twice. A payout starts pending,
// when it is recorded before its Stripe transfer is made, and ends paid (with
// the transfer's id) or failed (with Stripe's reason). A failed payout's
// amount is owed again, and is paid with a later month's.
//
// The monthly run itself is claimed by one task, like the daily report
// (db/stats.ts): a conditional write with a lease, which another task can
// take over once it lapses, until the run is marked done.

import { GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { nowIso } from '../util.js';
import { type Db, isConditionFailed } from './client.js';
import { key, pk } from './table.js';

/** pending: recorded, its transfer being made. paid: transferred to the owner's Stripe account. failed: Stripe refused it; owed again. */
export type PayoutStatus = 'pending' | 'paid' | 'failed';

export interface Payout {
  /** "po_" and the run's month: po_202612. Unique within the account. */
  payoutId: string;
  accountId: string;
  /** The month of the payout run that made it, YYYY-MM. */
  month: string;
  /** Whole cents, in micros. */
  amountMicros: number;
  currency: 'usd';
  status: PayoutStatus;
  /** It pays earnings from days up to and including this one (YYYY-MM-DD), less what earlier payouts paid. */
  through: string;
  /** The owner's Stripe account. */
  destination: string;
  /** The transfer group the transfer is made with, which finds it again in Stripe. */
  transferGroup: string;
  /** Tries at making the transfer. */
  attempts: number;
  transferId?: string;
  /** Why Stripe refused it. */
  failureCode?: string;
  failureMessage?: string;
  createdAt: string;
  updatedAt: string;
  paidAt?: string;
  failedAt?: string;
}

const ATTRS = [
  'payoutId', 'accountId', 'month', 'amountMicros', 'currency', 'status', 'through', 'destination', 'transferGroup',
  'attempts', 'transferId', 'failureCode', 'failureMessage', 'createdAt', 'updatedAt', 'paidAt', 'failedAt',
] as const;

export const PAYOUT_ID = /^po_\d{6}$/;

export function payoutId(month: string): string {
  return `po_${month.replace('-', '')}`;
}

export interface PayoutRun {
  month: string;
  attempts: number;
  leaseUntil: string;
  doneAt?: string;
  /** What the run did, once done. */
  paid?: number;
  failed?: number;
}

export class PayoutRepo {
  constructor(private readonly db: Db) {}

  /** Records a payout; false if the account has one for that month already. */
  async create(p: Payout): Promise<boolean> {
    try {
      await this.db.doc.send(
        new PutCommand({
          TableName: this.db.table,
          Item: { ...key.payout(p.accountId, p.payoutId), type: 'payout', ...p },
          ConditionExpression: 'attribute_not_exists(PK)',
        }),
      );
      return true;
    } catch (err) {
      if (isConditionFailed(err)) return false;
      throw err;
    }
  }

  async get(accountId: string, id: string): Promise<Payout | null> {
    const out = await this.db.doc.send(new GetCommand({ TableName: this.db.table, Key: key.payout(accountId, id), ConsistentRead: true }));
    return out.Item ? toPayout(out.Item) : null;
  }

  /** The account's payouts, newest first. There is at most one a month. */
  async list(accountId: string): Promise<Payout[]> {
    const items: Payout[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const out = await this.db.doc.send(
        new QueryCommand({
          TableName: this.db.table,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
          ExpressionAttributeValues: { ':pk': pk.account(accountId), ':prefix': 'PAYOUT#' },
          ScanIndexForward: false,
          ConsistentRead: true,
          ExclusiveStartKey: start,
        }),
      );
      items.push(...(out.Items ?? []).map(toPayout));
      start = out.LastEvaluatedKey;
    } while (start);
    return items;
  }

  /** Counts a try at a pending payout's transfer; returns the count, or null if it is no longer pending. */
  async startAttempt(accountId: string, id: string): Promise<number | null> {
    const out = await this.change(accountId, id, 'SET updatedAt = :now ADD attempts :one', { ':one': 1 });
    return out ? out.attempts : null;
  }

  async markPaid(accountId: string, id: string, transferId: string): Promise<Payout | null> {
    return this.change(accountId, id, 'SET #st = :paid, transferId = :t, paidAt = :now, updatedAt = :now', { ':paid': 'paid', ':t': transferId });
  }

  async markFailed(accountId: string, id: string, code: string, message: string): Promise<Payout | null> {
    return this.change(accountId, id, 'SET #st = :failed, failureCode = :code, failureMessage = :msg, failedAt = :now, updatedAt = :now', {
      ':failed': 'failed',
      ':code': code,
      ':msg': message.slice(0, 500),
    });
  }

  /**
   * Claims a month's payout run, for leaseMs: false if it is done, or another
   * task holds it. A claim whose lease ran out before the run was done can be
   * taken again.
   */
  async claimRun(month: string, leaseMs: number, now = Date.now()): Promise<boolean> {
    try {
      await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.payoutRun(month),
          UpdateExpression: 'SET leaseUntil = :until, #m = :month ADD attempts :one',
          ConditionExpression: 'attribute_not_exists(PK) OR (attribute_not_exists(doneAt) AND leaseUntil < :now)',
          ExpressionAttributeNames: { '#m': 'month' },
          ExpressionAttributeValues: { ':until': nowIso(now + leaseMs), ':now': nowIso(now), ':one': 1, ':month': month },
        }),
      );
      return true;
    } catch (err) {
      if (isConditionFailed(err)) return false;
      throw err;
    }
  }

  async finishRun(month: string, counts: { paid: number; failed: number }, at = nowIso()): Promise<void> {
    await this.db.doc.send(
      new UpdateCommand({
        TableName: this.db.table,
        Key: key.payoutRun(month),
        UpdateExpression: 'SET doneAt = :at, paid = :paid, failed = :failed',
        ExpressionAttributeValues: { ':at': at, ':paid': counts.paid, ':failed': counts.failed },
      }),
    );
  }

  async run(month: string): Promise<PayoutRun | null> {
    const { Item } = await this.db.doc.send(new GetCommand({ TableName: this.db.table, Key: key.payoutRun(month), ConsistentRead: true }));
    if (!Item) return null;
    return {
      month,
      attempts: Number(Item.attempts ?? 0),
      leaseUntil: String(Item.leaseUntil),
      ...(Item.doneAt ? { doneAt: String(Item.doneAt), paid: Number(Item.paid ?? 0), failed: Number(Item.failed ?? 0) } : {}),
    };
  }

  /** Changes a payout that is still pending; null if it is not. */
  private async change(accountId: string, id: string, update: string, values: Record<string, unknown>): Promise<Payout | null> {
    try {
      const out = await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.payout(accountId, id),
          UpdateExpression: update,
          ConditionExpression: 'attribute_exists(PK) AND #st = :pending',
          ExpressionAttributeNames: { '#st': 'status' },
          ExpressionAttributeValues: { ':now': nowIso(), ':pending': 'pending', ...values },
          ReturnValues: 'ALL_NEW',
        }),
      );
      return toPayout(out.Attributes!);
    } catch (err) {
      if (isConditionFailed(err)) return null;
      throw err;
    }
  }
}

function toPayout(item: Record<string, unknown>): Payout {
  const p: Record<string, unknown> = {};
  for (const a of ATTRS) if (item[a] !== undefined) p[a] = item[a];
  return p as unknown as Payout;
}
