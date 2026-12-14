// Prepaid credit: the balance, payments to add to it, and the payment
// providers' webhooks (billing/service.ts). The webhooks are checked by
// their signatures, over the raw body, so their routes read it unparsed.

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CREDIT_MAX_USD, CREDIT_MIN_USD, CREDIT_SUGGESTED_USD, CheckoutInput, paymentView } from '../billing/service.js';
import { PAYMENT_ID } from '../db/payments.js';
import { notFound, parse, unauthorized } from '../errors.js';
import type { Services } from '../services.js';
import { decodeCursor, encodeCursor } from '../util.js';
import { requireVerified } from './account.js';

type IdParams = { Params: { id: string } };

export const PaymentsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().max(2048).optional(),
});

/** Largest webhook body read. */
const WEBHOOK_BODY_LIMIT = 1 << 20;

/** Micros as signed dollars with six places: "24.871530", "-0.000120". */
function signedDollars(micros: number): string {
  const sign = micros < 0 ? '-' : '';
  const abs = Math.abs(micros);
  return `${sign}${Math.floor(abs / 1_000_000)}.${String(abs % 1_000_000).padStart(6, '0')}`;
}

export function billingRoutes(app: FastifyInstance, s: Services) {
  const any = { onRequest: async (req: FastifyRequest) => void (await s.authenticate(req, true)) };
  const session = { onRequest: async (req: FastifyRequest) => void (await s.authenticate(req, false)) };
  const accountId = (req: FastifyRequest) => req.principal!.accountId;

  app.get('/v1/billing', any, async (req) => {
    const account = await s.accounts.get(accountId(req));
    if (!account) throw unauthorized();
    const micros = account.balanceMicros ?? 0;
    return {
      object: 'billing' as const,
      currency: 'usd' as const,
      balance: signedDollars(micros),
      balanceMicros: micros,
      methods: s.billing.methods(),
      amounts: { minimum: CREDIT_MIN_USD, maximum: CREDIT_MAX_USD, suggested: CREDIT_SUGGESTED_USD },
    };
  });

  // People pay, from the billing page: a session token, and a verified address.
  app.post('/v1/billing/checkout', session, async (req, reply) => {
    const p = req.principal;
    if (p?.kind !== 'session') throw unauthorized();
    requireVerified(p.account);
    const input = parse(CheckoutInput, req.body);
    s.limits.checkout.hit(p.accountId);
    const { payment, url } = await s.billing.checkout(p.account, input);
    req.log.info({ paymentId: payment.paymentId, method: payment.method, amountMicros: payment.amountMicros }, 'checkout started');
    return reply.code(201).send({ payment: paymentView(payment), url });
  });

  app.get('/v1/billing/payments', any, async (req) => {
    const q = parse(PaymentsQuery, req.query);
    const page = await s.payments.list(accountId(req), q.limit, decodeCursor(q.cursor));
    return { object: 'list', data: page.payments.map(paymentView), nextCursor: encodeCursor(page.next) };
  });

  // One payment. A payment still waiting is checked with its provider first,
  // so the billing page sees it paid even before the webhook arrives.
  app.get<IdParams>('/v1/billing/payments/:id', any, async (req) => {
    const id = req.params.id;
    const payment = PAYMENT_ID.test(id) ? await s.payments.get(accountId(req), id) : null;
    if (!payment) throw notFound('no payment with this id in your account');
    return paymentView(await s.billing.reconcile(payment));
  });

  app.register(async (hooks) => {
    hooks.addContentTypeParser('application/json', { parseAs: 'buffer', bodyLimit: WEBHOOK_BODY_LIMIT }, (_req, body, done) =>
      done(null, body),
    );
    const header = (req: FastifyRequest, name: string) => {
      const v = req.headers[name];
      return Array.isArray(v) ? v[0] : v;
    };
    const raw = (req: FastifyRequest) => (Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));

    hooks.post('/v1/billing/webhooks/stripe', async (req) => {
      await s.billing.stripeWebhook(raw(req), header(req, 'stripe-signature'));
      return { received: true as const };
    });
    hooks.post('/v1/billing/webhooks/btcpay', async (req) => {
      await s.billing.btcpayWebhook(raw(req), header(req, 'btcpay-sig'));
      return { received: true as const };
    });
  });
}
