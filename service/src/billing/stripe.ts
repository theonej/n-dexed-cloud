// Card payments, through Stripe Checkout: Stripe's hosted payment page, so
// card details never reach this service. Calls Stripe's REST API directly,
// at a pinned API version, and checks webhook signatures as Stripe's SDKs do
// (https://docs.stripe.com/webhooks#verify-manually).
//
// Payment methods are left to Stripe (no payment_method_types), so the
// Dashboard decides which ones Checkout offers.

import { createHmac, timingSafeEqual } from 'node:crypto';
import type { CheckoutRequest, ProviderCheckout, ProviderPayment } from './provider.js';
import { ProviderError } from './provider.js';

/** The Stripe API version every call is made at. */
export const STRIPE_API_VERSION = '2026-09-30.endive';
/** Labels the Checkout flow in Stripe's Dashboard. */
export const STRIPE_INTEGRATION_ID = 'ndexed_credit_topup_qwhzkrma';
/** How long a checkout stays open; Stripe allows 30 minutes to 24 hours. */
export const STRIPE_CHECKOUT_MINUTES = 30;
/** Oldest webhook signature accepted, in seconds, against replays. */
export const STRIPE_SIGNATURE_TOLERANCE_SECONDS = 300;
const TIMEOUT_MS = 15_000;

export interface StripeConfig {
  /** A restricted key (rk_…) with write access to Checkout Sessions, or a secret key (sk_…). */
  secretKey: string;
  /** The webhook endpoint's signing secret (whsec_…). */
  webhookSecret: string;
  /** https://api.stripe.com; another address in tests. */
  apiUrl: string;
}

/** The part of a Checkout Session this service reads. */
export interface StripeSession {
  id: string;
  status: 'open' | 'complete' | 'expired' | null;
  payment_status: 'paid' | 'unpaid' | 'no_payment_required';
  amount_total: number | null;
  currency: string | null;
  url?: string | null;
  metadata?: Record<string, string> | null;
}

export interface StripeEvent {
  id: string;
  type: string;
  data: { object: StripeSession };
}

export class StripeGateway {
  constructor(private readonly config: StripeConfig) {}

  async createCheckout(r: CheckoutRequest): Promise<ProviderCheckout> {
    const form = new URLSearchParams({
      mode: 'payment',
      submit_type: 'pay',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': String(r.amountCents),
      'line_items[0][price_data][product_data][name]': 'n-dexed network credit',
      'line_items[0][price_data][product_data][description]': 'Prepaid credit for requests served by machines on the n-dexed network',
      success_url: r.returnUrl,
      cancel_url: r.cancelUrl,
      client_reference_id: r.accountId,
      'metadata[paymentId]': r.paymentId,
      'metadata[accountId]': r.accountId,
      'payment_intent_data[metadata][paymentId]': r.paymentId,
      'payment_intent_data[metadata][accountId]': r.accountId,
      expires_at: String(Math.floor(Date.now() / 1000) + STRIPE_CHECKOUT_MINUTES * 60),
      integration_identifier: STRIPE_INTEGRATION_ID,
      ...(r.email ? { customer_email: r.email } : {}),
    });
    const session = await this.call<StripeSession>('POST', '/v1/checkout/sessions', form, r.paymentId);
    if (!session.id || !session.url) throw new ProviderError('Stripe returned a Checkout Session without an id or address');
    return { ref: session.id, url: session.url };
  }

  async getSession(ref: string): Promise<ProviderPayment> {
    return sessionPayment(await this.call<StripeSession>('GET', `/v1/checkout/sessions/${encodeURIComponent(ref)}`));
  }

  /**
   * Checks a webhook's Stripe-Signature header against the raw body and
   * returns the event. Throws if the signature is missing, wrong or too old.
   */
  verify(raw: Buffer, header: string | undefined, now = Date.now()): StripeEvent {
    if (!header) throw new Error('no Stripe-Signature header');
    let timestamp: number | undefined;
    const signatures: string[] = [];
    for (const part of header.split(',')) {
      const [k, v] = part.split('=', 2) as [string, string | undefined];
      if (k.trim() === 't' && v) timestamp = Number(v);
      if (k.trim() === 'v1' && v) signatures.push(v.trim());
    }
    if (!timestamp || !Number.isInteger(timestamp) || signatures.length === 0) throw new Error('malformed Stripe-Signature header');
    if (Math.abs(now / 1000 - timestamp) > STRIPE_SIGNATURE_TOLERANCE_SECONDS) throw new Error('the signature is too old');
    const expected = createHmac('sha256', this.config.webhookSecret).update(`${timestamp}.`).update(raw).digest();
    const matches = signatures.some((s) => {
      const given = Buffer.from(s, 'hex');
      return given.length === expected.length && timingSafeEqual(given, expected);
    });
    if (!matches) throw new Error('no signature matches');
    const event = JSON.parse(raw.toString('utf8')) as StripeEvent;
    if (!event || typeof event.type !== 'string' || !event.data?.object) throw new Error('not an event');
    return event;
  }

  private async call<T>(method: 'GET' | 'POST', path: string, form?: URLSearchParams, idempotencyKey?: string): Promise<T> {
    let res: Response;
    try {
      res = await fetch(this.config.apiUrl + path, {
        method,
        headers: {
          authorization: `Bearer ${this.config.secretKey}`,
          'stripe-version': STRIPE_API_VERSION,
          ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
          ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
        },
        ...(form ? { body: form.toString() } : {}),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new ProviderError(`Stripe could not be reached: ${(err as Error).message}`);
    }
    const body = (await res.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
    if (!res.ok || !body) {
      throw new ProviderError(`Stripe answered HTTP ${res.status}: ${body?.error?.message ?? 'no details'}`, res.status);
    }
    return body;
  }
}

/** Where a Checkout Session stands, as a payment. */
export function sessionPayment(s: StripeSession): ProviderPayment {
  let status: ProviderPayment['status'] = 'pending';
  if (s.status === 'complete') status = s.payment_status === 'unpaid' ? 'processing' : 'paid';
  else if (s.status === 'expired') status = 'expired';
  return {
    ref: s.id,
    status,
    amountCents: s.amount_total ?? null,
    currency: s.currency ?? null,
    paymentId: s.metadata?.paymentId,
    accountId: s.metadata?.accountId,
  };
}
