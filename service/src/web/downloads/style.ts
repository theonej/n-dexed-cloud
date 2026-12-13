// The download page's own styles (page.ts). It also loads the website's
// stylesheet, and uses its colours, buttons, sections and code blocks.

export const DOWNLOADS_CSS = `
[hidden] { display: none !important; }
.dl-hero { padding: 72px 0 88px; }
.dl-hero h1 { margin: 0 0 18px; }
.dl-hero .lede { max-width: 38rem; }

.dl-card {
  padding: 28px;
  background: color-mix(in srgb, var(--surface) 88%, transparent);
  border: 1px solid var(--edge);
  border-radius: 20px;
  box-shadow: var(--shadow);
  -webkit-backdrop-filter: blur(14px);
  backdrop-filter: blur(14px);
}
.dl-card h2 { margin: 0 0 8px; font-size: 1.45rem; }
.dl-card p { margin: 0 0 20px; color: var(--muted); }
.dl-loading { margin: 0; color: var(--faint); }

.dl-latest { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.dl-card .dl-latest { margin-bottom: 22px; color: var(--muted); }
.dl-latest strong { color: var(--text); font-size: 1.35rem; font-weight: 700; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
.dl-tag { padding: 2px 9px; color: var(--green); background: color-mix(in srgb, var(--green) 13%, transparent); border-radius: 999px; font-size: 12px; font-weight: 650; }
.dl-date { color: var(--faint); font-size: 14px; }

.dl-label { display: block; margin: 0 0 8px; color: var(--muted); font-size: 13.5px; font-weight: 600; }
.dl-pick { display: flex; flex-wrap: wrap; gap: 12px; }
.dl-pick select {
  flex: 1 1 260px;
  min-width: 0;
  height: 46px;
  padding: 0 40px 0 14px;
  color: var(--text);
  background:
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'%3E%3Cpath d='M1 1.5l5 5 5-5' fill='none' stroke='%238e9198' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") no-repeat right 15px center / 12px 8px,
    var(--surface);
  border: 1px solid var(--edge);
  border-radius: 11px;
  font: 500 15px/1 var(--sans);
  -webkit-appearance: none;
  appearance: none;
  cursor: pointer;
}
.dl-pick select:focus-visible { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 22%, transparent); }
.dl-pick .btn { flex: 0 0 auto; min-width: 150px; border: 0; font-family: var(--sans); cursor: pointer; }
.btn:disabled { cursor: default; opacity: 0.6; transform: none; }
.dl-card .dl-meta { margin: 14px 0 0; color: var(--faint); font-size: 14px; }
.dl-card .dl-meta:empty { display: none; }
.dl-card .dl-sha { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; margin: 6px 0 0; font-size: 13px; }
.dl-sha span { color: var(--faint); }
.dl-sha code { padding: 0; background: none; color: var(--muted); font-size: 12px; word-break: break-all; }
/* The terminal command: the link in it is long, so it shows shortened but copies whole. */
.dl-terminal { margin-top: 24px; padding-top: 22px; border-top: 1px solid var(--edge); }
.dl-command { display: flex; gap: 10px; align-items: stretch; }
.dl-command pre { flex: 1 1 auto; min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.dl-command .btn { flex: 0 0 auto; min-width: 84px; font-family: var(--sans); cursor: pointer; }
.dl-url {
  display: inline-block;
  max-width: 14em;
  overflow: hidden;
  color: var(--accent);
  text-overflow: ellipsis;
  white-space: nowrap;
  vertical-align: bottom;
}
.dl-card .dl-hint { margin: 10px 0 0; color: var(--faint); font-size: 13.5px; }
.dl-card .dl-hint:empty { display: none; }
.dl-error { margin: 16px 0 0; padding: 10px 14px; color: var(--red); background: color-mix(in srgb, var(--red) 9%, transparent); border-radius: 10px; font-size: 14.5px; }
.dl-card .dl-error { margin: 16px 0 0; color: var(--red); }
.dl-error:empty { display: none; }

/* Install steps: one row per operating system, the commands beside what they do. */
.installs { display: grid; gap: 16px; }
.install {
  display: grid;
  grid-template-columns: minmax(0, 0.8fr) minmax(0, 1.2fr);
  gap: 14px 40px;
  align-items: center;
  padding: 26px 28px;
  background: var(--surface);
  border: 1px solid var(--edge);
  border-radius: 18px;
  box-shadow: var(--shadow-sm);
}
.install p { margin: 0; color: var(--muted); font-size: 15px; }
.file-name, .folder-name { color: var(--accent); }

/* Every version */
.versions { display: grid; gap: 12px; }
.version { background: var(--surface); border: 1px solid var(--edge); border-radius: 16px; box-shadow: var(--shadow-sm); }
.version summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  padding: 18px 22px;
  border-radius: 16px;
  cursor: pointer;
  list-style: none;
}
.version summary::-webkit-details-marker { display: none; }
.version summary::after { content: "+"; margin-left: auto; color: var(--faint); font-size: 20px; line-height: 1; }
.version[open] summary::after { content: "−"; }
.version summary strong { font-size: 17px; font-weight: 700; letter-spacing: -0.01em; font-variant-numeric: tabular-nums; }
.version time { color: var(--faint); font-size: 14px; }
.files { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 10px; margin: 0; padding: 0 22px 22px; list-style: none; }
.file {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  padding: 12px 14px;
  color: var(--text);
  background: var(--bg);
  border: 1px solid var(--edge);
  border-radius: 11px;
  font: 500 14.5px/1.3 var(--sans);
  text-align: left;
  cursor: pointer;
  transition: border-color 0.15s ease, transform 0.15s ease;
}
.file:hover:not(:disabled) { border-color: color-mix(in srgb, var(--accent) 45%, var(--edge)); transform: translateY(-1px); }
.file:disabled { cursor: default; opacity: 0.6; }
.file small { flex: none; color: var(--faint); font-size: 13px; font-variant-numeric: tabular-nums; }
.file.sums { color: var(--muted); }

@media (max-width: 960px) {
  .install { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 560px) {
  .dl-hero { padding: 48px 0 64px; }
  .dl-card { padding: 22px 18px; }
  .dl-pick .btn { flex: 1 1 100%; }
  .dl-command { flex-direction: column; }
  .version summary { padding: 16px 18px; }
  .files { padding: 0 18px 18px; grid-template-columns: minmax(0, 1fr); }
  .install { padding: 22px 18px; }
  .install pre { font-size: 12.5px; }
}
`;
