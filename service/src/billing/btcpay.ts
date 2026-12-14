// Bitcoin payments, through a BTCPay Server store (Greenfield API): an
// invoice priced in dollars, paid on-chain or over Lightning to the store's
// own wallet. BTCPay signs its webhooks with the webhook's secret
// (BTCPay-Sig: sha256=HMAC of the body). A webhook is only a nudge: the
// invoice is then read from the store itself, which says whether it settled.

import { createHmac, timingSafeEqual } from 'node:crypto';
import type { CheckoutRequest, ProviderCheckout, ProviderPayment } from './provider.js';
import { ProviderError } from './provider.js';

/** How long an invoice can be paid. */
export const BTCPAY_INVOICE_MINUTES = 30;
const TIMEOUT_MS = 15_000;

export interface BtcPayConfig {
  /** The server's address, such as https://btcpay.example.com. */
  url: string;
  storeId: string;
  /** A Greenfield API key with the store's invoice permissions (btcpay.store.cancreateinvoice, btcpay.store.canviewinvoices). */
  apiKey: string;
  /** The secret of the store's webhook. */
  webhookSecret: string;
}

/** The part of an invoice this service reads. */
export interface BtcPayInvoice {
  id: string;
  storeId?: string;
  status: 'New' | 'Processing' | 'Expired' | 'Invalid' | 'Settled';
  amount: string;
  currency: string;
  checkoutLink?: string;
  metadata?: Record<string, unknown> | null;
}

export interface BtcPayEvent {
  type: string;
  invoiceId?: string;
  storeId?: string;
}

export class BtcPayGateway {
  constructor(private readonly config: BtcPayConfig) {}

  async createCheckout(r: CheckoutRequest): Promise<ProviderCheckout> {
    const invoice = await this.call<BtcPayInvoice>('POST', '', {
      amount: (r.amountCents / 100).toFixed(2),
      currency: 'USD',
      metadata: {
        orderId: r.paymentId,
        paymentId: r.paymentId,
        accountId: r.accountId,
        itemDesc: 'n-dexed network credit',
      },
      checkout: {
        redirectURL: r.returnUrl,
        redirectAutomatically: true,
        expirationMinutes: BTCPAY_INVOICE_MINUTES,
      },
    });
    if (!invoice.id || !invoice.checkoutLink) throw new ProviderError('BTCPay returned an invoice without an id or checkout link');
    return { ref: invoice.id, url: invoice.checkoutLink };
  }

  async getInvoice(ref: string): Promise<ProviderPayment> {
    return invoicePayment(await this.call<BtcPayInvoice>('GET', `/${encodeURIComponent(ref)}`));
  }

  /** Checks a webhook's BTCPay-Sig header against the raw body and returns the event. */
  verify(raw: Buffer, header: string | undefined): BtcPayEvent {
    if (!header?.startsWith('sha256=')) throw new Error('no BTCPay-Sig header');
    const given = Buffer.from(header.slice('sha256='.length), 'hex');
    const expected = createHmac('sha256', this.config.webhookSecret).update(raw).digest();
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new Error('the signature does not match');
    const event = JSON.parse(raw.toString('utf8')) as BtcPayEvent;
    if (!event || typeof event.type !== 'string') throw new Error('not an event');
    return event;
  }

  /** Whether an event is about this store: one server can send several stores' events to one address. */
  isOurs(event: BtcPayEvent): boolean {
    return event.storeId === undefined || event.storeId === this.config.storeId;
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const url = `${this.config.url}/api/v1/stores/${encodeURIComponent(this.config.storeId)}/invoices${path}`;
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: {
          authorization: `token ${this.config.apiKey}`,
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new ProviderError(`BTCPay Server could not be reached: ${(err as Error).message}`);
    }
    const data = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
    if (!res.ok || !data) {
      throw new ProviderError(`BTCPay Server answered HTTP ${res.status}: ${data?.message ?? 'no details'}`, res.status);
    }
    return data;
  }
}

/** Where an invoice stands, as a payment. */
export function invoicePayment(i: BtcPayInvoice): ProviderPayment {
  const status = ({ New: 'pending', Processing: 'processing', Settled: 'paid', Expired: 'expired', Invalid: 'failed' } as const)[i.status];
  const amount = Number(i.amount);
  const meta = i.metadata ?? {};
  return {
    ref: i.id,
    status: status ?? 'pending',
    amountCents: Number.isFinite(amount) ? Math.round(amount * 100) : null,
    currency: typeof i.currency === 'string' ? i.currency.toLowerCase() : null,
    paymentId: typeof meta.paymentId === 'string' ? meta.paymentId : undefined,
    accountId: typeof meta.accountId === 'string' ? meta.accountId : undefined,
  };
}
