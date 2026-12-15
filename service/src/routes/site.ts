// The website: its home page at /, the download page at /downloads (and the
// install script it offers, /install.sh), the pricing page at /pricing, the
// models page at /models, the page for companies at /private-ai and the terms
// of service at /terms. The root URL answers programs with the service
// information (JSON), as before: only a request whose Accept header prefers
// HTML, as a browser's does, gets the page.

import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import type { NetworkModels, NetworkModelsSnapshot } from '../network/models.js';
import { installScript } from '../web/downloads/install.js';
import { renderDownloadsPage } from '../web/downloads/page.js';
import { renderModelsPage } from '../web/models/page.js';
import { MODELS_CSS } from '../web/models/style.js';
import { renderPricingPage } from '../web/pricing/page.js';
import { PRICING_CSS } from '../web/pricing/style.js';
import { renderPrivateAiPage } from '../web/private-ai/page.js';
import { PRIVATE_AI_JS } from '../web/private-ai/scripts.js';
import { PRIVATE_AI_CSS } from '../web/private-ai/style.js';
import { DOWNLOADS_JS } from '../web/downloads/scripts.js';
import { DOWNLOADS_CSS } from '../web/downloads/style.js';
import { renderSitePage } from '../web/site/page.js';
import { SITE_CSS } from '../web/site/style.js';
import { renderTermsPage } from '../web/terms/page.js';
import { TERMS_CSS } from '../web/terms/style.js';
import { asset, html, servePages, setPageHeaders } from './pages.js';

export function siteRoutes(app: FastifyInstance, config: Config, info: object, networkModels: NetworkModels) {
  const year = new Date().getUTCFullYear();
  const css = asset('/static/site.css', SITE_CSS);
  const page = html(renderSitePage({ css: css.href, apiBase: `${config.apiUrl ?? config.publicUrl ?? 'https://api.example.com'}/v1`, year, payouts: config.payouts }));
  const downloadsCss = asset('/static/downloads.css', DOWNLOADS_CSS);
  const downloadsJs = asset('/static/downloads.js', DOWNLOADS_JS);
  const pricingCss = asset('/static/pricing.css', PRICING_CSS);
  const modelsCss = asset('/static/models.css', MODELS_CSS);
  const termsCss = asset('/static/terms.css', TERMS_CSS);
  const privateAiCss = asset('/static/private-ai.css', PRIVATE_AI_CSS);
  const privateAiJs = asset('/static/private-ai.js', PRIVATE_AI_JS);
  servePages(app, {
    '/static/site.css': css,
    '/static/downloads.css': downloadsCss,
    '/static/downloads.js': downloadsJs,
    '/static/pricing.css': pricingCss,
    '/static/models.css': modelsCss,
    '/static/terms.css': termsCss,
    '/static/private-ai.css': privateAiCss,
    '/static/private-ai.js': privateAiJs,
    '/downloads': html(renderDownloadsPage({ siteCss: css.href, css: downloadsCss.href, js: downloadsJs.href, year })),
    // Plain text, so that people can read it before they run it.
    '/install.sh': {
      type: 'text/plain; charset=utf-8',
      body: installScript(config.apiUrl ?? config.publicUrl ?? `http://localhost:${config.port}`),
      cache: 'public, max-age=300',
    },
    '/pricing': html(renderPricingPage({ siteCss: css.href, css: pricingCss.href, year, payments: { card: config.stripe !== null, bitcoin: config.btcpay !== null } })),
    '/private-ai': html(renderPrivateAiPage({ siteCss: css.href, css: privateAiCss.href, js: privateAiJs.href, year })),
    '/terms': html(renderTermsPage({ siteCss: css.href, css: termsCss.href, year, recordDays: config.usageRecordTtlDays, payouts: config.payouts })),
  });

  // Rendered for each request, from figures taken at most a few seconds or
  // minutes ago (config.networkStatsCacheSeconds).
  const pageRoute = { logLevel: 'warn' as const, config: { page: true } };
  app.get('/models', pageRoute, async (req, reply) => {
    let snapshot: NetworkModelsSnapshot | null = null;
    try {
      snapshot = await networkModels.snapshot();
    } catch (err) {
      req.log.error({ err }, 'could not take the network figures');
      reply.code(503);
    }
    setPageHeaders(reply);
    return reply
      .type('text/html; charset=utf-8')
      .send(renderModelsPage({ siteCss: css.href, css: modelsCss.href, year, snapshot, refreshSeconds: config.networkStatsCacheSeconds }));
  });
  app.get('/models/', pageRoute, async (_req, reply) => reply.redirect('/models', 301));

  app.get('/', async (req, reply) => {
    // Caches must keep the two answers apart.
    reply.header('vary', 'accept');
    if (!prefersHtml(req.headers.accept)) return info;
    setPageHeaders(reply);
    return reply.type(page.type).send(page.body);
  });
}

/**
 * Whether an Accept header prefers HTML to JSON. Browsers ask for text/html
 * first; curl, fetch() and SDKs accept anything or ask for application/json,
 * and get JSON.
 */
export function prefersHtml(accept: string | undefined): boolean {
  if (!accept) return false;
  const q = new Map<string, number>();
  for (const part of accept.toLowerCase().split(',')) {
    const [type, ...params] = part.split(';').map((s) => s.trim());
    if (!type) continue;
    const value = params.find((p) => p.startsWith('q='));
    const quality = value ? Number(value.slice(2)) : 1;
    q.set(type, Number.isFinite(quality) ? quality : 0);
  }
  const html = q.get('text/html') ?? 0;
  const json = q.get('application/json') ?? q.get('*/*') ?? 0;
  return html > 0 && html >= json;
}
