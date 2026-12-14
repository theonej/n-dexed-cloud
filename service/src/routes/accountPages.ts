// The account pages, for people (web/account/pages.ts): /signup, /login,
// /account, /chat, /machines, /playground, /api-keys, /earnings, /billing, /admin,
// /verify-email and /reset-password, with their stylesheet and scripts, built
// once at startup.

import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { PAGES, renderPage } from '../web/account/pages.js';
import { PAGE_SCRIPTS } from '../web/account/scripts.js';
import { ACCOUNT_CSS } from '../web/account/style.js';
import { asset, html, servePages, type PageFile } from './pages.js';

export function accountPageRoutes(app: FastifyInstance, config: Config) {
  const css = asset('/static/account.css', ACCOUNT_CSS);
  const files: Record<string, PageFile> = { '/static/account.css': css };
  for (const name of PAGES) {
    const js = asset(`/static/${name}.js`, PAGE_SCRIPTS[name]);
    files[`/static/${name}.js`] = js;
    files[`/${name}`] = html(
      renderPage(name, {
        css: css.href,
        js: js.href,
        verifyHours: config.emailVerificationTtlHours,
        resetMinutes: config.passwordResetTtlMinutes,
        pricePerToken: config.pricePerTokenUsd,
        maxApiKeys: config.maxApiKeysPerAccount,
      }),
    );
  }
  servePages(app, files);
}
