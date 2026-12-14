// Renders the OpenAPI document as the HTML page at /docs: one quiet column of
// text, a sidebar, request and response fields inline, and a small "Try it"
// form per endpoint. The page is built once, at startup. Its script and
// styles are separate files (assets.ts) so the content security policy can
// forbid inline code.

import { Marked } from 'marked';
import type { OpenAPIV3 } from 'openapi-types';
import { FAVICON, esc } from '../web/shared.js';

// Schemas generated from zod are JSON Schema 2020-12, looser than the
// OpenAPI 3.0 types, so they are handled as plain objects.
type Schema = { [key: string]: any };
type Mode = 'request' | 'response';

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

/** Example values for path parameters, by name. */
const PATH_EXAMPLES: Record<string, string> = { id: 'mach_…', keyId: 'key_…', requestId: 'req_…' };

/** `assets` are the URLs of the stylesheet and script. */
export function renderDocsPage(doc: OpenAPIV3.Document, assets: { css: string; js: string }): string {
  const components = (doc.components?.schemas ?? {}) as Record<string, Schema>;
  const resolve = (s: Schema | undefined): Schema => {
    let out = s ?? {};
    for (let i = 0; typeof out.$ref === 'string' && i < 10; i++) out = components[out.$ref.slice(out.$ref.lastIndexOf('/') + 1)] ?? {};
    return out;
  };

  // ---- markdown ----

  const headings: { id: string; text: string }[] = [];
  const md = new Marked({ gfm: true });
  md.use({
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        const text = html.replace(/<[^>]+>/g, '');
        const id = slug(text);
        if (depth === 2) headings.push({ id, text });
        return `<h${depth} id="${id}">${html}</h${depth}>\n`;
      },
      // Inline code wraps only at its spaces, never inside a word such as n-dexed (see .words in the CSS).
      codespan({ text }) {
        const words = text.split(' ');
        if (words.length === 1) return `<code>${esc(text)}</code>`;
        return `<code class="words">${words.map((w) => `<span>${esc(w)}</span>`).join(' ')}</code>`;
      },
    },
  });
  const block = (text: string | undefined) => (text ? md.parse(text, { async: false }) : '');
  const inline = (text: string | undefined) => (text ? md.parseInline(text, { async: false }) : '');

  // ---- schemas ----

  const label = (s0: Schema | undefined): string => {
    const s = resolve(s0);
    if ('const' in s) return JSON.stringify(s.const);
    if (Array.isArray(s.enum)) return s.enum.map((v: unknown) => JSON.stringify(v)).join(' | ');
    const alternatives: Schema[] | undefined = s.anyOf ?? s.oneOf;
    if (Array.isArray(alternatives)) {
      const parts = alternatives.map(label);
      const others = [...new Set(parts.filter((p) => p !== 'null'))];
      return others.join(' or ') + (parts.includes('null') ? ' or null' : '');
    }
    if (s.type === 'array') return `array of ${plural(label(s.items))}`;
    if (s.format === 'date-time') return 'timestamp';
    if (s.format === 'email') return 'email';
    return typeof s.type === 'string' ? s.type : 'any';
  };

  /** The object schema, or object alternatives, to list beneath a field, if any. */
  const expandable = (s0: Schema): Schema | undefined => {
    const s = resolve(s0);
    if (s.properties || s.oneOf?.every((v: Schema) => resolve(v).properties)) return s;
    const object = (s.anyOf as Schema[] | undefined)?.map(resolve).find((v) => v.properties);
    if (object) return object;
    if (s.type === 'array') {
      const items = resolve(s.items);
      if (items.properties) return items;
    }
    return undefined;
  };

  const notes = (s0: Schema): string => {
    const s = { ...resolve(s0), ...s0 };
    const out: string[] = [];
    if ('default' in s) out.push(`Default <code>${esc(JSON.stringify(s.default))}</code>.`);
    const min = s.minimum, max = s.maximum, over = s.exclusiveMinimum;
    if (min !== undefined && max !== undefined) out.push(`From ${min} to ${max}.`);
    else if (over !== undefined && max !== undefined) out.push(`Over ${over}, up to ${max}.`);
    else if (min !== undefined && min !== 0) out.push(`At least ${min}.`);
    else if (over !== undefined) out.push(`Over ${over}.`);
    else if (max !== undefined) out.push(`Up to ${max}.`);
    if (s.type === 'array' && s.maxItems !== undefined) out.push(`Up to ${s.maxItems} items.`);
    if (s.type === 'array' && s.minItems) out.push(`At least ${s.minItems}.`);
    return out.length ? `<span class="note">${out.join(' ')}</span>` : '';
  };

  const fields = (s0: Schema, mode: Mode, depth = 0): string => {
    const s = resolve(s0);
    if (Array.isArray(s.oneOf)) {
      return s.oneOf
        .map((v: Schema) => `<div class="variant"><p class="variant-label">${variantLabel(resolve(v))}</p>${fields(v, mode, depth)}</div>`)
        .join('');
    }
    const required = new Set<string>(s.required ?? []);
    const rows = Object.entries((s.properties ?? {}) as Record<string, Schema>).map(([name, p]) => {
      const flag =
        mode === 'request'
          ? required.has(name) ? '<span class="flag">required</span>' : ''
          : required.has(name) ? '' : '<span class="flag">optional</span>';
      const child = depth < 4 ? expandable(p) : undefined;
      const description = p.description ?? resolve(p).description;
      return (
        `<div class="field"><dt><code>${esc(name)}</code><span class="type">${esc(label(p))}</span>${flag}</dt>` +
        `<dd>${inline(description)}${mode === 'request' ? notes(p) : ''}${child ? fields(child, mode, depth + 1) : ''}</dd></div>`
      );
    });
    return rows.length ? `<dl class="fields">${rows.join('')}</dl>` : '';
  };

  const variantLabel = (v: Schema): string => {
    for (const [name, p] of Object.entries((v.properties ?? {}) as Record<string, Schema>)) {
      if ('const' in p) return `When <code>${esc(name)}</code> is <code>${esc(JSON.stringify(p.const))}</code>`;
    }
    return esc(v.title ?? 'Or');
  };

  // ---- operations ----

  const tags = (doc.tags ?? []).map((t) => ({ ...t, operations: [] as { method: string; path: string; op: OpenAPIV3.OperationObject }[] }));
  for (const [path, item] of Object.entries(doc.paths ?? {})) {
    for (const method of METHODS) {
      const op = item?.[method];
      if (!op) continue;
      const tag = tags.find((t) => t.name === op.tags?.[0]);
      if (!tag) throw new Error(`${method} ${path}: no documented tag`);
      tag.operations.push({ method, path, op });
    }
  }

  const authLabel = (op: OpenAPIV3.OperationObject) => {
    const names = (op.security ?? []).flatMap((r) => Object.keys(r));
    if (!names.length) return 'No authentication';
    if (names.includes('license')) return names.includes('apiKey') ? 'Session token, API key or license key' : 'License key';
    return names.includes('apiKey') ? 'Session token or API key' : 'Session token';
  };

  const operation = ({ method, path, op }: (typeof tags)[number]['operations'][number]) => {
    const params = (op.parameters ?? []) as OpenAPIV3.ParameterObject[];
    const body = (op.requestBody as OpenAPIV3.RequestBodyObject | undefined)?.content['application/json'];
    const examples = Object.values((body?.examples ?? {}) as Record<string, { summary?: string; value: unknown }>);
    const responses = Object.entries(op.responses) as [string, OpenAPIV3.ResponseObject][];
    const success = responses.find(([status, r]) => status.startsWith('2') && r.content?.['application/json']);
    const out: string[] = [];

    out.push(`<section class="op" id="${esc(op.operationId!)}">`);
    out.push(`<h3>${esc(op.summary ?? '')}</h3>`);
    out.push(
      `<p class="endpoint"><span class="method ${method}">${method.toUpperCase()}</span><code>${esc(path)}</code>` +
        `<span class="auth">${authLabel(op)}</span></p>`,
    );
    out.push(block(op.description));

    if (params.length) {
      const rows = params.map((p) => {
        const schema = (p.schema ?? {}) as Schema;
        return (
          `<div class="field"><dt><code>${esc(p.name)}</code><span class="type">${esc(label(schema))}, ${p.in}</span>` +
          `${p.required && p.in !== 'path' ? '<span class="flag">required</span>' : ''}</dt>` +
          `<dd>${inline(p.description)}${notes(schema)}</dd></div>`
        );
      });
      out.push(`<h4>Parameters</h4><dl class="fields">${rows.join('')}</dl>`);
    }
    if (body?.schema) out.push(`<h4>Body</h4>${fields(body.schema as Schema, 'request')}`);
    for (const [i, ex] of examples.entries()) {
      const caption = examples.length > 1 ? ex.summary ?? `Example ${i + 1}` : 'Example';
      out.push(`<h4>${esc(caption)}</h4><pre><code>${esc(JSON.stringify(ex.value, null, 2))}</code></pre>`);
    }

    out.push('<h4>Responses</h4><div class="responses">');
    for (const [status, r] of responses) {
      const cls = status === 'default' ? 'sd' : `s${status[0]}`;
      const name = status === 'default' ? 'other' : status;
      out.push(`<div class="resp"><span class="status ${cls}">${name}</span><span>${inline(r.description)}</span></div>`);
    }
    out.push('</div>');
    if (success) {
      const listed = fields(success[1].content!['application/json']!.schema as Schema, 'response');
      if (listed) out.push(`<details class="more"><summary>Response fields</summary>${listed}</details>`);
    }

    out.push(tryIt(method, path, op, params, examples[0]?.value));
    out.push('</section>');
    return out.join('\n');
  };

  const tryIt = (method: string, path: string, op: OpenAPIV3.OperationObject, params: OpenAPIV3.ParameterObject[], example: unknown) => {
    const auth = (op.security ?? []).length ? 'yes' : 'no';
    const inputs = params.map((p) => {
      const schema = (p.schema ?? {}) as Schema;
      const placeholder = p.in === 'path' ? PATH_EXAMPLES[p.name] ?? '' : 'default' in schema ? String(schema.default) : '';
      return (
        `<label>${esc(p.name)}<input name="${esc(p.name)}" data-in="${p.in}" placeholder="${esc(placeholder)}"` +
        `${p.in === 'path' ? ' required' : ''} autocomplete="off" spellcheck="false"></label>`
      );
    });
    const hasBody = Boolean(op.requestBody);
    const json = example === undefined ? '{}' : JSON.stringify(example, null, 2);
    const rows = Math.min(Math.max(json.split('\n').length, 3), 16);
    return (
      `<details class="try"><summary>Try it</summary>` +
      `<form data-method="${method.toUpperCase()}" data-path="${esc(path)}" data-auth="${auth}">` +
      inputs.join('') +
      (hasBody ? `<label>Body<textarea name="body" rows="${rows}" spellcheck="false">${esc(json)}</textarea></label>` : '') +
      `<button type="submit">Send</button>` +
      `<div class="result" hidden><p class="line"></p><pre><code></code></pre></div>` +
      `</form></details>`
    );
  };

  // ---- the page ----

  const overview = block(doc.info.description);
  const sections = tags
    .filter((t) => t.operations.length)
    .map(
      (t) =>
        `<section class="tag" id="tag-${slug(t.name)}"><h2>${esc(t.name)}</h2>${t.description ? `<p class="lead">${inline(t.description)}</p>` : ''}\n` +
        t.operations.map(operation).join('\n') +
        `</section>`,
    );

  const nav = [
    `<li><a href="#top">Overview</a></li>`,
    ...headings.map((h) => `<li class="sub"><a href="#${h.id}">${esc(h.text)}</a></li>`),
    ...tags
      .filter((t) => t.operations.length)
      .flatMap((t) => [
        `<li class="group">${esc(t.name)}</li>`,
        ...t.operations.map(({ op }) => `<li><a href="#${esc(op.operationId!)}">${esc(op.summary ?? '')}</a></li>`),
      ]),
  ];

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(doc.info.title)}</title>
<link rel="icon" href="${esc(FAVICON)}">
<link rel="stylesheet" href="${esc(assets.css)}">
<script src="${esc(assets.js)}" defer></script>
</head>
<body>
<div class="layout">
<nav class="side">
<a class="brand" href="#top">${esc(doc.info.title)}</a>
<label class="token">Token<input id="token" type="password" placeholder="Paste a token" autocomplete="off" spellcheck="false"></label>
<p class="hint">Used by Try it. Signing up or logging in fills it in.</p>
<ul>${nav.join('')}</ul>
<p class="spec">OpenAPI <a href="/docs/json">JSON</a> · <a href="/docs/yaml">YAML</a></p>
</nav>
<main>
<h1 id="top">${esc(doc.info.title)}</h1>
<section class="overview">${overview}</section>
${sections.join('\n')}
</main>
</div>
</body>
</html>
`;
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function plural(label: string): string {
  return ['object', 'string', 'integer', 'number', 'boolean', 'timestamp'].includes(label) ? `${label}s` : label;
}
