// The stylesheet of the account pages (pages.ts): one narrow, centred column.

import { THEME_CSS } from '../shared.js';

export const ACCOUNT_CSS = `${THEME_CSS}
:root { --edge: #dcdcd8; --field: #ffffff; --bar: #3a63c8; }
@media (prefers-color-scheme: dark) {
  /* Bars are a step deeper than the accent in dark mode, which is too light for a filled mark. */
  :root { --edge: #36383d; --field: #1c1d20; --bar: #638ae8; }
}
[hidden] { display: none !important; }

main { max-width: 24rem; margin: 0 auto; padding: 14vh 1.5rem 4rem; }
.top { display: flex; align-items: baseline; justify-content: space-between; margin: 0 0 2.25rem; }
.brand { margin: 0; font-size: 14px; font-weight: 600; }
h1 { margin: 0 0 0.35rem; font-size: 1.55rem; font-weight: 600; line-height: 1.3; letter-spacing: -0.015em; }
h1:focus { outline: none; }
.lead { margin: 0 0 2rem; color: var(--muted); }
.lead strong { color: var(--text); font-weight: 500; overflow-wrap: anywhere; }
/* An email address moves to its own line whole, and only one wider than the line breaks, anywhere: never at a hyphen, where it would read as two words. */
.address { display: inline-block; max-width: 100%; word-break: break-all; }

form { display: grid; gap: 1.1rem; }
.field { display: grid; gap: 0.4rem; }
.label-row { display: flex; align-items: baseline; justify-content: space-between; }
label { font-size: 13.5px; font-weight: 500; }
.aside { font-size: 13px; }
input {
  width: 100%;
  padding: 0.6rem 0.75rem;
  color: var(--text);
  background: var(--field);
  border: 1px solid var(--edge);
  border-radius: 8px;
  font: 15px/1.4 var(--sans);
  transition: border-color 0.15s, box-shadow 0.15s;
}
input:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 20%, transparent); }
input[aria-invalid="true"] { border-color: var(--red); }
input[aria-invalid="true"]:focus { box-shadow: 0 0 0 3px color-mix(in srgb, var(--red) 20%, transparent); }
.secret { position: relative; }
.secret input { padding-right: 4.25rem; }
.show {
  position: absolute;
  top: 50%;
  right: 0.35rem;
  transform: translateY(-50%);
  padding: 0.3rem 0.55rem;
  color: var(--muted);
  background: none;
  border: 0;
  border-radius: 6px;
  font-size: 13px;
  font-weight: 500;
}
.show:hover { color: var(--text); background: var(--code); }
.hint, .error, .status { margin: 0; font-size: 13px; line-height: 1.5; }
.hint, .status { color: var(--faint); }
.hint.met { color: var(--green); }
.hint.met::before { content: "✓ "; }
.error { color: var(--red); }
.error:empty, .alert:empty, .status:empty { display: none; }
.alert {
  margin: 0;
  padding: 0.65rem 0.85rem;
  color: var(--red);
  background: color-mix(in srgb, var(--red) 9%, transparent);
  border-radius: 8px;
  font-size: 13.5px;
}
.notice {
  margin: 0 0 2rem;
  padding: 0.85rem 1rem;
  background: color-mix(in srgb, var(--amber) 8%, transparent);
  border: 1px solid color-mix(in srgb, var(--amber) 30%, transparent);
  border-radius: 10px;
  font-size: 14.5px;
}
.notice p { margin: 0 0 0.6rem; }
.notice p:last-child { margin: 0; }

button { font-family: var(--sans); cursor: pointer; }
button:disabled { cursor: default; opacity: 0.55; }
.primary, .secondary { display: inline-block; border-radius: 8px; font-weight: 500; text-align: center; text-decoration: none; }
.primary:hover, .secondary:hover { text-decoration: none; }
.primary { padding: 0.68rem 1rem; color: var(--bg); background: var(--text); border: 0; font-size: 15px; }
form .primary { margin-top: 0.4rem; }
.primary:hover:not(:disabled) { opacity: 0.88; }
.secondary { padding: 0.45rem 0.9rem; color: var(--text); background: var(--field); border: 1px solid var(--edge); font-size: 13.5px; }
.secondary:hover:not(:disabled) { border-color: var(--faint); }
.link { padding: 0; color: var(--muted); background: none; border: 0; font-size: 13.5px; }
.link:hover { color: var(--text); }
.actions { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; align-items: center; }
.foot { margin: 2rem 0 0; color: var(--faint); font-size: 13.5px; }
/* Sign-up: the line accepting the terms, above the button. */
.agree { margin: 0; color: var(--muted); font-size: 13.5px; }
.agree a { text-decoration: underline; text-underline-offset: 2px; white-space: nowrap; }

.steps { display: grid; gap: 1.75rem; margin: 2.25rem 0 0; padding: 0; list-style: none; counter-reset: step; }
.steps > li { position: relative; padding-left: 2.6rem; counter-increment: step; }
.steps > li::before {
  content: counter(step);
  position: absolute;
  top: 0;
  left: 0;
  display: grid;
  place-items: center;
  width: 1.65rem;
  height: 1.65rem;
  color: var(--muted);
  border: 1px solid var(--edge);
  border-radius: 50%;
  font-size: 12.5px;
  font-weight: 600;
}
.steps > li.done::before { content: "✓"; color: var(--green); border-color: var(--green); }
.steps h2 { margin: 0 0 0.15rem; font-size: 15px; font-weight: 600; line-height: 1.65rem; }
.steps p { margin: 0 0 0.75rem; color: var(--muted); font-size: 14.5px; }
.steps p:last-child { margin-bottom: 0; }
.steps strong { color: var(--text); font-weight: 500; overflow-wrap: anywhere; }
.key { display: grid; gap: 0.5rem; }
.copy {
  display: flex;
  gap: 0.5rem;
  align-items: center;
  padding: 0.45rem 0.45rem 0.45rem 0.8rem;
  background: var(--field);
  border: 1px solid var(--edge);
  border-radius: 8px;
}
/* The key breaks anywhere, so a line never ends at one of its hyphens, which would look like added punctuation. */
.copy code { flex: 1; min-width: 0; padding: 0; background: none; font-size: 12.5px; line-height: 1.5; word-break: break-all; }
.copy .secondary { padding: 0.3rem 0.7rem; font-size: 12.5px; }
/* The download: a platform, and the button. */
.download { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.4rem; margin: 0 0 0.75rem; }
.download label { color: var(--muted); font-size: 13px; }
.pick { display: flex; gap: 0.5rem; }
select {
  flex: 1;
  min-width: 0;
  padding: 0.55rem 2rem 0.55rem 0.7rem;
  color: var(--text);
  background:
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'%3E%3Cpath d='M1 1.5l5 5 5-5' fill='none' stroke='%238e9198' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") no-repeat right 0.7rem center / 11px 7px,
    var(--field);
  border: 1px solid var(--edge);
  border-radius: 8px;
  font: 14.5px/1.4 var(--sans);
  -webkit-appearance: none;
  appearance: none;
  cursor: pointer;
}
select:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 20%, transparent); }
.pick .primary { flex: none; padding: 0.55rem 1rem; font-size: 14.5px; }
.steps .download + .error { margin: -0.25rem 0 0.75rem; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

/* Signed in: links between the account's pages. */
.nav { display: flex; flex-wrap: wrap; gap: 0.35rem 1.1rem; align-items: baseline; justify-content: flex-end; }
.nav a { color: var(--muted); font-size: 13.5px; }
.nav a:hover { color: var(--text); text-decoration: none; }
.nav a[aria-current="page"] { color: var(--text); font-weight: 500; }

/* The earnings page: wider, for its chart and table. */
main.wide { max-width: 54rem; padding-top: 8vh; }
.tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.75rem; margin: 0 0 1rem; }
.tile, .card { background: var(--field); border: 1px solid var(--line); border-radius: 12px; }
.tile { padding: 0.95rem 1.1rem 1rem; }
.tile p { margin: 0; }
.tile-label { color: var(--muted); font-size: 13px; }
.tile .tile-value { margin: 0.2rem 0 0.1rem; font-size: 1.65rem; font-weight: 600; line-height: 1.25; letter-spacing: -0.015em; overflow-wrap: anywhere; }
.tile-sub { color: var(--faint); font-size: 13px; font-variant-numeric: tabular-nums; }
.card { margin: 0 0 1rem; padding: 1.15rem 1.25rem 1.25rem; }
.card-head { display: flex; flex-wrap: wrap; gap: 0.2rem 1rem; align-items: baseline; justify-content: space-between; margin: 0 0 1.1rem; }
.card h2 { margin: 0; font-size: 15px; font-weight: 600; }

/* Columns grow from the baseline, one per month; gridlines and their amounts sit behind them. */
.chart { position: relative; height: 13rem; margin: 1.6rem 0 2rem 3.4rem; }
.tick { position: absolute; left: 0; right: 0; border-top: 1px solid var(--line); }
.tick span {
  position: absolute;
  right: calc(100% + 0.6rem);
  top: -0.62em;
  color: var(--faint);
  font-size: 11.5px;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.cols { position: absolute; inset: 0; display: flex; }
.col {
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  min-width: 0;
  height: 100%;
  padding: 0;
  color: var(--faint);
  background: none;
  border: 0;
  border-radius: 6px 6px 0 0;
}
.col[aria-pressed="true"] { background: color-mix(in srgb, var(--accent) 7%, transparent); }
.bar { flex: none; display: block; width: min(24px, 56%); background: var(--bar); border-radius: 4px 4px 0 0; transition: opacity 0.12s; }
.col:hover .bar, .col:focus-visible .bar { opacity: 0.72; }
.cap { display: none; flex: none; margin: 0 0 0.3rem; color: var(--text); font-size: 11.5px; font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; }
.col[aria-pressed="true"] .cap { display: block; }
.col-label { position: absolute; top: calc(100% + 0.45rem); font-size: 11.5px; line-height: 1.2; white-space: nowrap; }
.col[aria-pressed="true"] .col-label { color: var(--text); font-weight: 600; }
.m1 { display: none; }
.tip {
  position: absolute;
  z-index: 2;
  display: grid;
  gap: 0.05rem;
  padding: 0.45rem 0.65rem;
  color: var(--bg);
  background: var(--text);
  border-radius: 8px;
  font-size: 12px;
  line-height: 1.4;
  white-space: nowrap;
  transform: translateX(-50%);
  pointer-events: none;
}
.tip strong { font-size: 13.5px; font-weight: 600; }
.tip span { opacity: 0.75; }

/* Each machine's share of the month. */
.table-wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 14px; }
th, td { padding: 0.55rem 0.6rem; text-align: left; border-bottom: 1px solid var(--line); }
th:first-child, td:first-child { padding-left: 0; }
th:last-child, td:last-child { padding-right: 0; }
thead th { padding-top: 0; color: var(--faint); font-size: 12.5px; font-weight: 500; }
tbody th { font-weight: 500; overflow-wrap: anywhere; }
.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
tfoot th, tfoot td { padding-bottom: 0; font-weight: 600; border-bottom: 0; }
.tag { padding: 0.05rem 0.45rem; color: var(--faint); border: 1px solid var(--line); border-radius: 999px; font-size: 11.5px; font-weight: 400; }
.empty { margin: 0; color: var(--muted); font-size: 14.5px; }

@media (max-width: 640px) {
  .tiles { grid-template-columns: minmax(0, 1fr); gap: 0.5rem; }
  .tile { display: flex; flex-wrap: wrap; gap: 0 0.75rem; align-items: baseline; padding: 0.75rem 1rem; }
  .tile-label { flex: 1 0 100%; }
  .tile .tile-value { font-size: 1.35rem; }
  .col[aria-pressed="true"] .cap { display: none; }
}
@media (max-width: 480px) {
  main { padding-top: 3rem; }
  .card { padding: 1rem; }
  .chart { margin-left: 2.9rem; }
  .m3 { display: none; }
  .m1 { display: inline; }
  .opt { display: none; }
}
`;
