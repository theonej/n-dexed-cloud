// The API documentation: the page at /docs, its two assets, and the OpenAPI
// document as JSON and YAML. Everything is built once, at startup.

import type { FastifyInstance } from 'fastify';
import type { OpenAPIV3 } from 'openapi-types';
import { stringify } from 'yaml';
import { DOCS_CSS, DOCS_JS } from '../docs/assets.js';
import { renderDocsPage } from '../docs/page.js';
import { asset, html, servePages } from './pages.js';

export function docsRoutes(app: FastifyInstance, document: OpenAPIV3.Document) {
  const css = asset('/docs/style.css', DOCS_CSS);
  const js = asset('/docs/script.js', DOCS_JS);
  servePages(app, {
    '/docs': html(renderDocsPage(document, { css: css.href, js: js.href })),
    '/docs/style.css': css,
    '/docs/script.js': js,
    '/docs/json': { type: 'application/json; charset=utf-8', body: JSON.stringify(document) },
    '/docs/yaml': { type: 'application/yaml; charset=utf-8', body: stringify(document) },
  });
}
