// Prepaid credit: checkouts with Stripe (cards) and BTCPay Server (Bitcoin),
// their webhooks, and the balance they add to. A payment is credited only on
// the provider's word, and only once however often that word arrives.

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { STRIPE_API_VERSION } from '../src/billing/stripe.js';
import { type Harness, startHarness } from './support/harness.js';
import { FakePayments } from './support/payments.js';

let h: Harness;
let pay: FakePayments;

beforeAll(async () => {
  pay = await FakePayments.start();
  h = await startHarness({ ...pay.config, publicUrl: 'https://n-dexed.test' });
});
afterEach(() => {
  pay.failWith = null;
});
afterAll(async () => {
  await h.close();
  await pay.close();
});

const balance = async (token: string) => (await h.call('GET', '/v1/billing', { token })).body.balanceMicros as number;
const webhook = (path: 'stripe' | 'btcpay', e: { body: string; headers: Record<string, string> }) =>
  fetch(`${h.base}/v1/billing/webhooks/${path}`, { method: 'POST', headers: e.headers, body: e.body });

describe('the balance', () => {
  it('starts at zero, with the ways to pay that are set up', async () => {
    const u = await h.signup();
    const res = await h.call('GET', '/v1/billing', { token: u.token });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      object: 'billing',
      currency: 'usd',
      balance: '0.000000',
      balanceMicros: 0,
      methods: { card: true, bitcoin: true },
      amounts: { minimum: 5, maximum: 1000, suggested: [10, 25, 50, 100] },
    });
    // An API key reads it too.
    const key = await h.call('POST', '/v1/account/api-keys', { token: u.token, body: { name: 'k' } });
    expect((await h.call('GET', '/v1/billing', { token: key.body.key })).status).toBe(200);
    expect((await h.call('GET', '/v1/billing')).status).toBe(401);
  });

  it('says which ways to pay are not set up', async () => {
    const bare = await startHarness({}, { dynamo: h.dynamo, config: h.config });
    try {
      const u = await bare.signup();
      expect((await bare.call('GET', '/v1/billing', { token: u.token })).body.methods).toEqual({ card: false, bitcoin: false });
      const res = await bare.call('POST', '/v1/billing/checkout', { token: u.token, body: { method: 'card', amount: 10 } });
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('payments_unavailable');
    } finally {
      await bare.close();
    }
  });
});

describe('card payments (Stripe Checkout)', () => {
  it('makes a Checkout Session for the amount, and credits it once when Stripe says it is paid', async () => {
    const u = await h.signup();
    const res = await h.call('POST', '/v1/billing/checkout', { token: u.token, body: { method: 'card', amount: 25 } });
    expect(res.status).toBe(201);
    const { payment, url } = res.body;
    expect(payment).toMatchObject({ method: 'card', amount: '25.00', amountMicros: 25_000_000, currency: 'usd', status: 'pending', paidAt: null });
    expect(payment.id).toMatch(/^pay_[0-9a-f]{20}$/);
    expect(url).toMatch(/^https:\/\/checkout\.stripe\.test\/c\/pay\/cs_test_/);
    expect(payment.checkoutUrl).toBe(url);

    const session = [...pay.sessions.values()].at(-1)!;
    expect(session.form).toMatchObject({
      mode: 'payment',
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': '2500',
      'line_items[0][quantity]': '1',
      success_url: `https://n-dexed.test/billing?payment=${payment.id}`,
      cancel_url: `https://n-dexed.test/billing?payment=${payment.id}&cancelled=1`,
      client_reference_id: u.account.id,
      'metadata[paymentId]': payment.id,
      'metadata[accountId]': u.account.id,
      customer_email: u.email.toLowerCase(),
    });
    // Stripe picks the payment methods (the Dashboard's settings), so none are named.
    expect(Object.keys(session.form).some((k) => k.startsWith('payment_method_types'))).toBe(false);
    expect(Number(session.form.expires_at) - Date.now() / 1000).toBeGreaterThan(29 * 60);
    expect(session.headers['stripe-version']).toBe(STRIPE_API_VERSION);
    expect(session.headers['idempotency-key']).toBe(payment.id);

    // Coming back to the page before Stripe has said anything: still pending.
    expect(await balance(u.token)).toBe(0);

    session.status = 'complete';
    session.payment_status = 'paid';
    const event = pay.stripeEvent('checkout.session.completed', session);
    const first = await webhook('stripe', event);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ received: true });
    expect(await balance(u.token)).toBe(25_000_000);

    // Stripe delivers events at least once: a repeat credits nothing more.
    expect((await webhook('stripe', event)).status).toBe(200);
    expect((await webhook('stripe', pay.stripeEvent('checkout.session.completed', session))).status).toBe(200);
    expect(await balance(u.token)).toBe(25_000_000);

    const got = await h.call('GET', `/v1/billing/payments/${payment.id}`, { token: u.token });
    expect(got.body).toMatchObject({ status: 'paid', checkoutUrl: null });
    expect(Date.parse(got.body.paidAt)).toBeGreaterThan(Date.now() - 60_000);
    const billing = await h.call('GET', '/v1/billing', { token: u.token });
    expect(billing.body.balance).toBe('25.000000');
  });

  it('refuses webhooks whose signature is missing, wrong or old', async () => {
    const u = await h.signup();
    const { payment } = (await h.call('POST', '/v1/billing/checkout', { token: u.token, body: { method: 'card', amount: 10 } })).body;
    const session = [...pay.sessions.values()].at(-1)!;
    session.status = 'complete';
    session.payment_status = 'paid';

    const forged = pay.stripeEvent('checkout.session.completed', session, { secret: 'whsec_not_the_secret' });
    const old = pay.stripeEvent('checkout.session.completed', session, { at: Date.now() - 10 * 60_000 });
    const unsigned = { ...pay.stripeEvent('checkout.session.completed', session), headers: { 'content-type': 'application/json' } };
    for (const e of [forged, old, unsigned]) {
      const res = await webhook('stripe', e);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('invalid_signature');
    }
    // A body changed after signing does not pass either.
    const good = pay.stripeEvent('checkout.session.completed', session);
    const tampered = { ...good, body: good.body.replace('"paid"', '"paid" ') };
    expect((await webhook('stripe', tampered)).status).toBe(400);
    expect(await balance(u.token)).toBe(0);
    expect((await h.call('GET', `/v1/billing/payments/${payment.id}`, { token: u.token })).body.status).toBe('paid');
  });

  it('credits only the amount the payment asked for', async () => {
    const u = await h.signup();
    const { payment } = (await h.call('POST', '/v1/billing/checkout', { token: u.token, body: { method: 'card', amount: 10 } })).body;
    const session = [...pay.sessions.values()].at(-1)!;
    session.status = 'complete';
    session.payment_status = 'paid';
    session.amount_total = 500;
    await webhook('stripe', pay.stripeEvent('checkout.session.completed', session));
    expect(await balance(u.token)).toBe(0);
    session.amount_total = 1000;
    session.currency = 'eur';
    await webhook('stripe', pay.stripeEvent('checkout.session.completed', session));
    expect(await balance(u.token)).toBe(0);
    session.currency = 'usd';
    // Someone else's session with this payment's metadata does not credit it.
    await webhook('stripe', pay.stripeEvent('checkout.session.completed', { ...session, id: 'cs_test_other' }));
    expect(await balance(u.token)).toBe(0);
    await webhook('stripe', pay.stripeEvent('checkout.session.completed', session));
    expect(await balance(u.token)).toBe(10_000_000);
    expect(payment.amountMicros).toBe(10_000_000);
  });

  it('waits for delayed payment methods, and records expired and failed checkouts', async () => {
    const u = await h.signup();
    const start = async () => {
      const { payment } = (await h.call('POST', '/v1/billing/checkout', { token: u.token, body: { method: 'card', amount: 20 } })).body;
      return { payment, session: [...pay.sessions.values()].at(-1)! };
    };
    const status = async (id: string) => (await h.call('GET', `/v1/billing/payments/${id}`, { token: u.token })).body.status;

    // A bank debit: complete but unpaid, then paid later.
    const debit = await start();
    debit.session.status = 'complete';
    await webhook('stripe', pay.stripeEvent('checkout.session.completed', debit.session));
    expect(await status(debit.payment.id)).toBe('processing');
    expect(await balance(u.token)).toBe(0);
    await webhook('stripe', pay.stripeEvent('checkout.session.async_payment_succeeded', debit.session));
    expect(await status(debit.payment.id)).toBe('paid');
    expect(await balance(u.token)).toBe(20_000_000);

    const failed = await start();
    failed.session.status = 'complete';
    await webhook('stripe', pay.stripeEvent('checkout.session.completed', failed.session));
    await webhook('stripe', pay.stripeEvent('checkout.session.async_payment_failed', failed.session));
    expect(await status(failed.payment.id)).toBe('failed');

    const expired = await start();
    expired.session.status = 'expired';
    await webhook('stripe', pay.stripeEvent('checkout.session.expired', expired.session));
    const got = await h.call('GET', `/v1/billing/payments/${expired.payment.id}`, { token: u.token });
    expect(got.body).toMatchObject({ status: 'expired', checkoutUrl: null });
    expect(await balance(u.token)).toBe(20_000_000);

    // Events about other things, and sessions this service did not make, are acknowledged and ignored.
    expect((await webhook('stripe', pay.stripeEvent('payment_intent.created', { id: 'pi_1' }))).status).toBe(200);
    const foreign = { ...expired.session, id: 'cs_foreign', metadata: {} };
    expect((await webhook('stripe', pay.stripeEvent('checkout.session.completed', foreign))).status).toBe(200);
  });

  it('asks Stripe about a pending payment when the page does, so it is paid before the webhook comes', async () => {
    const u = await h.signup();
    const { payment } = (await h.call('POST', '/v1/billing/checkout', { token: u.token, body: { method: 'card', amount: 50 } })).body;
    const session = pay.sessions.get([...pay.sessions.keys()].at(-1)!)!;
    session.status = 'complete';
    session.payment_status = 'paid';
    const got = await h.call('GET', `/v1/billing/payments/${payment.id}`, { token: u.token });
    expect(got.body.status).toBe('paid');
    expect(await balance(u.token)).toBe(50_000_000);
    // The webhook, arriving after, changes nothing.
    await webhook('stripe', pay.stripeEvent('checkout.session.completed', session));
    expect(await balance(u.token)).toBe(50_000_000);
  });

  it('checks the input, needs a verified address and a session, and reports an unreachable Stripe', async () => {
    const u = await h.signup();
    const checkout = (body: unknown, token = u.token) => h.call('POST', '/v1/billing/checkout', { token, body });
    for (const body of [{ method: 'card', amount: 4 }, { method: 'card', amount: 1001 }, { method: 'card', amount: 10.5 }, { method: 'cash', amount: 10 }, {}]) {
      expect((await checkout(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await checkout({ method: 'card', amount: 4 })).body.error.message).toBe('amount: the smallest payment is $5');

    const unverified = await h.signup(undefined, undefined, { verify: false });
    const refused = await checkout({ method: 'card', amount: 10 }, unverified.token);
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('email_not_verified');

    const key = await h.call('POST', '/v1/account/api-keys', { token: u.token, body: { name: 'k' } });
    expect((await checkout({ method: 'card', amount: 10 }, key.body.key)).status).toBe(403);

    pay.failWith = 500;
    const down = await checkout({ method: 'card', amount: 10 });
    expect(down.status).toBe(503);
    expect(down.body.error.code).toBe('payments_unavailable');
    // Nothing was left behind for a checkout that was never made.
    expect((await h.call('GET', '/v1/billing/payments', { token: u.token })).body.data).toEqual([]);
  });
});

describe('Bitcoin payments (BTCPay Server)', () => {
  it('makes an invoice in dollars, and credits it once the store says it settled', async () => {
    const u = await h.signup();
    const res = await h.call('POST', '/v1/billing/checkout', { token: u.token, body: { method: 'bitcoin', amount: 100 } });
    expect(res.status).toBe(201);
    const { payment, url } = res.body;
    expect(payment).toMatchObject({ method: 'bitcoin', amount: '100.00', status: 'pending' });
    const invoice = [...pay.invoices.values()].at(-1)!;
    expect(url).toBe(invoice.checkoutLink);
    expect(invoice).toMatchObject({ amount: '100.00', currency: 'USD' });
    expect(invoice.metadata).toMatchObject({ orderId: payment.id, paymentId: payment.id, accountId: u.account.id });
    expect(invoice.checkout).toMatchObject({ redirectURL: `https://n-dexed.test/billing?payment=${payment.id}`, redirectAutomatically: true });
    expect(invoice.headers.authorization).toBe(`token ${pay.btcpay.apiKey}`);

    // Seen on-chain, waiting for confirmations.
    invoice.status = 'Processing';
    expect((await webhook('btcpay', pay.btcpayEvent('InvoiceProcessing', invoice.id))).status).toBe(200);
    expect((await h.call('GET', `/v1/billing/payments/${payment.id}`, { token: u.token })).body.status).toBe('processing');
    expect(await balance(u.token)).toBe(0);

    // A webhook claiming it settled while the store says otherwise credits nothing.
    expect((await webhook('btcpay', pay.btcpayEvent('InvoiceSettled', invoice.id))).status).toBe(200);
    expect(await balance(u.token)).toBe(0);

    invoice.status = 'Settled';
    const settled = pay.btcpayEvent('InvoiceSettled', invoice.id);
    expect((await webhook('btcpay', settled)).status).toBe(200);
    expect((await webhook('btcpay', settled)).status).toBe(200);
    expect(await balance(u.token)).toBe(100_000_000);
  });

  it('refuses forged webhooks, and ignores other stores', async () => {
    const u = await h.signup();
    await h.call('POST', '/v1/billing/checkout', { token: u.token, body: { method: 'bitcoin', amount: 10 } });
    const invoice = [...pay.invoices.values()].at(-1)!;
    invoice.status = 'Settled';
    const forged = await webhook('btcpay', pay.btcpayEvent('InvoiceSettled', invoice.id, { secret: 'wrong' }));
    expect(forged.status).toBe(400);
    expect((await webhook('btcpay', pay.btcpayEvent('InvoiceSettled', invoice.id, { storeId: 'another-store' }))).status).toBe(200);
    expect(await balance(u.token)).toBe(0);
  });

  it('marks expired and invalid invoices, and credits one paid late', async () => {
    const u = await h.signup();
    const { payment } = (await h.call('POST', '/v1/billing/checkout', { token: u.token, body: { method: 'bitcoin', amount: 10 } })).body;
    const invoice = [...pay.invoices.values()].at(-1)!;
    invoice.status = 'Expired';
    await webhook('btcpay', pay.btcpayEvent('InvoiceExpired', invoice.id));
    expect((await h.call('GET', `/v1/billing/payments/${payment.id}`, { token: u.token })).body.status).toBe('expired');
    // The payment arrives after all.
    invoice.status = 'Settled';
    await webhook('btcpay', pay.btcpayEvent('InvoiceSettled', invoice.id));
    expect(await balance(u.token)).toBe(10_000_000);

    const second = (await h.call('POST', '/v1/billing/checkout', { token: u.token, body: { method: 'bitcoin', amount: 10 } })).body.payment;
    const bad = [...pay.invoices.values()].at(-1)!;
    bad.status = 'Invalid';
    await webhook('btcpay', pay.btcpayEvent('InvoiceInvalid', bad.id));
    expect((await h.call('GET', `/v1/billing/payments/${second.id}`, { token: u.token })).body.status).toBe('failed');
  });

  it('answers 503 when the store cannot be read, so BTCPay delivers the webhook again', async () => {
    const u = await h.signup();
    await h.call('POST', '/v1/billing/checkout', { token: u.token, body: { method: 'bitcoin', amount: 10 } });
    const invoice = [...pay.invoices.values()].at(-1)!;
    invoice.status = 'Settled';
    pay.failWith = 502;
    expect((await webhook('btcpay', pay.btcpayEvent('InvoiceSettled', invoice.id))).status).toBe(503);
    pay.failWith = null;
    expect((await webhook('btcpay', pay.btcpayEvent('InvoiceSettled', invoice.id))).status).toBe(200);
    expect(await balance(u.token)).toBe(10_000_000);
  });
});

describe('payments', () => {
  it('lists an account\'s payments, newest first, in pages, and no one else\'s', async () => {
    const u = await h.signup();
    const other = await h.signup();
    const ids: string[] = [];
    for (const amount of [5, 6, 7]) {
      ids.push((await h.call('POST', '/v1/billing/checkout', { token: u.token, body: { method: 'card', amount } })).body.payment.id);
      await new Promise((r) => setTimeout(r, 2));
    }
    const page1 = await h.call('GET', '/v1/billing/payments?limit=2', { token: u.token });
    expect(page1.body.data.map((p: { id: string }) => p.id)).toEqual([ids[2], ids[1]]);
    expect(page1.body.nextCursor).toEqual(expect.any(String));
    const page2 = await h.call('GET', `/v1/billing/payments?limit=2&cursor=${page1.body.nextCursor}`, { token: u.token });
    expect(page2.body.data.map((p: { id: string }) => p.id)).toEqual([ids[0]]);

    // Another account sees none of them, even with this account's cursor.
    expect((await h.call('GET', '/v1/billing/payments', { token: other.token })).body.data).toEqual([]);
    expect((await h.call('GET', `/v1/billing/payments?cursor=${page1.body.nextCursor}`, { token: other.token })).body.data).toEqual([]);
    expect((await h.call('GET', `/v1/billing/payments/${ids[0]}`, { token: other.token })).status).toBe(404);
    expect((await h.call('GET', '/v1/billing/payments/pay_nope', { token: u.token })).status).toBe(404);
  });

  it('goes with the account when it is deleted', async () => {
    const u = await h.signup();
    await h.call('POST', '/v1/billing/checkout', { token: u.token, body: { method: 'card', amount: 5 } });
    const res = await h.call('DELETE', '/v1/account', { token: u.token, body: { password: u.password } });
    expect(res.status).toBe(204);
    const left = await h.dynamo.db.doc.send(
      new (await import('@aws-sdk/lib-dynamodb')).QueryCommand({
        TableName: h.dynamo.db.table,
        KeyConditionExpression: 'PK = :pk',
        ExpressionAttributeValues: { ':pk': `ACCOUNT#${u.account.id}` },
      }),
    );
    expect(left.Items ?? []).toEqual([]);
  });
});
