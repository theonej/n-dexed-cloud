// Prepaid credit. A person picks an amount and a way to pay; the service
// records a pending payment, makes a checkout with the provider (Stripe for
// cards, BTCPay Server for Bitcoin) and sends them there. The balance goes up
// only on the provider's word: a signed webhook, or the provider's own answer
// when the billing page asks about a pending payment (reconcile). Both paths
// end in apply(), and crediting is a conditional transaction
// (PaymentRepo.credit), so however many times either runs, a payment is
// credited once.

import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';
import type { Account } from '../db/accounts.js';
import { type Payment, type PaymentMethod, type PaymentRepo, newPaymentId } from '../db/payments.js';
import { ApiError, badRequest, unavailable } from '../errors.js';
import { nowIso } from '../util.js';
import { BtcPayGateway, type BtcPayConfig } from './btcpay.js';
import { ProviderError, type ProviderPayment } from './provider.js';
import { StripeGateway, type StripeConfig, sessionPayment } from './stripe.js';

/** The smallest and largest payment, in dollars. */
export const CREDIT_MIN_USD = 5;
export const CREDIT_MAX_USD = 1_000;
/** The amounts the billing page offers first. */
export const CREDIT_SUGGESTED_USD = [10, 25, 50, 100];
/** How often one task asks a provider about the same pending payment. */
const RECONCILE_EVERY_MS = 5_000;
/** Pending payments older than this are not asked about: their checkout closed long ago. */
const RECONCILE_MAX_AGE_MS = 2 * 86_400_000;
const MICROS_PER_CENT = 10_000;

export const CheckoutInput = z.object({
  method: z.enum(['card', 'bitcoin']).describe('`card`: Stripe Checkout. `bitcoin`: a BTCPay Server invoice, on-chain or Lightning.'),
  amount: z
    .number()
    .int('use whole dollars')
    .min(CREDIT_MIN_USD, `the smallest payment is $${CREDIT_MIN_USD}`)
    .max(CREDIT_MAX_USD, `the largest payment is $${CREDIT_MAX_USD.toLocaleString('en-US')}`)
    .describe(`US dollars to add, a whole number from ${CREDIT_MIN_USD} to ${CREDIT_MAX_USD}.`),
});

export interface BillingLinks {
  /** The billing page, showing this payment. */
  payment(paymentId: string, cancelled?: boolean): string;
}

export class BillingService {
  readonly stripe: StripeGateway | null;
  readonly btcpay: BtcPayGateway | null;
  private readonly asked = new Map<string, number>();

  constructor(
    private readonly payments: PaymentRepo,
    config: { stripe: StripeConfig | null; btcpay: BtcPayConfig | null },
    private readonly links: BillingLinks,
    private readonly log: FastifyBaseLogger,
  ) {
    this.stripe = config.stripe ? new StripeGateway(config.stripe) : null;
    this.btcpay = config.btcpay ? new BtcPayGateway(config.btcpay) : null;
  }

  /** The ways to pay that are set up on this server. */
  methods(): Record<PaymentMethod, boolean> {
    return { card: this.stripe !== null, bitcoin: this.btcpay !== null };
  }

  /** Records a pending payment and makes its checkout; the payer goes to the returned url. */
  async checkout(account: Account, input: z.infer<typeof CheckoutInput>): Promise<{ payment: Payment; url: string }> {
    const gateway = input.method === 'card' ? this.stripe : this.btcpay;
    if (!gateway) {
      throw unavailable(
        input.method === 'card' ? 'card payments are not set up on this server' : 'Bitcoin payments are not set up on this server',
        'payments_unavailable',
      );
    }
    const now = nowIso();
    const payment: Payment = {
      paymentId: newPaymentId(),
      accountId: account.accountId,
      method: input.method,
      provider: input.method === 'card' ? 'stripe' : 'btcpay',
      amountMicros: input.amount * 100 * MICROS_PER_CENT,
      currency: 'usd',
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    };
    await this.payments.create(payment);
    let checkout;
    try {
      checkout = await gateway.createCheckout({
        paymentId: payment.paymentId,
        accountId: account.accountId,
        email: account.email,
        amountCents: input.amount * 100,
        returnUrl: this.links.payment(payment.paymentId),
        cancelUrl: this.links.payment(payment.paymentId, true),
      });
    } catch (err) {
      await this.payments.remove(account.accountId, payment.paymentId).catch(() => undefined);
      throw this.providerFailure(err, payment);
    }
    const stored = await this.payments.setCheckout(account.accountId, payment.paymentId, checkout.ref, checkout.url);
    return { payment: stored ?? { ...payment, providerRef: checkout.ref, checkoutUrl: checkout.url }, url: checkout.url };
  }

  /**
   * Asks the provider about a payment still waiting, and applies the answer;
   * at most every few seconds per payment. Payments that are settled, and
   * any the provider cannot be asked about now, come back as they are.
   */
  async reconcile(payment: Payment): Promise<Payment> {
    if (payment.status !== 'pending' && payment.status !== 'processing') return payment;
    if (!payment.providerRef || Date.now() - Date.parse(payment.createdAt) > RECONCILE_MAX_AGE_MS) return payment;
    const last = this.asked.get(payment.paymentId) ?? 0;
    if (Date.now() - last < RECONCILE_EVERY_MS) return payment;
    this.asked.set(payment.paymentId, Date.now());
    if (this.asked.size > 10_000) this.asked.clear();
    let seen: ProviderPayment;
    try {
      if (payment.provider === 'stripe' && this.stripe) seen = await this.stripe.getSession(payment.providerRef);
      else if (payment.provider === 'btcpay' && this.btcpay) seen = await this.btcpay.getInvoice(payment.providerRef);
      else return payment;
    } catch (err) {
      this.log.warn({ err, paymentId: payment.paymentId }, 'could not ask the payment provider about a payment');
      return payment;
    }
    return (await this.apply(payment, seen)) ?? payment;
  }

  /** A Stripe webhook: verified, then applied to its payment. Throws a 400 for a bad signature. */
  async stripeWebhook(raw: Buffer, signature: string | undefined): Promise<void> {
    const stripe = this.stripe;
    if (!stripe) throw unavailable('card payments are not set up on this server', 'payments_unavailable');
    let event;
    try {
      event = stripe.verify(raw, signature);
    } catch (err) {
      throw badRequest(`the webhook could not be verified: ${(err as Error).message}`, 'invalid_signature');
    }
    const session = event.data.object;
    let seen = sessionPayment(session);
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.expired':
        break;
      case 'checkout.session.async_payment_succeeded':
        seen = { ...seen, status: 'paid' };
        break;
      case 'checkout.session.async_payment_failed':
        seen = { ...seen, status: 'failed' };
        break;
      default:
        return;
    }
    await this.applyEvent('stripe', seen, event.type);
  }

  /** A BTCPay webhook: verified, then the invoice is read from the store and applied. */
  async btcpayWebhook(raw: Buffer, signature: string | undefined): Promise<void> {
    const btcpay = this.btcpay;
    if (!btcpay) throw unavailable('Bitcoin payments are not set up on this server', 'payments_unavailable');
    let event;
    try {
      event = btcpay.verify(raw, signature);
    } catch (err) {
      throw badRequest(`the webhook could not be verified: ${(err as Error).message}`, 'invalid_signature');
    }
    if (!event.invoiceId || !event.type.startsWith('Invoice') || !btcpay.isOurs(event)) return;
    let seen: ProviderPayment;
    try {
      seen = await btcpay.getInvoice(event.invoiceId);
    } catch (err) {
      // Answer with an error, so BTCPay delivers it again later.
      throw this.providerFailure(err);
    }
    await this.applyEvent('btcpay', seen, event.type);
  }

  /** Finds the payment an event is about, and applies it. Events for payments that are not ours are logged and dropped. */
  private async applyEvent(provider: Payment['provider'], seen: ProviderPayment, type: string): Promise<void> {
    if (!seen.paymentId || !seen.accountId) {
      this.log.info({ provider, ref: seen.ref, type }, 'payment webhook for a checkout without our metadata; ignored');
      return;
    }
    const payment = await this.payments.get(seen.accountId, seen.paymentId);
    if (!payment || payment.provider !== provider) {
      this.log.warn({ provider, ref: seen.ref, paymentId: seen.paymentId, type }, 'payment webhook for an unknown payment; ignored');
      return;
    }
    await this.apply(payment, seen);
  }

  /**
   * Moves a payment to where the provider says it is. Credits it only if the
   * provider's record is the one this payment made, for the amount and
   * currency it asked for. Returns the payment as it is now, or null if
   * nothing changed.
   */
  private async apply(payment: Payment, seen: ProviderPayment): Promise<Payment | null> {
    const log = { paymentId: payment.paymentId, accountId: payment.accountId, provider: payment.provider, ref: seen.ref };
    if (payment.providerRef !== undefined && payment.providerRef !== seen.ref) {
      this.log.warn({ ...log, expected: payment.providerRef }, 'payment provider record does not match the payment; ignored');
      return null;
    }
    if (seen.status === 'paid') {
      const cents = payment.amountMicros / MICROS_PER_CENT;
      if (seen.amountCents !== cents || seen.currency !== payment.currency) {
        this.log.error({ ...log, cents, seen: { cents: seen.amountCents, currency: seen.currency } }, 'paid amount does not match the payment; not credited');
        return null;
      }
      const result = await this.payments.credit(payment);
      if (result === 'credited') this.log.info({ ...log, amountMicros: payment.amountMicros }, 'payment credited');
      return this.payments.get(payment.accountId, payment.paymentId);
    }
    if (seen.status === payment.status || seen.status === 'pending' || payment.status === 'paid') return null;
    const changed = await this.payments.setStatus(payment.accountId, payment.paymentId, seen.status);
    if (changed) this.log.info({ ...log, status: seen.status }, 'payment status changed');
    return changed;
  }

  private providerFailure(err: unknown, payment?: Payment): ApiError {
    if (!(err instanceof ProviderError)) return err as ApiError;
    this.log.error({ err: err.message, paymentId: payment?.paymentId }, 'payment provider call failed');
    return unavailable('the payment provider could not be reached; try again in a minute', 'payments_unavailable', 60);
  }
}

/** A payment as the API returns it. */
export function paymentView(p: Payment) {
  return {
    id: p.paymentId,
    object: 'payment' as const,
    method: p.method,
    amount: (p.amountMicros / 1_000_000).toFixed(2),
    amountMicros: p.amountMicros,
    currency: p.currency,
    status: p.status,
    checkoutUrl: p.status === 'pending' ? (p.checkoutUrl ?? null) : null,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    paidAt: p.paidAt ?? null,
  };
}
