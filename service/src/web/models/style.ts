// The models page's own styles (page.ts). It also loads the website's
// stylesheet, and uses its colours, sections and buttons.

export const MODELS_CSS = `
.models-hero { padding: 72px 0 40px; }
.models-hero h1 { margin: 0 0 18px; }
.models-hero .lede { max-width: 40rem; margin-bottom: 0; }
.models-now { padding: 24px 0 96px; }

/* The network's totals. */
.net-totals { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; margin: 0 0 20px; }
.net-totals > div { padding: 22px 24px; background: var(--surface); border: 1px solid var(--edge); border-radius: 18px; box-shadow: var(--shadow-sm); }
.net-totals dt { color: var(--faint); font-size: 12.5px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; }
.net-totals dd { margin: 6px 0 0; color: var(--muted); font-size: 14px; }
.net-totals strong { color: var(--text); font-size: 34px; font-weight: 720; letter-spacing: -0.025em; line-height: 1.1; font-variant-numeric: tabular-nums; }
.net-totals .sub { margin-top: 4px; color: var(--faint); font-size: 13.5px; }

/* One row per model. Model ids are what servers publish: long ones wrap. */
.table-wrap { overflow-x: auto; background: var(--surface); border: 1px solid var(--edge); border-radius: 18px; box-shadow: var(--shadow-sm); }
.models-table { width: 100%; border-collapse: collapse; font-size: 15px; }
.models-table th, .models-table td { padding: 16px 24px; color: var(--muted); text-align: left; vertical-align: top; border-top: 1px solid var(--line); }
.models-table thead th { padding-block: 12px; color: var(--faint); font-size: 12.5px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; border-top: 0; }
.models-table .col-num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.models-table .servers, .models-table td strong { color: var(--text); font-weight: 650; }
.model-id { display: block; color: var(--text); font-family: var(--mono); font-size: 14.5px; font-weight: 600; overflow-wrap: anywhere; }
.model-meta { display: block; margin-top: 3px; color: var(--faint); font-size: 13px; font-weight: 400; }
/* The server count under the model's name, in place of its column on phones. */
.model-servers { display: none; margin-top: 6px; color: var(--text); font-size: 13.5px; font-weight: 650; }
.models-table .sub { display: block; margin-top: 3px; color: var(--faint); font-size: 13px; white-space: normal; }
.none { color: var(--faint); font-weight: 400; }
.as-of { margin: 18px 0 0; color: var(--faint); font-size: 14px; }

/* No models yet, or no figures. */
.notice { padding: 44px 28px; text-align: center; background: var(--surface); border: 1px dashed var(--edge); border-radius: 18px; }
.notice h3 { margin: 0 0 6px; }
.notice p { margin: 0; color: var(--muted); }

.models-end { text-align: center; }
.models-end .lede { margin: 0 auto 28px; }
.models-end .cta { justify-content: center; }

@media (max-width: 960px) {
  .models-now { padding-bottom: 72px; }
}
@media (max-width: 720px) {
  .net-totals { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .net-totals > div { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; padding: 16px 20px; }
  .net-totals dt { flex: 1 0 100%; }
  .net-totals dd { margin: 0; }
  .net-totals strong { font-size: 28px; }
}
@media (max-width: 560px) {
  .models-hero { padding: 48px 0 28px; }
  .models-table th, .models-table td { padding: 14px 14px; }
  .models-table th:first-child, .models-table td:first-child { padding-left: 18px; }
  .models-table th:last-child, .models-table td:last-child { padding-right: 18px; }
  .models-table th:nth-child(2), .models-table td:nth-child(2) { display: none; }
  .model-servers { display: block; }
}
`;
