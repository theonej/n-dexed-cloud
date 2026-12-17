// Runtime configuration, read once from the environment at startup.

import type { BtcPayConfig } from './billing/btcpay.js';
import type { StripeConfig } from './billing/stripe.js';

export interface Config {
  port: number;
  host: string;
  logLevel: string;

  /** DynamoDB table that holds every entity (single-table design). */
  tableName: string;
  /** Override the DynamoDB endpoint, for local development and tests. */
  dynamoEndpoint: string | undefined;
  awsRegion: string | undefined;

  /** HMAC key for session tokens. At least 32 characters. */
  jwtSecret: string;
  sessionTtlSeconds: number;

  /** KMS key that encrypts machine credentials. Required unless localSecretsKey is set. */
  kmsKeyId: string | undefined;
  /** 32-byte AES key for machine credentials, for local development only. */
  localSecretsKey: Buffer | undefined;

  /** Number of proxies in front of the service whose X-Forwarded-For entries are trusted (1 behind an ALB). */
  trustProxyHops: number;

  /** Allow machine endpoints on private, loopback and CGNAT addresses. Link-local and metadata addresses are always refused. */
  allowPrivateUpstreams: boolean;
  /** Allow http:// machine endpoints. Credentials and prompts then cross the network unencrypted. */
  allowPlaintextUpstreams: boolean;

  /** How long a request waits for an idle machine before it fails with 503. */
  queueTimeoutMs: number;
  /** A lease not renewed within this time is considered abandoned (for example, its task died). */
  leaseTtlMs: number;
  /** Machines tried for one request when a machine fails before answering. */
  maxUpstreamAttempts: number;
  upstreamConnectTimeoutMs: number;
  /** Upper bound on one proxied request, including generation. */
  upstreamTimeoutMs: number;
  /** Largest non-streaming response body accepted from a machine. */
  maxUpstreamResponseBytes: number;
  /** Largest request body accepted from clients (n-dexed's own limit is 8 MiB). */
  maxBodyBytes: number;

  healthCheckEnabled: boolean;
  healthCheckIntervalMs: number;
  healthCheckTimeoutMs: number;

  /** Per-request usage records expire after this many days. Hourly rollups keep 4x as long; daily rollups are kept. */
  usageRecordTtlDays: number;

  /** Node's keep-alive timeout; keep it above the load balancer's idle timeout. */
  keepAliveTimeoutMs: number;
  /** Time allowed for in-flight requests to finish after SIGTERM. */
  shutdownGraceMs: number;

  maxMachinesPerAccount: number;
  maxApiKeysPerAccount: number;

  /** Sign-ups allowed per client IP per hour, per task. */
  signupsPerHourPerIp: number;
  /** Login attempts allowed per client IP per minute, per task. */
  loginsPerMinutePerIp: number;

  /**
   * The address people use to reach the service, such as https://example.com.
   * Links in emails point here; it is never taken from a request's Host header.
   */
  publicUrl: string | undefined;
  /**
   * The API's address, when programs use another name than people do, such
   * as https://api.example.com. The website's code sample shows it. Default:
   * publicUrl.
   */
  apiUrl: string | undefined;
  /** Sender of verification and password-reset emails, such as "n-dexed cloud <no-reply@example.com>". Its domain must be verified in SES. */
  emailFrom: string | undefined;
  /** Region of the SES identity, when it differs from awsRegion. */
  sesRegion: string | undefined;
  /** SES configuration set for sending events (bounces, complaints), if any. */
  sesConfigurationSet: string | undefined;
  /** How long an email verification link works. */
  emailVerificationTtlHours: number;
  /** How long a password-reset link works. */
  passwordResetTtlMinutes: number;
  /** Password-reset requests allowed per client IP per hour, per task. */
  passwordResetsPerHourPerIp: number;
  /**
   * The least time, in seconds, between a page getting a form token and
   * sending its form (sign-up, password reset, contact): about the least a
   * person takes to fill one in (auth/forms.ts).
   */
  formWaitSeconds: number;
  /** How long a form token works. */
  formTokenTtlSeconds: number;
  /** Whether those forms need a form token. Off only for tests and local tools. */
  requireFormTokens: boolean;

  /** S3 bucket the n-dexed release workflow publishes binaries to. Downloads are off without it. */
  binariesBucket: string | undefined;
  /** Region of that bucket, when it differs from awsRegion. */
  binariesRegion: string | undefined;
  /** How long a download link works. */
  downloadLinkTtlSeconds: number;
  /** How long the download code in the install command (install.sh) works. */
  downloadCodeTtlSeconds: number;

  /** How long each task keeps the network figures of the public /models page before taking them again. */
  networkStatsCacheSeconds: number;

  /** Who gets the daily report of page views and sign-ups; none turns it off. */
  reportEmailTo: string[];
  /**
   * The administrators: accounts whose verified address is one of these
   * (lowercase) can see every machine on /admin. None turns the page off.
   */
  adminEmails: string[];
  /** Where messages from the form on the page for companies (/private-ai) are sent. */
  salesEmailTo: string;
  /**
   * Who is emailed the messages accounts send the administrators from the
   * Messages page. None: the administrators themselves (adminEmails).
   */
  messagesEmailTo: string[];
  /** The hour (UTC, 0-23) after which the previous day's report is sent. */
  reportHourUtc: number;

  /** Card payments for prepaid credit, through Stripe Checkout; null when not set up. */
  stripe: StripeConfig | null;
  /** Bitcoin payments for prepaid credit, through a BTCPay Server store; null when not set up. */
  btcpay: BtcPayConfig | null;
  /**
   * Monthly payouts of machine owners' earnings, through Stripe Connect;
   * null when off. They need Stripe (card payments) set up.
   */
  payouts: PayoutConfig | null;
}

export interface PayoutConfig {
  /** The day of each month (UTC, 1-28) payouts are made. */
  day: number;
  /** The least a payout can be, in whole dollars: smaller amounts wait for the next month. */
  minimumUsd: number;
  /** Days earnings wait before they can be paid out, so refunds and disputes can show up first. */
  holdDays: number;
}

type Env = Record<string, string | undefined>;

/**
 * The settings that may come in PAYMENTS_SECRETS instead: a JSON object of
 * them, as one Secrets Manager secret holds them in production. A variable
 * set on its own wins.
 */
const PAYMENT_SECRETS = ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'BTCPAY_API_KEY', 'BTCPAY_WEBHOOK_SECRET'] as const;

export function loadConfig(env: Env = process.env): Config {
  env = { ...paymentSecrets(env), ...Object.fromEntries(Object.entries(env).filter(([, v]) => v?.trim())) };
  const jwtSecret = required(env, 'JWT_SECRET');
  if (jwtSecret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters');

  const kmsKeyId = optional(env, 'SECRETS_KMS_KEY_ID');
  const localKey = optional(env, 'LOCAL_SECRETS_KEY');
  let localSecretsKey: Buffer | undefined;
  if (localKey) {
    localSecretsKey = Buffer.from(localKey, 'base64');
    if (localSecretsKey.length !== 32) throw new Error('LOCAL_SECRETS_KEY must be 32 bytes, base64-encoded');
  }
  if (!kmsKeyId && !localSecretsKey) throw new Error('set SECRETS_KMS_KEY_ID (or LOCAL_SECRETS_KEY for local development)');

  const stripe = stripeConfig(env);
  return {
    port: int(env, 'PORT', 8080),
    host: env.HOST ?? '0.0.0.0',
    logLevel: env.LOG_LEVEL ?? 'info',
    tableName: required(env, 'TABLE_NAME'),
    dynamoEndpoint: optional(env, 'DYNAMODB_ENDPOINT'),
    awsRegion: optional(env, 'AWS_REGION'),
    jwtSecret,
    sessionTtlSeconds: int(env, 'SESSION_TTL_SECONDS', 12 * 3600),
    kmsKeyId,
    localSecretsKey,
    trustProxyHops: int(env, 'TRUST_PROXY_HOPS', 0),
    allowPrivateUpstreams: bool(env, 'ALLOW_PRIVATE_UPSTREAMS', false),
    allowPlaintextUpstreams: bool(env, 'ALLOW_PLAINTEXT_UPSTREAMS', false),
    queueTimeoutMs: int(env, 'QUEUE_TIMEOUT_MS', 30_000),
    leaseTtlMs: int(env, 'LEASE_TTL_MS', 60_000),
    maxUpstreamAttempts: int(env, 'MAX_UPSTREAM_ATTEMPTS', 3),
    upstreamConnectTimeoutMs: int(env, 'UPSTREAM_CONNECT_TIMEOUT_MS', 5_000),
    upstreamTimeoutMs: int(env, 'UPSTREAM_TIMEOUT_MS', 10 * 60_000),
    maxUpstreamResponseBytes: int(env, 'MAX_UPSTREAM_RESPONSE_BYTES', 32 << 20),
    maxBodyBytes: int(env, 'MAX_BODY_BYTES', 8 << 20),
    healthCheckEnabled: bool(env, 'HEALTH_CHECK_ENABLED', true),
    healthCheckIntervalMs: int(env, 'HEALTH_CHECK_INTERVAL_MS', 30_000),
    healthCheckTimeoutMs: int(env, 'HEALTH_CHECK_TIMEOUT_MS', 5_000),
    usageRecordTtlDays: int(env, 'USAGE_RECORD_TTL_DAYS', 90),
    keepAliveTimeoutMs: int(env, 'KEEP_ALIVE_TIMEOUT_MS', 905_000),
    shutdownGraceMs: int(env, 'SHUTDOWN_GRACE_MS', 110_000),
    maxMachinesPerAccount: int(env, 'MAX_MACHINES_PER_ACCOUNT', 100),
    maxApiKeysPerAccount: int(env, 'MAX_API_KEYS_PER_ACCOUNT', 50),
    signupsPerHourPerIp: int(env, 'SIGNUPS_PER_HOUR_PER_IP', 20),
    loginsPerMinutePerIp: int(env, 'LOGINS_PER_MINUTE_PER_IP', 30),
    publicUrl: url(env, 'PUBLIC_URL'),
    apiUrl: url(env, 'API_URL'),
    emailFrom: optional(env, 'EMAIL_FROM'),
    sesRegion: optional(env, 'SES_REGION'),
    sesConfigurationSet: optional(env, 'SES_CONFIGURATION_SET'),
    emailVerificationTtlHours: int(env, 'EMAIL_VERIFICATION_TTL_HOURS', 48),
    passwordResetTtlMinutes: int(env, 'PASSWORD_RESET_TTL_MINUTES', 60),
    passwordResetsPerHourPerIp: int(env, 'PASSWORD_RESETS_PER_HOUR_PER_IP', 20),
    formWaitSeconds: int(env, 'FORM_WAIT_SECONDS', 3),
    formTokenTtlSeconds: int(env, 'FORM_TOKEN_TTL_SECONDS', 2 * 3600),
    requireFormTokens: bool(env, 'REQUIRE_FORM_TOKENS', true),
    binariesBucket: optional(env, 'BINARIES_BUCKET'),
    binariesRegion: optional(env, 'BINARIES_REGION'),
    downloadLinkTtlSeconds: int(env, 'DOWNLOAD_LINK_TTL_SECONDS', 300),
    downloadCodeTtlSeconds: int(env, 'DOWNLOAD_CODE_TTL_SECONDS', 3600),
    networkStatsCacheSeconds: int(env, 'NETWORK_STATS_CACHE_SECONDS', 60),
    reportEmailTo: emails(env, 'REPORT_EMAIL_TO'),
    adminEmails: emails(env, 'ADMIN_EMAILS').map((a) => a.toLowerCase()),
    reportHourUtc: hour(env, 'REPORT_HOUR_UTC', 13),
    salesEmailTo: email(env, 'SALES_EMAIL_TO', 'sales@n-dexed.com'),
    messagesEmailTo: emails(env, 'MESSAGES_EMAIL_TO').map((a) => a.toLowerCase()),
    stripe,
    btcpay: btcpayConfig(env),
    payouts: payoutConfig(env, stripe),
  };
}

function paymentSecrets(env: Env): Env {
  const raw = optional(env, 'PAYMENTS_SECRETS');
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('PAYMENTS_SECRETS must be a JSON object, such as {"STRIPE_SECRET_KEY": "rk_live_…"}');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('PAYMENTS_SECRETS must be a JSON object');
  const out: Env = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (!(PAYMENT_SECRETS as readonly string[]).includes(k)) {
      throw new Error(`PAYMENTS_SECRETS: unknown setting ${JSON.stringify(k)}; it may hold ${PAYMENT_SECRETS.join(', ')}`);
    }
    if (typeof v !== 'string') throw new Error(`PAYMENTS_SECRETS: ${k} must be a string`);
    out[k] = v;
  }
  return out;
}

/** Settings that only work together: all of them, or none (off). */
function group(env: Env, what: string, names: string[]): Record<string, string> | null {
  const values = Object.fromEntries(names.map((n) => [n, optional(env, n)]));
  const missing = names.filter((n) => values[n] === undefined);
  if (missing.length === names.length) return null;
  if (missing.length) throw new Error(`${what} needs ${names.join(', ')}; missing ${missing.join(', ')}`);
  return values as Record<string, string>;
}

function stripeConfig(env: Env): StripeConfig | null {
  const v = group(env, 'Card payments', ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET']);
  if (!v) return null;
  if (!/^(rk|sk)_(test|live)_/.test(v.STRIPE_SECRET_KEY!)) {
    throw new Error('STRIPE_SECRET_KEY must be a Stripe restricted key (rk_…) or secret key (sk_…)');
  }
  if (!v.STRIPE_WEBHOOK_SECRET!.startsWith('whsec_')) throw new Error("STRIPE_WEBHOOK_SECRET must be a webhook signing secret (whsec_…)");
  return {
    secretKey: v.STRIPE_SECRET_KEY!,
    webhookSecret: v.STRIPE_WEBHOOK_SECRET!,
    apiUrl: url(env, 'STRIPE_API_URL') ?? 'https://api.stripe.com',
  };
}

function btcpayConfig(env: Env): BtcPayConfig | null {
  const v = group(env, 'Bitcoin payments', ['BTCPAY_URL', 'BTCPAY_STORE_ID', 'BTCPAY_API_KEY', 'BTCPAY_WEBHOOK_SECRET']);
  if (!v) return null;
  return {
    url: url(env, 'BTCPAY_URL')!,
    storeId: v.BTCPAY_STORE_ID!,
    apiKey: v.BTCPAY_API_KEY!,
    webhookSecret: v.BTCPAY_WEBHOOK_SECRET!,
  };
}

function payoutConfig(env: Env, stripe: StripeConfig | null): PayoutConfig | null {
  if (!bool(env, 'PAYOUTS_ENABLED', false)) {
    const stray = ['PAYOUT_DAY', 'PAYOUT_MINIMUM_USD', 'PAYOUT_HOLD_DAYS'].filter((n) => optional(env, n) !== undefined);
    if (stray.length) throw new Error(`${stray.join(', ')} set, but payouts are off: set PAYOUTS_ENABLED=true, or remove them`);
    return null;
  }
  if (!stripe) throw new Error('Payouts are made through Stripe: set STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET, or PAYOUTS_ENABLED=false');
  const day = int(env, 'PAYOUT_DAY', 1);
  if (day < 1 || day > 28) throw new Error(`PAYOUT_DAY must be a day of the month from 1 to 28, got ${day}`);
  const minimumUsd = int(env, 'PAYOUT_MINIMUM_USD', 25);
  if (minimumUsd < 1) throw new Error('PAYOUT_MINIMUM_USD must be at least 1 (dollar)');
  const holdDays = int(env, 'PAYOUT_HOLD_DAYS', 30);
  if (holdDays > 365) throw new Error(`PAYOUT_HOLD_DAYS must be at most 365, got ${holdDays}`);
  return { day, minimumUsd, holdDays };
}

/** An http(s) origin, with any trailing slash removed. */
function url(env: Env, name: string): string | undefined {
  const v = optional(env, name);
  if (v === undefined) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(v);
  } catch {
    throw new Error(`${name} must be a URL such as https://api.example.com, got ${JSON.stringify(v)}`);
  }
  if (!/^https?:$/.test(parsed.protocol) || parsed.search || parsed.hash) {
    throw new Error(`${name} must be an http(s) URL without a query, got ${JSON.stringify(v)}`);
  }
  return v.replace(/\/+$/, '');
}

/** Comma-separated email addresses; none when unset. */
function emails(env: Env, name: string): string[] {
  const list = (optional(env, name) ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  for (const address of list) {
    if (!/^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(address)) {
      throw new Error(`${name} must be email addresses separated by commas, got ${JSON.stringify(address)}`);
    }
  }
  return list;
}

/** One email address. */
function email(env: Env, name: string, fallback: string): string {
  const list = emails(env, name);
  if (list.length > 1) throw new Error(`${name} must be one email address, got ${list.length}`);
  return list[0] ?? fallback;
}

/** An hour of the day, 0 to 23. */
function hour(env: Env, name: string, fallback: number): number {
  const h = int(env, name, fallback);
  if (h > 23) throw new Error(`${name} must be an hour from 0 to 23, got ${h}`);
  return h;
}

function optional(env: Env, name: string): string | undefined {
  const v = env[name]?.trim();
  return v ? v : undefined;
}

function required(env: Env, name: string): string {
  const v = optional(env, name);
  if (!v) throw new Error(`${name} is required`);
  return v;
}

function int(env: Env, name: string, fallback: number): number {
  const v = optional(env, name);
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a non-negative integer, got ${JSON.stringify(v)}`);
  return n;
}

function bool(env: Env, name: string, fallback: boolean): boolean {
  const v = optional(env, name);
  if (v === undefined) return fallback;
  if (/^(1|true|yes|on)$/i.test(v)) return true;
  if (/^(0|false|no|off)$/i.test(v)) return false;
  throw new Error(`${name} must be true or false, got ${JSON.stringify(v)}`);
}
