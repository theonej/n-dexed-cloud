import Fastify, { type FastifyError, type FastifyServerOptions } from 'fastify';
import type { Config } from './config.js';
import type { SecretCipher } from './crypto/cipher.js';
import type { Db } from './db/client.js';
import type { Mailer } from './email/mailer.js';
import { buildOpenApiDocument } from './docs/openapi.js';
import { ApiError, errorBody } from './errors.js';
import { accountRoutes } from './routes/account.js';
import { accountPageRoutes } from './routes/accountPages.js';
import { adminRoutes } from './routes/admin.js';
import { billingRoutes } from './routes/billing.js';
import { docsRoutes } from './routes/docs.js';
import { contactRoutes } from './routes/contact.js';
import { conversationRoutes } from './routes/conversations.js';
import { downloadRoutes } from './routes/downloads.js';
import { earningsRoutes } from './routes/earnings.js';
import { payoutRoutes } from './routes/payouts.js';
import { inferenceRoutes } from './routes/inference.js';
import { machineRoutes } from './routes/machines.js';
import { memoryRoutes } from './routes/memories.js';
import { playgroundRoutes } from './routes/playground.js';
import type { ReleaseStore } from './releases/store.js';
import { routerReportRoutes } from './routes/routerReports.js';
import { siteRoutes } from './routes/site.js';
import { unsubscribeRoutes } from './routes/unsubscribe.js';
import { type Services, createServices } from './services.js';
import { newId } from './util.js';

export interface BuildOptions {
  config: Config;
  db: Db;
  cipher: SecretCipher;
  /** Sends verification and password-reset emails (SES in production). */
  mailer: Mailer;
  /** The n-dexed binaries for download (S3 in production). Without it, downloads are off. */
  releases?: ReleaseStore | null;
  logger?: FastifyServerOptions['logger'];
}

export function buildApp(opts: BuildOptions) {
  const { config } = opts;
  const app = Fastify({
    logger: opts.logger ?? { level: config.logLevel, redact: ['req.headers.authorization'] },
    // Trust X-Forwarded-For only for the given number of proxies (1 behind an
    // ALB): req.ip is then the address the nearest trusted proxy saw.
    trustProxy: (_address: string, hop: number) => hop < config.trustProxyHops,
    bodyLimit: config.maxBodyBytes,
    keepAliveTimeout: config.keepAliveTimeoutMs,
    // Time allowed to receive a request (not to answer it): limits slow clients.
    requestTimeout: 60_000,
    genReqId: () => newId('req'),
    requestIdHeader: false,
    return503OnClosing: true,
  });

  // Every route, for the test that checks the API's are all documented. HTML
  // pages and their files (routes/pages.ts) are marked as such.
  const routes: { method: string; url: string; page: boolean }[] = [];
  app.addHook('onRoute', (r) => {
    const page = (r.config as { page?: boolean } | undefined)?.page === true;
    for (const method of [r.method].flat()) routes.push({ method, url: r.url, page });
  });

  const services: Services = createServices(config, opts.db, opts.cipher, opts.mailer, opts.releases ?? null, app.log);

  app.setErrorHandler((err: FastifyError | ApiError, req, reply) => {
    if (err instanceof ApiError) return reply.code(err.status).headers(err.headers).send(err.body());
    const status = err.statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send(errorBody(err.message, 'invalid_request_error', err.code));
    }
    req.log.error({ err }, 'unhandled error');
    return reply.code(500).send(errorBody('internal error', 'server_error'));
  });

  app.setNotFoundHandler((req, reply) =>
    reply.code(404).send(errorBody(`no route for ${req.method} ${req.url.split('?')[0]}`, 'not_found_error', 'route_not_found')),
  );

  // Load balancer health check. It does not touch DynamoDB, so a database
  // problem does not make every task look unhealthy at once.
  app.get('/healthz', async (_req, reply) => {
    if (services.state.draining) return reply.code(503).send({ status: 'draining' });
    return { status: 'ok', activeLeases: services.scheduler.activeLeases };
  });

  // The website for browsers (/, /downloads, /pricing, /models and /terms); for programs, the service information.
  siteRoutes(app, config, {
    name: 'n-dexed cloud control plane',
    docs: '/docs',
    signup: '/signup',
    login: '/login',
    downloads: '/downloads',
    pricing: '/pricing',
    models: '/models',
    terms: '/terms',
    openapi: '/docs/json',
    endpoints: {
      auth: [
        'POST /v1/auth/signup',
        'POST /v1/auth/login',
        'POST /v1/auth/verify-email',
        'POST /v1/auth/password-reset',
        'POST /v1/auth/password-reset/confirm',
        'GET /v1/forms/token',
      ],
      account: [
        'GET|PATCH|DELETE /v1/account',
        'POST /v1/account/verification-email',
        'POST /v1/account/password',
        'GET|POST /v1/account/api-keys',
        'DELETE /v1/account/api-keys/:id',
      ],
      machines: [
        'GET|POST /v1/machines',
        'GET|PATCH|DELETE /v1/machines/:id',
        'POST /v1/machines/:id/check',
        'PUT /v1/machines/:id/models',
      ],
      usage: [
        'GET /v1/usage',
        'GET /v1/machines/:id/usage',
        'GET /v1/machines/:id/requests',
        'GET /v1/requests/:requestId',
        'POST /v1/requests/:requestId/usage',
        'GET /v1/earnings',
      ],
      inference: ['POST /v1/chat/completions', 'POST /v1/completions', 'GET /v1/models'],
      playground: ['POST /v1/playground/chat/completions'],
      downloads: ['GET /v1/downloads', 'GET /v1/downloads/link', 'GET /v1/downloads/file', 'POST /v1/downloads/code'],
      billing: ['GET /v1/billing', 'POST /v1/billing/checkout', 'GET /v1/billing/payments', 'GET /v1/billing/payments/:id'],
      payouts: ['GET /v1/payouts', 'POST /v1/payouts/onboarding', 'POST /v1/payouts/dashboard'],
      routers: ['POST /v1/router/report'],
    },
  }, services.networkModels);

  // A page view, for the daily report: a page (HTML) that a GET answered in
  // full. Counted by its route, so query strings and unknown paths add nothing.
  app.addHook('onResponse', (req, reply, done) => {
    const type = reply.getHeader('content-type');
    if (req.method === 'GET' && reply.statusCode === 200 && typeof type === 'string' && type.startsWith('text/html') && req.routeOptions.url) {
      services.traffic.view(req.routeOptions.url, req.headers['user-agent']);
    }
    done();
  });

  accountRoutes(app, services);
  unsubscribeRoutes(app, services);
  machineRoutes(app, services);
  earningsRoutes(app, services);
  inferenceRoutes(app, services);
  memoryRoutes(app, services);
  playgroundRoutes(app, services);
  downloadRoutes(app, services);
  contactRoutes(app, services);
  conversationRoutes(app, services);
  billingRoutes(app, services);
  payoutRoutes(app, services);
  routerReportRoutes(app, services);
  adminRoutes(app, services);

  // API documentation: the page at /docs, the OpenAPI document at /docs/json and /docs/yaml.
  docsRoutes(app, buildOpenApiDocument(config));
  // The account pages, for people: /signup, /login, /account, /machines, /playground, /api-keys, /billing, /earnings, /admin, /customers, /verify-email, /reset-password.
  accountPageRoutes(app, config);

  app.addHook('onClose', async () => services.close());

  return { app, services, routes };
}
