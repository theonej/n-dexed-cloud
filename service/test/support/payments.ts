// Stand-ins for the payment providers: Stripe's Checkout Sessions API and a
// BTCPay Server store's invoices, as far as billing/ uses them, plus signed
// webhooks as each provider sends them.

import { createHmac } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { BtcPayConfig } from '../../src/billing/btcpay.js';
import type { StripeConfig } from '../../src/billing/stripe.js';

export interface FakeSession {
  id: string;
  object: 'checkout.session';
  status: 'open' | 'complete' | 'expired';
  payment_status: 'paid' | 'unpaid' | 'no_payment_required';
  amount_total: number;
  currency: string;
  url: string;
  metadata: Record<string, string>;
  /** The form the session was made with, as Stripe received it. */
  form: Record<string, string>;
  headers: http.IncomingHttpHeaders;
}

export interface FakeInvoice {
  id: string;
  storeId: string;
  status: 'New' | 'Processing' | 'Expired' | 'Invalid' | 'Settled';
  amount: string;
  currency: string;
  checkoutLink: string;
  metadata: Record<string, unknown>;
  checkout: Record<string, unknown>;
  headers: http.IncomingHttpHeaders;
}

export class FakePayments {
  readonly sessions = new Map<string, FakeSession>();
  readonly invoices = new Map<string, FakeInvoice>();
  /** Answer every call with this status, to play an outage. */
  failWith: number | null = null;
  url = '';
  readonly stripe: StripeConfig;
  readonly btcpay: BtcPayConfig;
  private n = 0;
  private server!: http.Server;

  private constructor() {
    this.stripe = { secretKey: 'rk_test_fake0123456789', webhookSecret: 'whsec_fake0123456789', apiUrl: '' };
    this.btcpay = { url: '', storeId: 'store-fake', apiKey: 'btcpay-key-0123456789', webhookSecret: 'btcpay-webhook-secret' };
  }

  static async start(): Promise<FakePayments> {
    const fake = new FakePayments();
    fake.server = http.createServer((req, res) => void fake.handle(req, res));
    await new Promise<void>((resolve) => fake.server.listen(0, '127.0.0.1', resolve));
    fake.url = `http://127.0.0.1:${(fake.server.address() as AddressInfo).port}`;
    fake.stripe.apiUrl = fake.url;
    fake.btcpay.url = fake.url;
    return fake;
  }

  /** Config overrides that point the service at this fake. */
  get config() {
    return { stripe: { ...this.stripe }, btcpay: { ...this.btcpay } };
  }

  close() {
    return new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /** A Stripe webhook: the body, and its Stripe-Signature header. */
  stripeEvent(type: string, session: FakeSession | Record<string, unknown>, opts: { secret?: string; at?: number } = {}) {
    const { form: _f, headers: _h, ...object } = session as FakeSession;
    const body = JSON.stringify({ id: `evt_${++this.n}`, object: 'event', type, data: { object } });
    const t = Math.floor((opts.at ?? Date.now()) / 1000);
    const sig = createHmac('sha256', opts.secret ?? this.stripe.webhookSecret).update(`${t}.${body}`).digest('hex');
    return { body, headers: { 'content-type': 'application/json; charset=utf-8', 'stripe-signature': `t=${t},v1=${sig}` } };
  }

  /** A BTCPay webhook: the body, and its BTCPay-Sig header. */
  btcpayEvent(type: string, invoiceId: string, opts: { secret?: string; storeId?: string } = {}) {
    const body = JSON.stringify({
      deliveryId: `d${++this.n}`,
      webhookId: 'wh1',
      isRedelivery: false,
      type,
      timestamp: Math.floor(Date.now() / 1000),
      storeId: opts.storeId ?? this.btcpay.storeId,
      invoiceId,
    });
    const sig = createHmac('sha256', opts.secret ?? this.btcpay.webhookSecret).update(body).digest('hex');
    return { body, headers: { 'content-type': 'application/json', 'btcpay-sig': `sha256=${sig}` } };
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (this.failWith) return send(this.failWith, { error: { message: 'down for the test' }, message: 'down for the test' });
    const path = (req.url ?? '/').split('?')[0]!;

    if (path.startsWith('/v1/')) {
      if (req.headers.authorization !== `Bearer ${this.stripe.secretKey}`) return send(401, { error: { message: 'bad key' } });
      if (req.method === 'POST' && path === '/v1/checkout/sessions') {
        const form = Object.fromEntries(new URLSearchParams(raw));
        const id = `cs_test_${++this.n}`;
        const metadata: Record<string, string> = {};
        for (const [k, v] of Object.entries(form)) {
          const m = k.match(/^metadata\[(\w+)\]$/);
          if (m) metadata[m[1]!] = v;
        }
        const session: FakeSession = {
          id,
          object: 'checkout.session',
          status: 'open',
          payment_status: 'unpaid',
          amount_total: Number(form['line_items[0][price_data][unit_amount]']) * Number(form['line_items[0][quantity]']),
          currency: form['line_items[0][price_data][currency]'] ?? 'usd',
          url: `https://checkout.stripe.test/c/pay/${id}`,
          metadata,
          form,
          headers: req.headers,
        };
        this.sessions.set(id, session);
        const { form: _f, headers: _h, ...view } = session;
        return send(200, view);
      }
      const m = path.match(/^\/v1\/checkout\/sessions\/([\w-]+)$/);
      if (req.method === 'GET' && m) {
        const s = this.sessions.get(m[1]!);
        if (!s) return send(404, { error: { message: 'No such checkout.session' } });
        const { form: _f, headers: _h, ...view } = s;
        return send(200, view);
      }
      return send(404, { error: { message: 'unknown path' } });
    }

    const store = `/api/v1/stores/${this.btcpay.storeId}/invoices`;
    if (path.startsWith(store)) {
      if (req.headers.authorization !== `token ${this.btcpay.apiKey}`) return send(401, { message: 'bad key' });
      if (req.method === 'POST' && path === store) {
        const body = JSON.parse(raw) as { amount: string; currency: string; metadata: Record<string, unknown>; checkout: Record<string, unknown> };
        const id = `inv${++this.n}`;
        const invoice: FakeInvoice = {
          id,
          storeId: this.btcpay.storeId,
          status: 'New',
          amount: body.amount,
          currency: body.currency,
          checkoutLink: `https://btcpay.test/i/${id}`,
          metadata: body.metadata,
          checkout: body.checkout,
          headers: req.headers,
        };
        this.invoices.set(id, invoice);
        const { headers: _h, ...view } = invoice;
        return send(200, view);
      }
      const inv = this.invoices.get(path.slice(store.length + 1));
      if (req.method === 'GET' && inv) {
        const { headers: _h, ...view } = inv;
        return send(200, view);
      }
      return send(404, { message: 'not found' });
    }
    return send(404, { message: 'unknown path' });
  }
}
