import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import type { Config } from './config.js';
import type { SecretCipher } from './crypto/cipher.js';
import { Authenticator, type Principal } from './auth/authenticator.js';
import { FormTokens } from './auth/forms.js';
import { RateLimiter } from './auth/rateLimit.js';
import { SessionSigner } from './auth/sessions.js';
import { BillingService } from './billing/service.js';
import { AccountRepo } from './db/accounts.js';
import { ApiKeyRepo } from './db/apiKeys.js';
import { MemoryRepo } from './db/memories.js';
import type { Db } from './db/client.js';
import { ConversationRepo } from './db/conversations.js';
import { type Customer, CustomerRepo } from './db/customers.js';
import { EmailLogRepo } from './db/emails.js';
import { MachineRepo } from './db/machines.js';
import { PaymentRepo } from './db/payments.js';
import { PayoutRepo } from './db/payouts.js';
import { StatsRepo } from './db/stats.js';
import { TokenRepo } from './db/tokens.js';
import { UsageRepo } from './db/usage.js';
import { type Mailer, Outbox } from './email/mailer.js';
import { WelcomeEmails } from './email/welcome.js';
import { UnsubscribeTokens } from './email/unsubscribe.js';
import { HealthChecker } from './health/checker.js';
import { MachineService } from './machines/service.js';
import { NetworkModels } from './network/models.js';
import { NetworkPool } from './network/pool.js';
import { PayoutJob } from './payouts/job.js';
import { PayoutService } from './payouts/service.js';
import { PLAYGROUND_REQUESTS_PER_MINUTE } from './playground/playground.js';
import { CONTACTS_PER_HOUR_PER_IP } from './routes/contact.js';
import { UsageRecorder } from './proxy/recorder.js';
import { DownloadCodes } from './releases/codes.js';
import type { ReleaseStore } from './releases/store.js';
import { Scheduler } from './proxy/scheduler.js';
import { DailyReport } from './stats/report.js';
import { TrafficCounter } from './stats/traffic.js';
import { UpstreamClient } from './upstream/client.js';

/** Login attempts allowed for one email address, whatever the client's IP. */
export const LOGIN_ATTEMPTS_PER_EMAIL = { limit: 10, windowMs: 15 * 60_000 };
/** Password-reset emails one address can be sent, so nobody can flood an inbox. */
export const PASSWORD_RESETS_PER_EMAIL = { limit: 3, windowMs: 60 * 60_000 };
/**
 * Reports one customer's routers can send in an hour: each sends one an hour,
 * and one a few seconds after machines join or leave.
 */
export const ROUTER_REPORTS_PER_HOUR = 600;
/** Verification emails one account can ask for again. */
export const VERIFICATION_EMAILS_PER_ACCOUNT = { limit: 5, windowMs: 60 * 60_000 };
/** Checkouts one account can start, so nobody fills a provider with abandoned ones. */
export const CHECKOUTS_PER_ACCOUNT = { limit: 20, windowMs: 60 * 60_000 };
/** Links to Stripe's payout pages one account can ask for. */
export const PAYOUT_LINKS_PER_ACCOUNT = { limit: 30, windowMs: 60 * 60_000 };
/** Messages one account can send the administrators, new conversations and follow-ups alike. */
export const MESSAGES_PER_ACCOUNT = { limit: 20, windowMs: 60 * 60_000 };

/** Everything the routes need, wired once per process. */
export interface Services {
  config: Config;
  db: Db;
  accounts: AccountRepo;
  apiKeys: ApiKeyRepo;
  memories: MemoryRepo;
  machines: MachineRepo;
  /** Private AI customers and their routers' reports. */
  customers: CustomerRepo;
  usage: UsageRepo;
  tokens: TokenRepo;
  payments: PaymentRepo;
  /** Prepaid credit: checkouts with Stripe and BTCPay Server, and their webhooks. */
  billing: BillingService;
  payouts: PayoutRepo;
  /** Machine owners' payouts, through Stripe Connect: setting them up, and what is owed. */
  payoutService: PayoutService;
  /** The monthly payout run. */
  payoutJob: PayoutJob;
  /** Other accounts' machines that serve the network, for requests the caller's own machines cannot answer. */
  networkPool: NetworkPool;
  outbox: Outbox;
  /** The record of emails sent, for the administrators. */
  emails: EmailLogRepo;
  /** Conversations between accounts and the administrators. */
  conversations: ConversationRepo;
  /** The welcome email, which the administrators send once to each confirmed account. */
  welcome: WelcomeEmails;
  /** The tokens in the links that unsubscribe an account from the emails it can do without. */
  unsubscribes: UnsubscribeTokens;
  /** Absolute links for emails, built from config.publicUrl. */
  links: {
    verifyEmail(token: string): string;
    resetPassword(token?: string): string;
    /** The FAQ on the home page. */
    faq(): string;
    /** A conversation on the account's Messages page, or the page itself. */
    messages(conversationId?: string): string;
    /** A conversation on the administrators' page. */
    inbox(conversationId: string): string;
    /** The /unsubscribe page for an account, and the link its emails' List-Unsubscribe header posts to. */
    unsubscribe(accountId: string): { page: string; oneClick: string };
  };
  sessions: SessionSigner;
  authn: Authenticator;
  upstream: UpstreamClient;
  scheduler: Scheduler;
  health: HealthChecker;
  recorder: UsageRecorder;
  machineService: MachineService;
  /** Network-wide figures for the public models page. */
  networkModels: NetworkModels;
  /** Page views and sign-ups per day, and the daily report about them. */
  stats: StatsRepo;
  traffic: TrafficCounter;
  report: DailyReport;
  /** The n-dexed binaries people download; null when no bucket is configured. */
  releases: ReleaseStore | null;
  /** The codes in the install command, which let install.sh download without a sign-in. */
  downloadCodes: DownloadCodes;
  /** The tokens the sign-up, password-reset and contact forms send, which show a person filled them in. */
  forms: FormTokens;
  limits: {
    signup: RateLimiter;
    login: RateLimiter;
    loginByEmail: RateLimiter;
    /** Uses of email links (verification, reset), per IP. */
    emailLinks: RateLimiter;
    passwordReset: RateLimiter;
    passwordResetByEmail: RateLimiter;
    verificationEmails: RateLimiter;
    /** Playground requests, per account. */
    playground: RateLimiter;
    /** Messages from the form on the page for companies, per IP. */
    contact: RateLimiter;
    /** Messages to the administrators, per account. */
    messages: RateLimiter;
    /** Checkouts for credit, per account. */
    checkout: RateLimiter;
    /** Links to Stripe's payout onboarding and dashboard, per account. */
    payoutLinks: RateLimiter;
    /** Reports from routers, per customer. */
    routerReports: RateLimiter;
  };
  state: { draining: boolean };
  log: FastifyBaseLogger;
  /** Authenticates a request; API keys are refused unless allowApiKey. */
  authenticate(req: FastifyRequest, allowApiKey: boolean): Promise<Principal>;
  /** Authenticates a router by its customer's license key. */
  authenticateLicense(req: FastifyRequest): Promise<Customer>;
  close(): void;
}

export function createServices(
  config: Config,
  db: Db,
  cipher: SecretCipher,
  mailer: Mailer,
  releases: ReleaseStore | null,
  log: FastifyBaseLogger,
): Services {
  const accounts = new AccountRepo(db);
  const apiKeys = new ApiKeyRepo(db);
  const memories = new MemoryRepo(db);
  const machines = new MachineRepo(db);
  const customers = new CustomerRepo(db);
  const usage = new UsageRepo(db, machines, config.usageRecordTtlDays);
  const tokens = new TokenRepo(db);
  const payments = new PaymentRepo(db);
  const emails = new EmailLogRepo(db);
  const outbox = new Outbox(mailer, log, emails);
  const publicUrl = config.publicUrl ?? `http://localhost:${config.port}`;
  const unsubscribes = new UnsubscribeTokens(config.jwtSecret);
  const links = {
    verifyEmail: (token: string) => `${publicUrl}/verify-email#${token}`,
    resetPassword: (token?: string) => `${publicUrl}/reset-password${token ? `#${token}` : ''}`,
    faq: () => `${publicUrl}/#faq`,
    messages: (conversationId?: string) => `${publicUrl}/messages${conversationId ? `?id=${conversationId}` : ''}`,
    inbox: (conversationId: string) => `${publicUrl}/inbox?id=${conversationId}`,
    /**
     * The page carries the token after "#", as the other emailed links do;
     * the mail program's button posts to the API, so its token is in the query.
     */
    unsubscribe: (accountId: string) => {
      const token = unsubscribes.issue(accountId);
      return { page: `${publicUrl}/unsubscribe#${token}`, oneClick: `${publicUrl}/v1/email/unsubscribe?token=${token}` };
    },
  };
  const billing = new BillingService(
    payments,
    { stripe: config.stripe, btcpay: config.btcpay },
    { payment: (id, cancelled) => `${publicUrl}/billing?payment=${id}${cancelled ? '&cancelled=1' : ''}` },
    log,
  );
  const payouts = new PayoutRepo(db);
  const payoutService = new PayoutService(
    { accounts, payouts, machines, usage },
    config.payouts,
    config.stripe,
    { earnings: (query) => `${publicUrl}/earnings?${query}` },
    log,
  );
  const payoutJob = new PayoutJob(payoutService, { accounts, payouts }, log);
  const sessions = new SessionSigner(config.jwtSecret, config.sessionTtlSeconds);
  const authn = new Authenticator(accounts, apiKeys, customers, sessions, (err) => log.warn({ err }, 'api key touch failed'));
  const upstream = new UpstreamClient(cipher, {
    allowPrivate: config.allowPrivateUpstreams,
    connectTimeoutMs: config.upstreamConnectTimeoutMs,
  });
  const scheduler = new Scheduler(machines, config.leaseTtlMs, log);
  const health = new HealthChecker(
    machines,
    upstream,
    { intervalMs: config.healthCheckIntervalMs, timeoutMs: config.healthCheckTimeoutMs },
    log,
  );
  const recorder = new UsageRecorder(usage, log);
  const machineService = new MachineService(machines, cipher, upstream, health, config);
  const networkModels = new NetworkModels(machines, usage, config.networkStatsCacheSeconds * 1000, log);
  const stats = new StatsRepo(db);
  const traffic = new TrafficCounter(stats, log);
  const state = { draining: false };
  const welcome = new WelcomeEmails(accounts, outbox, { faq: links.faq(), messages: links.messages(), unsubscribe: links.unsubscribe }, log, { stopping: () => state.draining });
  const report = new DailyReport(stats, outbox, { to: config.reportEmailTo, hourUtc: config.reportHourUtc, siteUrl: publicUrl }, log);
  const limits = {
    signup: new RateLimiter(config.signupsPerHourPerIp, 60 * 60_000),
    login: new RateLimiter(config.loginsPerMinutePerIp, 60_000),
    loginByEmail: new RateLimiter(LOGIN_ATTEMPTS_PER_EMAIL.limit, LOGIN_ATTEMPTS_PER_EMAIL.windowMs),
    emailLinks: new RateLimiter(config.loginsPerMinutePerIp, 60_000),
    passwordReset: new RateLimiter(config.passwordResetsPerHourPerIp, 60 * 60_000),
    passwordResetByEmail: new RateLimiter(PASSWORD_RESETS_PER_EMAIL.limit, PASSWORD_RESETS_PER_EMAIL.windowMs),
    verificationEmails: new RateLimiter(VERIFICATION_EMAILS_PER_ACCOUNT.limit, VERIFICATION_EMAILS_PER_ACCOUNT.windowMs),
    playground: new RateLimiter(PLAYGROUND_REQUESTS_PER_MINUTE, 60_000),
    contact: new RateLimiter(CONTACTS_PER_HOUR_PER_IP, 60 * 60_000),
    messages: new RateLimiter(MESSAGES_PER_ACCOUNT.limit, MESSAGES_PER_ACCOUNT.windowMs),
    checkout: new RateLimiter(CHECKOUTS_PER_ACCOUNT.limit, CHECKOUTS_PER_ACCOUNT.windowMs),
    payoutLinks: new RateLimiter(PAYOUT_LINKS_PER_ACCOUNT.limit, PAYOUT_LINKS_PER_ACCOUNT.windowMs),
    routerReports: new RateLimiter(ROUTER_REPORTS_PER_HOUR, 60 * 60_000),
  };
  return {
    config,
    db,
    accounts,
    apiKeys,
    memories,
    machines,
    customers,
    usage,
    tokens,
    payments,
    billing,
    payouts,
    payoutService,
    payoutJob,
    networkPool: new NetworkPool(machines),
    outbox,
    emails,
    conversations: new ConversationRepo(db),
    welcome,
    unsubscribes,
    links,
    sessions,
    authn,
    upstream,
    scheduler,
    health,
    recorder,
    machineService,
    networkModels,
    stats,
    traffic,
    report,
    releases,
    downloadCodes: new DownloadCodes(config.jwtSecret, config.downloadCodeTtlSeconds),
    forms: new FormTokens(config.jwtSecret, {
      waitSeconds: config.formWaitSeconds,
      ttlSeconds: config.formTokenTtlSeconds,
      required: config.requireFormTokens,
    }),
    limits,
    state,
    log,
    async authenticate(req, allowApiKey) {
      const p = await authn.authenticate(req, { allowApiKey });
      req.principal = p;
      return p;
    },
    authenticateLicense: (req) => authn.license(req),
    close() {
      for (const l of Object.values(limits)) l.close();
      upstream.close();
      mailer.close?.();
      releases?.close();
    },
  };
}
