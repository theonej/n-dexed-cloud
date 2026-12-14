// Resolves the Authorization header to an account. Two kinds of credential:
//
//   session tokens (JWT, from signup/login): everything, including account
//   and API key management;
//   API keys ("ndx_..."): inference, machines and usage, but not account
//   settings or other API keys, so a leaked key cannot take over the account.
//
// Routers of private AI customers use a third kind, license keys ("ndr_..."),
// which only report machines and download n-dexed: see license().

import type { FastifyRequest } from 'fastify';
import type { Account, AccountRepo } from '../db/accounts.js';
import { API_KEY_PREFIX, type ApiKey, type ApiKeyRepo } from '../db/apiKeys.js';
import { type Customer, type CustomerRepo, LICENSE_KEY_PREFIX } from '../db/customers.js';
import { forbidden, unauthorized } from '../errors.js';
import { sha256Hex } from '../util.js';
import type { SessionSigner } from './sessions.js';

export type Principal =
  | { kind: 'session'; accountId: string; account: Account }
  | { kind: 'apiKey'; accountId: string; apiKeyId: string };

declare module 'fastify' {
  interface FastifyRequest {
    principal?: Principal;
  }
}

const API_KEY_CACHE_MS = 30_000;
const API_KEY_CACHE_MAX = 10_000;
const TOUCH_INTERVAL_MS = 5 * 60_000;

export class Authenticator {
  // Verified API keys, by hash. A deleted key keeps working on a task for at
  // most API_KEY_CACHE_MS.
  private readonly keyCache = new Map<string, { key: ApiKey; expires: number }>();
  private readonly lastTouched = new Map<string, number>();

  constructor(
    private readonly accounts: AccountRepo,
    private readonly apiKeys: ApiKeyRepo,
    private readonly customers: CustomerRepo,
    private readonly sessions: SessionSigner,
    private readonly onError: (err: unknown) => void,
  ) {}

  async authenticate(req: FastifyRequest, opts: { allowApiKey: boolean }): Promise<Principal> {
    const token = bearer(req.headers.authorization);
    if (!token) throw unauthorized('send a session token or API key as "Authorization: Bearer <token>"');

    if (token.startsWith(LICENSE_KEY_PREFIX)) {
      throw forbidden('a license key can only report machines and download n-dexed; this endpoint needs a session token or API key');
    }
    if (token.startsWith(API_KEY_PREFIX)) {
      if (!opts.allowApiKey) throw forbidden('this endpoint needs a session token from /v1/auth/login, not an API key');
      const key = await this.verifyApiKey(token);
      if (!key) throw unauthorized('invalid API key');
      return { kind: 'apiKey', accountId: key.accountId, apiKeyId: key.keyId };
    }

    const claims = await this.sessions.verify(token);
    if (!claims) throw unauthorized('invalid or expired session token');
    const account = await this.accounts.get(claims.accountId);
    if (!account || account.sessionVersion !== claims.sessionVersion) {
      throw unauthorized('session is no longer valid; log in again');
    }
    return { kind: 'session', accountId: account.accountId, account };
  }

  /**
   * The customer whose license key the request carries. Suspended customers
   * are refused. Not cached: routers report hourly, and a suspension or a
   * new key works at once.
   */
  async license(req: FastifyRequest): Promise<Customer> {
    const token = bearer(req.headers.authorization);
    if (!token || !token.startsWith(LICENSE_KEY_PREFIX)) {
      throw unauthorized('send the license key n-dexed gave you as "Authorization: Bearer ndr_..."');
    }
    const customer = await this.customers.findByLicense(token);
    if (!customer) throw unauthorized('invalid license key');
    if (customer.status !== 'active') throw forbidden('this license key is suspended: contact n-dexed', 'license_suspended');
    return customer;
  }

  /** Drops a key from this task's cache (the deleting task calls this). */
  forget(keyId: string) {
    for (const [hash, entry] of this.keyCache) if (entry.key.keyId === keyId) this.keyCache.delete(hash);
  }

  private async verifyApiKey(secret: string): Promise<ApiKey | null> {
    const hash = sha256Hex(secret);
    const now = Date.now();
    const cached = this.keyCache.get(hash);
    if (cached && cached.expires > now) {
      this.touch(hash, now);
      return cached.key;
    }
    const key = await this.apiKeys.findBySecret(secret);
    if (!key) {
      this.keyCache.delete(hash);
      return null;
    }
    if (this.keyCache.size >= API_KEY_CACHE_MAX) {
      const oldest = this.keyCache.keys().next();
      if (!oldest.done) this.keyCache.delete(oldest.value);
    }
    this.keyCache.set(hash, { key, expires: now + API_KEY_CACHE_MS });
    this.touch(hash, now);
    return key;
  }

  /** Updates lastUsedAt at most every few minutes per key, off the request path. */
  private touch(hash: string, now: number) {
    const last = this.lastTouched.get(hash) ?? 0;
    if (now - last < TOUCH_INTERVAL_MS) return;
    this.lastTouched.set(hash, now);
    if (this.lastTouched.size > API_KEY_CACHE_MAX) this.lastTouched.clear();
    this.apiKeys.touch(hash).catch(this.onError);
  }
}

/** True when the request carries a license key rather than a session token or API key. */
export function hasLicenseKey(req: FastifyRequest): boolean {
  return bearer(req.headers.authorization)?.startsWith(LICENSE_KEY_PREFIX) ?? false;
}

function bearer(header: string | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return m?.[1] ?? null;
}
