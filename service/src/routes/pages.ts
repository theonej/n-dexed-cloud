// Serves the HTML pages (the website at /, the docs at /docs, the account
// pages) and their files, built once at startup.

import type { FastifyInstance, FastifyReply } from 'fastify';
import { version } from '../web/shared.js';

// People type passwords and paste tokens into these pages, so they get a
// strict policy: only their own script and styles, requests only to this
// origin, and no framing.
const CSP = [
  "default-src 'none'",
  "base-uri 'none'",
  "connect-src 'self'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "img-src 'self' data:",
  "script-src 'self'",
  "style-src 'self'",
].join('; ');

export interface PageFile {
  type: string;
  body: string;
  /** Set for files linked with a version (see asset()), which can then be cached. */
  cache?: string;
}

export const html = (body: string): PageFile => ({ type: 'text/html; charset=utf-8', body });

/** A stylesheet or script, and the versioned URL a page links it with. */
export function asset(path: string, body: string): PageFile & { href: string } {
  const type = path.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8';
  return { type, body, cache: 'public, max-age=86400', href: `${path}?v=${version(body)}` };
}

/** The headers every page and page file is sent with. */
export function setPageHeaders(reply: FastifyReply) {
  reply.header('content-security-policy', CSP);
  reply.header('x-content-type-options', 'nosniff');
  reply.header('referrer-policy', 'no-referrer');
}

/** Serves each file at its path, and redirects `${path}/` to the path for each HTML page. */
export function servePages(app: FastifyInstance, files: Record<string, PageFile>) {
  app.register(async (pages) => {
    pages.addHook('onSend', async (_req, reply, payload) => {
      setPageHeaders(reply);
      return payload;
    });
    for (const [url, file] of Object.entries(files)) {
      pages.get(url, { logLevel: 'warn', config: { page: true } }, async (_req, reply) => {
        reply.type(file.type);
        if (file.cache) reply.header('cache-control', file.cache);
        return file.body;
      });
      if (file.type.startsWith('text/html')) {
        pages.get(`${url}/`, { logLevel: 'warn', config: { page: true } }, async (_req, reply) => reply.redirect(url, 301));
      }
    }
  });
}
