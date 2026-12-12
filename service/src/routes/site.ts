// The website at /. The same URL answers programs with the service
// information (JSON), as before: only a request whose Accept header prefers
// HTML, as a browser's does, gets the page.

import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { renderSitePage } from '../web/site/page.js';
import { SITE_CSS } from '../web/site/style.js';
import { asset, html, servePages, setPageHeaders } from './pages.js';

export function siteRoutes(app: FastifyInstance, config: Config, info: object) {
  const css = asset('/static/site.css', SITE_CSS);
  const page = html(
    renderSitePage({
      css: css.href,
      apiBase: `${config.publicUrl ?? 'https://api.example.com'}/v1`,
      year: new Date().getUTCFullYear(),
    }),
  );
  servePages(app, { '/static/site.css': css });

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
