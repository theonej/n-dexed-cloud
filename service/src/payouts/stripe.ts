// Payouts to machine owners, through Stripe Connect. An owner who sets up
// payouts gets a connected account (Accounts v2, /v2/core/accounts) with the
// recipient configuration: it can receive transfers from the platform's
// Stripe balance. The owner gives their identity, tax and bank details on
// Stripe's hosted onboarding pages, never here, and later reaches their
// payouts and bank details in Stripe's Express dashboard. A payout is a
// transfer (/v1/transfers) from the platform's balance to the owner's
// account; Stripe then pays it into their bank on the account's own schedule.
//
// Calls Stripe's REST API directly, as billing/stripe.ts does. v2 endpoints
// take and return JSON; v1 endpoints take forms.

import { ProviderError } from '../billing/provider.js';
import type { StripeConfig } from '../billing/stripe.js';

/**
 * The Stripe API version of these calls: the version Stripe's reference for
 * Accounts v2 and account links shows. v2 endpoints need one in every call.
 */
export const STRIPE_CONNECT_API_VERSION = '2026-11-18.endive';
const TIMEOUT_MS = 15_000;

/** A Stripe refusal: its HTTP status, and its error code when it gave one (such as balance_insufficient). */
export class StripeError extends ProviderError {
  constructor(
    message: string,
    status: number | undefined,
    readonly code: string | undefined,
  ) {
    super(message, status);
  }

  /**
   * Stripe answered, and said no: asking again with the same request gets the
   * same answer. Not for rate limits, conflicts, Stripe's own errors, or when
   * Stripe could not be reached.
   */
  get refused(): boolean {
    return this.status !== undefined && this.status >= 400 && this.status < 500 && this.status !== 409 && this.status !== 429;
  }
}

/** The part of a v2 Account these payouts read. */
export interface ConnectAccount {
  id: string;
  /**
   * Whether the account can receive transfers: Stripe's status of its
   * stripe_transfers capability (active, pending, restricted and so on), or
   * null when Stripe gave none.
   */
  transfers: string | null;
  /** How soon Stripe needs more information: currently_due, past_due, eventually_due, or null for nothing due. */
  due: string | null;
}

export interface AccountLink {
  url: string;
  /** When the link stops working; it works once. */
  expiresAt: string | null;
}

export interface Transfer {
  id: string;
  amount: number;
  currency: string;
  destination: string | null;
  transfer_group: string | null;
}

export interface TransferRequest {
  amountCents: number;
  /** The owner's connected account. */
  destination: string;
  /** Names the payout in Stripe; finds its transfer again after a failure. */
  group: string;
  description: string;
  metadata: Record<string, string>;
}

export class StripeConnect {
  constructor(private readonly config: StripeConfig) {}

  /** Makes a US account that can receive transfers. The same idempotency key returns the same account. */
  async createAccount(r: { email: string; name: string; accountId: string }, idempotencyKey: string): Promise<ConnectAccount> {
    const body = {
      contact_email: r.email,
      ...(r.name ? { display_name: r.name } : {}),
      identity: { country: 'us' },
      dashboard: 'express',
      defaults: { responsibilities: { fees_collector: 'application', losses_collector: 'application' } },
      configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } } },
      metadata: { accountId: r.accountId },
      include: ['configuration.recipient', 'requirements'],
    };
    return connectAccount(await this.call('POST', '/v2/core/accounts', { json: body }, idempotencyKey));
  }

  async getAccount(id: string): Promise<ConnectAccount> {
    const query = 'include[0]=configuration.recipient&include[1]=requirements';
    return connectAccount(await this.call('GET', `/v2/core/accounts/${encodeURIComponent(id)}?${query}`));
  }

  /** A link to Stripe's onboarding pages, which come back to returnUrl when done, or to refreshUrl when the link has expired. */
  async onboardingLink(account: string, returnUrl: string, refreshUrl: string): Promise<AccountLink> {
    return accountLink(
      await this.call('POST', '/v2/core/account_links', {
        json: {
          account,
          use_case: { type: 'account_onboarding', account_onboarding: { return_url: returnUrl, refresh_url: refreshUrl } },
        },
      }),
    );
  }

  /** A link into the account's Express dashboard; an expired one leads to refreshUrl. */
  async dashboardLink(account: string, refreshUrl: string): Promise<AccountLink> {
    return accountLink(
      await this.call('POST', '/v2/core/account_links', {
        json: { account, use_case: { type: 'account_dashboard', account_dashboard: { refresh_url: refreshUrl } } },
      }),
    );
  }

  /** The transfer made for a payout, found by its transfer group; null if there is none. */
  async findTransfer(group: string): Promise<Transfer | null> {
    const list = await this.call<{ data?: Transfer[] }>('GET', `/v1/transfers?${new URLSearchParams({ transfer_group: group, limit: '1' })}`);
    return list.data?.[0] ?? null;
  }

  async createTransfer(r: TransferRequest, idempotencyKey: string): Promise<Transfer> {
    const form = new URLSearchParams({
      amount: String(r.amountCents),
      currency: 'usd',
      destination: r.destination,
      transfer_group: r.group,
      description: r.description,
    });
    for (const [k, v] of Object.entries(r.metadata)) form.set(`metadata[${k}]`, v);
    const transfer = await this.call<Transfer>('POST', '/v1/transfers', { form }, idempotencyKey);
    if (!transfer.id) throw new ProviderError('Stripe returned a transfer without an id');
    return transfer;
  }

  private async call<T = Record<string, unknown>>(
    method: 'GET' | 'POST',
    path: string,
    body?: { json: unknown } | { form: URLSearchParams },
    idempotencyKey?: string,
  ): Promise<T> {
    let res: Response;
    try {
      res = await fetch(this.config.apiUrl + path, {
        method,
        headers: {
          authorization: `Bearer ${this.config.secretKey}`,
          'stripe-version': STRIPE_CONNECT_API_VERSION,
          ...(body && 'json' in body ? { 'content-type': 'application/json' } : {}),
          ...(body && 'form' in body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
          ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
        },
        ...(body ? { body: 'json' in body ? JSON.stringify(body.json) : body.form.toString() } : {}),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new ProviderError(`Stripe could not be reached: ${(err as Error).message}`);
    }
    const parsed = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || !parsed) {
      // v1 wraps errors in "error"; read the code and message wherever they are.
      const e = (parsed?.error && typeof parsed.error === 'object' ? parsed.error : parsed ?? {}) as { message?: unknown; code?: unknown };
      const message = typeof e.message === 'string' ? e.message : 'no details';
      throw new StripeError(`Stripe answered HTTP ${res.status}: ${message}`, res.status, typeof e.code === 'string' ? e.code : undefined);
    }
    return parsed as T;
  }
}

/** Reads what payouts need from a v2 Account, wherever Stripe leaves fields out. */
export function connectAccount(a: Record<string, unknown>): ConnectAccount {
  if (typeof a.id !== 'string') throw new ProviderError('Stripe returned an account without an id');
  const dig = (o: unknown, ...path: string[]): unknown =>
    path.reduce<unknown>((at, k) => (at && typeof at === 'object' ? (at as Record<string, unknown>)[k] : undefined), o);
  const transfers = dig(a, 'configuration', 'recipient', 'capabilities', 'stripe_balance', 'stripe_transfers', 'status');
  const due = dig(a, 'requirements', 'summary', 'minimum_deadline', 'status');
  return { id: a.id, transfers: typeof transfers === 'string' ? transfers : null, due: typeof due === 'string' ? due : null };
}

function accountLink(l: Record<string, unknown>): AccountLink {
  if (typeof l.url !== 'string' || !/^https:\/\//.test(l.url)) throw new ProviderError('Stripe returned an account link without an address');
  return { url: l.url, expiresAt: typeof l.expires_at === 'string' ? l.expires_at : null };
}
