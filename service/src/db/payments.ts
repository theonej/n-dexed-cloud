// Payments that add prepaid credit to an account: one item each, under the
// account, so deleting the account deletes them too. A payment starts
// pending, when its checkout is made with Stripe or BTCPay Server, and the
// provider's word moves it on (billing/service.ts). Crediting moves it to
// paid and adds its amount to the balance in one transaction, conditional on
// it not being paid already, so a webhook delivered twice credits once.

import { randomBytes } from 'node:crypto';
import { DeleteCommand, GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { nowIso } from '../util.js';
import { type Db, isConditionFailed } from './client.js';
import { key, pk } from './table.js';

export type PaymentMethod = 'card' | 'bitcoin';
export type PaymentProvider = 'stripe' | 'btcpay';
/**
 * pending: waiting for the payer. processing: paid, waiting to clear (a
 * Bitcoin transaction's confirmations, a bank debit). paid: credited.
 * expired: the checkout ended unpaid. failed: the payment did not go through.
 */
export type PaymentStatus = 'pending' | 'processing' | 'paid' | 'expired' | 'failed';

export interface Payment {
  paymentId: string;
  accountId: string;
  method: PaymentMethod;
  provider: PaymentProvider;
  /** What the payment adds to the balance, in micros. Whole cents. */
  amountMicros: number;
  currency: 'usd';
  status: PaymentStatus;
  /** The provider's id for it: a Checkout Session (cs_…) or a BTCPay invoice. */
  providerRef?: string;
  /** Where the payer pays, while the checkout is open. */
  checkoutUrl?: string;
  createdAt: string;
  updatedAt: string;
  paidAt?: string;
}

const ATTRS = [
  'paymentId', 'accountId', 'method', 'provider', 'amountMicros', 'currency', 'status', 'providerRef', 'checkoutUrl',
  'createdAt', 'updatedAt', 'paidAt',
] as const;

/** "pay_" and 20 hex digits: the time, then random, so the account's payments sort by when they were made. */
export const PAYMENT_ID = /^pay_[0-9a-f]{20}$/;

export function newPaymentId(now = Date.now()): string {
  return `pay_${now.toString(16).padStart(12, '0')}${randomBytes(4).toString('hex')}`;
}

export type CreditResult = 'credited' | 'already_paid' | 'not_found';

export class PaymentRepo {
  constructor(private readonly db: Db) {}

  async create(p: Payment): Promise<void> {
    await this.db.doc.send(
      new PutCommand({
        TableName: this.db.table,
        Item: { ...key.payment(p.accountId, p.paymentId), type: 'payment', ...p },
        ConditionExpression: 'attribute_not_exists(PK)',
      }),
    );
  }

  async get(accountId: string, paymentId: string): Promise<Payment | null> {
    const out = await this.db.doc.send(
      new GetCommand({ TableName: this.db.table, Key: key.payment(accountId, paymentId), ConsistentRead: true }),
    );
    return out.Item ? toPayment(out.Item) : null;
  }

  /** Removes a payment whose checkout could not be made, so it never shows. */
  async remove(accountId: string, paymentId: string): Promise<void> {
    await this.db.doc.send(new DeleteCommand({ TableName: this.db.table, Key: key.payment(accountId, paymentId) }));
  }

  /** The account's payments, newest first. */
  async list(accountId: string, limit: number, cursor?: Record<string, unknown>) {
    // A cursor is client input: only accept one that points into this account's payments.
    const valid = cursor && cursor.PK === pk.account(accountId) && typeof cursor.SK === 'string' && cursor.SK.startsWith('PAYMENT#');
    const out = await this.db.doc.send(
      new QueryCommand({
        TableName: this.db.table,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: { ':pk': pk.account(accountId), ':prefix': 'PAYMENT#' },
        ScanIndexForward: false,
        Limit: limit,
        ExclusiveStartKey: valid ? { PK: cursor.PK, SK: cursor.SK } : undefined,
      }),
    );
    return { payments: (out.Items ?? []).map(toPayment), next: out.LastEvaluatedKey };
  }

  /** Records the provider's checkout for a pending payment. */
  async setCheckout(accountId: string, paymentId: string, providerRef: string, checkoutUrl: string): Promise<Payment | null> {
    return this.change(accountId, paymentId, 'SET providerRef = :ref, checkoutUrl = :url, updatedAt = :now', '#st = :pending', {
      ':ref': providerRef,
      ':url': checkoutUrl,
      ':pending': 'pending',
    });
  }

  /**
   * Moves a payment that is not paid to another status that is not paid.
   * Returns null when it is paid already, or has that status, or is gone.
   */
  async setStatus(accountId: string, paymentId: string, status: Exclude<PaymentStatus, 'paid'>): Promise<Payment | null> {
    const remove = status === 'expired' || status === 'failed' ? ' REMOVE checkoutUrl' : '';
    return this.change(accountId, paymentId, `SET #st = :status, updatedAt = :now${remove}`, '#st <> :paid AND #st <> :status', {
      ':status': status,
      ':paid': 'paid',
    });
  }

  /**
   * Marks the payment paid and adds its amount to the account's balance, in
   * one transaction. A payment that expired or failed can still be credited:
   * a late Bitcoin payment settles after its invoice expired, for one.
   */
  async credit(p: Payment): Promise<CreditResult> {
    const now = nowIso();
    try {
      await this.db.doc.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: this.db.table,
                Key: key.payment(p.accountId, p.paymentId),
                UpdateExpression: 'SET #st = :paid, paidAt = :now, updatedAt = :now REMOVE checkoutUrl',
                ConditionExpression: 'attribute_exists(PK) AND #st <> :paid',
                ExpressionAttributeNames: { '#st': 'status' },
                ExpressionAttributeValues: { ':paid': 'paid', ':now': now },
              },
            },
            {
              Update: {
                TableName: this.db.table,
                Key: key.account(p.accountId),
                UpdateExpression: 'ADD balanceMicros :amount, creditedMicros :amount',
                ConditionExpression: 'attribute_exists(PK)',
                ExpressionAttributeValues: { ':amount': p.amountMicros },
              },
            },
          ],
        }),
      );
      return 'credited';
    } catch (err) {
      const reasons = (err as { name?: string; CancellationReasons?: { Code?: string }[] }).CancellationReasons;
      if ((err as Error).name !== 'TransactionCanceledException' || !reasons) throw err;
      if (reasons[1]?.Code === 'ConditionalCheckFailed') return 'not_found';
      if (reasons[0]?.Code === 'ConditionalCheckFailed') {
        const current = await this.get(p.accountId, p.paymentId);
        return current ? 'already_paid' : 'not_found';
      }
      throw err;
    }
  }

  private async change(
    accountId: string,
    paymentId: string,
    update: string,
    condition: string,
    values: Record<string, unknown>,
  ): Promise<Payment | null> {
    try {
      const out = await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.payment(accountId, paymentId),
          UpdateExpression: update,
          ConditionExpression: `attribute_exists(PK) AND ${condition}`,
          ExpressionAttributeNames: { '#st': 'status' },
          ExpressionAttributeValues: { ':now': nowIso(), ...values },
          ReturnValues: 'ALL_NEW',
        }),
      );
      return toPayment(out.Attributes!);
    } catch (err) {
      if (isConditionFailed(err)) return null;
      throw err;
    }
  }
}

function toPayment(item: Record<string, unknown>): Payment {
  const p: Record<string, unknown> = {};
  for (const a of ATTRS) if (item[a] !== undefined) p[a] = item[a];
  return p as unknown as Payment;
}
