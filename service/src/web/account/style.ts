// The stylesheet of the account pages (pages.ts): one narrow, centred column.

import { THEME_CSS } from '../shared.js';

export const ACCOUNT_CSS = `${THEME_CSS}
:root { --edge: #dcdcd8; --field: #ffffff; --bar: #3a63c8; }
/* Room above anything scrolled to, for the signed-in bar that stays at the top. */
html { scroll-padding-top: 5rem; }
@media (prefers-color-scheme: dark) {
  /* Bars are a step deeper than the accent in dark mode, which is too light for a filled mark. */
  :root { --edge: #36383d; --field: #1c1d20; --bar: #638ae8; }
}
[hidden] { display: none !important; }

main { max-width: 24rem; margin: 0 auto; padding: 14vh 1.5rem 4rem; }
.top { display: flex; align-items: baseline; justify-content: space-between; margin: 0 0 2.25rem; }
.brand { display: inline-flex; gap: 0.55rem; align-items: center; color: var(--text); font-size: 14px; font-weight: 600; white-space: nowrap; border-radius: 8px; }
.brand:hover { text-decoration: none; }
.mark { flex: none; width: 24px; height: 24px; }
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
/* On macOS and Linux, the command that installs n-dexed, in place of the button. */
.command { display: grid; gap: 0.4rem; margin-top: 0.35rem; }
.steps .command p { margin: 0; }
/* It has the column's width, with Copy under it, and breaks between its words, which stay whole on a line unless one is longer than the line. */
.command .copy { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.35rem; padding: 0.55rem 0.45rem 0.45rem 0.8rem; }
.command .copy code { word-break: normal; }
.command .copy .secondary { justify-self: end; }
.command .word { display: inline-block; max-width: 100%; overflow-wrap: anywhere; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

/*
 * Signed in: a bar across the top that stays in view, the same on each page,
 * its contents as wide as the widest page: the mark, tabs for the account's
 * pages, and Log out at the end.
 */
.top.signed {
  position: sticky;
  top: 0;
  z-index: 10;
  display: block;
  margin: 0;
  background: color-mix(in srgb, var(--bg) 88%, transparent);
  border-bottom: 1px solid var(--line);
  -webkit-backdrop-filter: saturate(1.4) blur(10px);
  backdrop-filter: saturate(1.4) blur(10px);
}
.masthead {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  grid-template-areas: "brand nav out";
  gap: 0.5rem 1.25rem;
  align-items: center;
  max-width: 62rem;
  min-height: 3.9rem;
  margin: 0 auto;
  padding: 0.65rem 1.5rem;
}
.masthead .brand { grid-area: brand; font-size: 15px; }
.nav { grid-area: nav; display: flex; gap: 0.1rem; align-items: center; min-width: 0; }
.nav a {
  padding: 0.5rem 0.6rem;
  color: var(--muted);
  border-radius: 8px;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.4;
  white-space: nowrap;
  transition: background-color 0.12s, color 0.12s;
}
.nav a:hover { color: var(--text); background: var(--code); text-decoration: none; }
.nav a[aria-current="page"] { color: var(--accent); background: color-mix(in srgb, var(--accent) 11%, transparent); }
.logout {
  grid-area: out;
  padding: 0.45rem 0.9rem;
  color: var(--muted);
  background: none;
  border: 1px solid var(--edge);
  border-radius: 8px;
  font-size: 13.5px;
  font-weight: 500;
  white-space: nowrap;
}
.logout:hover { color: var(--text); border-color: var(--faint); }
/*
 * The Admin tab: a button like the tabs, opening a menu of the administrators'
 * pages. The menu hangs from the bar (the script places it below the button),
 * so tabs that scroll sideways on narrow screens never cut it off.
 */
.drop { display: flex; }
.drop-button {
  display: inline-flex;
  gap: 0.15rem;
  align-items: center;
  justify-content: center;
  padding: 0.5rem 0.4rem 0.5rem 0.6rem;
  color: var(--muted);
  background: none;
  border: 0;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.4;
  white-space: nowrap;
  transition: background-color 0.12s, color 0.12s;
}
.drop-button .icon { width: 14px; height: 14px; transition: transform 0.12s; }
.drop-button[aria-expanded="true"] .icon { transform: rotate(180deg); }
.drop-button:hover, .drop-button[aria-expanded="true"] { color: var(--text); background: var(--code); }
.drop-button.current { color: var(--accent); background: color-mix(in srgb, var(--accent) 11%, transparent); }
.drop-button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.drop-menu {
  position: absolute;
  z-index: 11;
  display: grid;
  gap: 0.1rem;
  min-width: 11rem;
  padding: 0.35rem;
  background: var(--field);
  border: 1px solid var(--edge);
  border-radius: 10px;
  box-shadow: 0 12px 32px rgb(0 0 0 / 0.12);
}
.nav .drop-menu a { display: block; flex: none; padding: 0.5rem 0.75rem; font-size: 14px; text-align: left; }
@media (prefers-color-scheme: dark) {
  .drop-menu { box-shadow: 0 12px 32px rgb(0 0 0 / 0.45); }
}
.signed + main { padding-top: 3.5rem; }
.signed + main.wide { padding-top: 2.75rem; }

/* The machines, playground, API keys, earnings, billing and admin pages: wider, for their lists, tables, chart and conversation. */
main.wide { max-width: 62rem; padding-top: 8vh; }
[tabindex="-1"]:focus { outline: none; }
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

/* A button for something that can't be undone; a quieter one where several sit together. */
.danger { padding: 0.45rem 0.9rem; color: var(--bg); background: var(--red); border: 0; border-radius: 8px; font-size: 13.5px; font-weight: 500; }
.danger:hover:not(:disabled) { opacity: 0.88; }
.secondary.danger-text { color: var(--red); }
dialog {
  width: min(27rem, calc(100% - 2rem));
  padding: 1.3rem 1.4rem 1.2rem;
  color: var(--text);
  background: var(--bg);
  border: 1px solid var(--line);
  border-radius: 12px;
  box-shadow: 0 18px 50px rgb(0 0 0 / 0.22);
}
dialog::backdrop { background: rgb(0 0 0 / 0.38); }
dialog h2 { margin: 0 0 0.5rem; font-size: 16px; font-weight: 600; }
dialog p { margin: 0 0 1rem; color: var(--muted); font-size: 14.5px; overflow-wrap: anywhere; }
dialog .alert { margin: 0 0 1rem; color: var(--red); }
.actions.end { justify-content: flex-end; }

/* The machines page: a card for each machine. */
.page-head { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; justify-content: space-between; margin: 0 0 0.35rem; }
.page-head h1 { margin: 0; }
.machines { display: grid; gap: 0.75rem; margin: 0 0 1rem; }
.machine { padding: 1.05rem 1.25rem 1.15rem; background: var(--field); border: 1px solid var(--line); border-radius: 12px; }
.machine-head { display: flex; flex-wrap: wrap; gap: 0.6rem 1rem; align-items: center; justify-content: space-between; }
.machine-title { display: flex; flex-wrap: wrap; gap: 0.35rem 0.6rem; align-items: center; min-width: 0; }
.machine h2 { margin: 0; font-size: 16px; font-weight: 600; overflow-wrap: anywhere; }
.states { display: inline-flex; flex-wrap: wrap; gap: 0.35rem; }
/* A state is always a word; its dot only repeats it. */
.state {
  display: inline-flex;
  gap: 0.35rem;
  align-items: center;
  padding: 0.08rem 0.55rem;
  color: var(--muted);
  border: 1px solid var(--line);
  border-radius: 999px;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}
.state::before { content: ""; width: 0.45rem; height: 0.45rem; background: var(--faint); border-radius: 50%; }
.state.ok { color: var(--green); }
.state.ok::before { background: var(--green); }
.state.bad { color: var(--red); }
.state.bad::before { background: var(--red); }
.state.wait { color: var(--amber); }
.state.wait::before { background: var(--amber); }
.state.busy { color: var(--accent); }
.state.busy::before { background: var(--accent); }
.machine-actions { display: flex; flex-wrap: wrap; gap: 0.4rem; }
.machine-actions .secondary { padding: 0.3rem 0.7rem; font-size: 13px; }
.rename { flex: 1 1 22rem; display: grid; gap: 0.35rem; }
.rename input { padding: 0.4rem 0.65rem; font-size: 14.5px; }
.rename .primary, .rename .secondary { flex: none; margin: 0; padding: 0.4rem 0.85rem; font-size: 13.5px; }
.endpoint { margin: 0.3rem 0 0.95rem; }
.endpoint code { padding: 0; background: none; color: var(--muted); font-size: 13px; overflow-wrap: anywhere; }
.facts { display: grid; grid-template-columns: repeat(auto-fill, minmax(9.5rem, 1fr)); gap: 0.8rem 1.25rem; margin: 0; }
.facts div { min-width: 0; }
.facts dt { color: var(--faint); font-size: 12.5px; }
.facts dd { margin: 0; font-size: 14px; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.facts .fact-models { grid-column: 1 / -1; }
/* The payouts card on /earnings: where the setup stands, what is owed, and the payouts made. */
.payout-text { margin: 0 0 1rem; }
.payout-facts { margin: 0 0 1.1rem; }
.payout-facts dd { font-size: 15px; font-weight: 600; }
#payouts-on .actions + .hint, #payouts-on .alert + .actions { margin-top: 0.6rem; }
#payout-rules { margin: 0.9rem 0 0; }
#payouts-table { margin-top: 1.1rem; }
.machine-error { margin: 0.9rem 0 0; color: var(--red); font-size: 13.5px; overflow-wrap: anywhere; }
.machine-error:empty { display: none; }
.machine .status { margin: 0.7rem 0 0; color: var(--muted); }
/* How to make a machine the control plane cannot connect to reachable. */
.forwarding { margin: 0.9rem 0 0; padding: 0.9rem 1rem 0.2rem; border: 1px solid color-mix(in srgb, var(--amber) 30%, transparent); background: color-mix(in srgb, var(--amber) 6%, transparent); border-radius: 10px; }
.forwarding h3 { margin: 0 0 0.5rem; font-size: 14.5px; font-weight: 600; }
.forwarding h4 { margin: 0 0 0.4rem; font-size: 14px; font-weight: 600; overflow-wrap: anywhere; }
.forwarding p, .forwarding li { color: var(--muted); font-size: 13.5px; overflow-wrap: anywhere; }
.forwarding p { margin: 0 0 0.7rem; }
.forwarding .router { margin: 0 0 0.7rem; padding: 0.75rem 0.9rem 0.05rem; background: var(--field); border: 1px solid var(--line); border-radius: 8px; }
.forwarding-steps { margin: 0 0 0.7rem; padding-left: 1.3rem; }
.forwarding-steps li { margin: 0 0 0.3rem; }
.forwarding .forwarding-source { color: var(--faint); font-size: 12.5px; }

/* The API keys page: the form, the new key, and the list. */
.card form .pick input { flex: 1; min-width: 0; }
.card form .pick .primary { margin: 0; }
.new-key {
  margin: 1rem 0 0;
  padding: 0.9rem 1rem;
  background: color-mix(in srgb, var(--green) 7%, transparent);
  border: 1px solid color-mix(in srgb, var(--green) 30%, transparent);
  border-radius: 10px;
}
.new-key p { margin: 0; font-size: 14px; }
.new-key .secondary { padding: 0.3rem 0.75rem; font-size: 13px; }
.new-key strong { font-weight: 600; overflow-wrap: anywhere; }
th .prefix { display: block; width: fit-content; margin: 0.15rem 0 0; color: var(--muted); font-size: 12px; font-weight: 400; white-space: nowrap; }
thead th, td time, td.never { white-space: nowrap; }
td.never { color: var(--faint); }
td.act { text-align: right; }
td.act .secondary { padding: 0.25rem 0.65rem; font-size: 12.5px; }
/* The customers page: the headings of a customer's details. */
.card h3 { margin: 1.4rem 0 0.35rem; font-size: 14px; font-weight: 600; }

/* The playground: its settings beside the conversation, which reads like a chat. */
.playground { display: grid; grid-template-columns: minmax(0, 15rem) minmax(0, 1fr); gap: 1rem; align-items: start; }
.playground .card { margin: 0; }
.setup { display: grid; gap: 1.1rem; }
.setup select { width: 100%; }
textarea {
  display: block;
  width: 100%;
  padding: 0.6rem 0.75rem;
  color: var(--text);
  background: var(--field);
  border: 1px solid var(--edge);
  border-radius: 8px;
  font: 15px/1.5 var(--sans);
  resize: vertical;
  transition: border-color 0.15s, box-shadow 0.15s;
}
textarea:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 20%, transparent); }
textarea[aria-invalid="true"] { border-color: var(--red); }
.setup textarea { font-size: 14px; }
/* The settings past the machine fold away; on phones they start folded. */
.more summary { width: fit-content; color: var(--muted); font-size: 13.5px; font-weight: 500; cursor: pointer; }
.more summary:hover { color: var(--text); }
.more[open] summary { margin-bottom: 1.1rem; }
.more-fields { display: grid; gap: 1.1rem; }
.chat { display: grid; gap: 1.1rem; }
.chat .card-head { margin: 0; }
.transcript { display: grid; gap: 1.25rem; }
.transcript:empty { display: none; }
/* One column no wider than the conversation, so that a long file name is cut short rather than widening it. */
.turn { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.3rem; min-width: 0; }
.turn .who { margin: 0; color: var(--muted); font-size: 12.5px; font-weight: 600; overflow-wrap: anywhere; }
/* Answers are plain text: their line breaks and spaces kept, nothing in them read as markup. */
.turn .said { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 15px; line-height: 1.6; }
.turn.user .said { justify-self: start; max-width: 100%; padding: 0.55rem 0.85rem; background: var(--code); border-radius: 10px; }
.turn .said:empty { display: none; }
.turn .meta { margin: 0; color: var(--faint); font-size: 12.5px; font-variant-numeric: tabular-nums; }
.turn .meta:empty { display: none; }
.turn .meta.bad { color: var(--red); }
.chat form { grid-template-columns: minmax(0, 1fr); gap: 0.65rem; padding-top: 1.1rem; border-top: 1px solid var(--line); }
.chat form .primary { margin-top: 0; padding: 0.55rem 1.1rem; font-size: 14.5px; }
.chat .empty { color: var(--faint); }
/* Files: chips with a name and size, for the next message and in the messages they went with. */
.files { display: flex; flex-wrap: wrap; gap: 0.4rem; margin: 0; padding: 0; list-style: none; }
.file { display: inline-flex; gap: 0.55rem; align-items: baseline; max-width: 100%; padding: 0.3rem 0.65rem; background: var(--field); border: 1px solid var(--edge); border-radius: 8px; font-size: 13.5px; }
.file-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.file-size { flex: none; color: var(--faint); font-size: 12.5px; font-variant-numeric: tabular-nums; }
.file .link { flex: none; font-size: 12.5px; }
#files-error p { margin: 0; }
.turn .files { justify-self: start; max-width: 100%; }
.turn .sources { font-size: 13px; }
.turn .sources-head { margin: 0 0 0.15rem; color: var(--muted); font-size: 12.5px; font-weight: 600; }
.turn .sources ol { display: grid; gap: 0.15rem; margin: 0; padding-left: 1.4rem; }
.turn .sources a { overflow-wrap: anywhere; }
.turn .sources .host { margin-left: 0.4rem; color: var(--faint); font-size: 12px; }
.chat.dropping { border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 20%, transparent); }
/* The chat page: one column of reading; the model over the conversation, and a box to write in with its button beside it. */
main.medium { max-width: 44rem; padding-top: 8vh; }
.signed + main.medium { padding-top: 2.75rem; }
.credit { flex: none; padding: 0.3rem 0.75rem; color: var(--muted); border: 1px solid var(--line); border-radius: 999px; font-size: 13.5px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.credit:hover { color: var(--text); border-color: var(--faint); text-decoration: none; }
.credit.out { color: var(--red); border-color: color-mix(in srgb, var(--red) 35%, transparent); }
.chat-bar { display: flex; gap: 0.75rem; align-items: center; justify-content: space-between; min-width: 0; }
.chat-bar select { flex: 0 1 auto; min-width: 0; max-width: 100%; text-overflow: ellipsis; }
.chat-bar .link { display: inline-flex; flex: none; gap: 0.3rem; align-items: center; }
.chat-bar .icon { width: 15px; height: 15px; }
.model-hint { display: flex; gap: 0.45rem; align-items: flex-start; margin-top: -0.5rem; }
.model-hint .icon { flex: none; width: 15px; height: 15px; margin-top: 2px; color: var(--accent); }
.compose { display: flex; gap: 0.5rem; align-items: flex-end; }
.compose textarea { flex: 1; min-width: 0; resize: none; }
.chat form .send { display: inline-grid; flex: none; width: 2.75rem; height: 2.75rem; margin: 0; padding: 0; place-items: center; border-radius: 10px; }
.send .icon { width: 18px; height: 18px; }
.notice .primary { padding: 0.5rem 1rem; font-size: 14px; }
/* A machine's network switch: a track whose knob slides over when it is on, then what that means. */
.serve { display: flex; flex-wrap: wrap; gap: 0.35rem 0.85rem; align-items: center; margin: 0.95rem 0 0; padding: 0.85rem 0 0; border-top: 1px solid var(--line); }
.switch { display: inline-flex; flex: none; gap: 0.6rem; align-items: center; padding: 0; color: var(--text); background: none; border: 0; font-size: 14px; font-weight: 500; }
.switch .track { position: relative; flex: none; width: 2.15rem; height: 1.25rem; background: var(--edge); border-radius: 999px; transition: background 0.15s; }
.switch .track::after { content: ""; position: absolute; top: 0.15rem; left: 0.15rem; width: 0.95rem; height: 0.95rem; background: #fff; border-radius: 50%; box-shadow: 0 1px 2px rgb(0 0 0 / 0.25); transition: transform 0.15s; }
.switch[aria-checked="true"] .track { background: var(--accent); }
.switch[aria-checked="true"] .track::after { transform: translateX(0.9rem); }
.switch:focus-visible { outline: none; }
.switch:focus-visible .track { outline: 2px solid var(--accent); outline-offset: 2px; }
.serve-hint { flex: 1 1 18rem; margin: 0; color: var(--faint); font-size: 13px; }
@media (forced-colors: active) {
  .switch .track { border: 1px solid CanvasText; }
  .switch .track::after { background: CanvasText; }
  .switch[aria-checked="true"] .track { background: Highlight; }
}

/* The billing page: amounts as a row of choices, the two ways to pay, and the rules. */
.amounts { display: flex; flex-wrap: wrap; gap: 0.5rem; min-width: 0; margin: 0; padding: 0; border: 0; }
.amount { position: relative; }
.amount input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.amount span { display: inline-block; min-width: 4.75rem; padding: 0.5rem 0.9rem; text-align: center; background: var(--field); border: 1px solid var(--edge); border-radius: 8px; font-size: 14.5px; font-weight: 500; font-variant-numeric: tabular-nums; }
.amount input:hover + span { border-color: var(--faint); }
.amount input:checked + span { color: var(--accent); background: color-mix(in srgb, var(--accent) 9%, var(--field)); border-color: var(--accent); }
.amount input:focus-visible + span { outline: 2px solid var(--accent); outline-offset: 2px; }
#other-field input { max-width: 12rem; }
.pay .primary, .pay .secondary { margin: 0; padding: 0.62rem 1.05rem; font-size: 14.5px; }
.rules { margin: 0 0 1.25rem; padding-left: 1.2rem; color: var(--muted); font-size: 14.5px; }
.rules li { margin: 0 0 0.5rem; }
.rules strong { color: var(--text); font-weight: 600; }
.card > .hint { margin: 0.75rem 0 0; }
.more { margin: 0.75rem 0 0; }
.more:has(> [hidden]) { display: none; }
td .finish { margin-left: 0.35rem; font-size: 13px; white-space: nowrap; }
.notice.ok { background: color-mix(in srgb, var(--green) 8%, transparent); border-color: color-mix(in srgb, var(--green) 30%, transparent); }

/* The admin page: every machine, in a table that can be searched, filtered and sorted. */
.refresh { display: flex; gap: 0.75rem; align-items: center; }
.refresh .secondary { padding: 0.3rem 0.75rem; font-size: 13px; }
.refresh select { flex: none; padding: 0.3rem 1.8rem 0.3rem 0.6rem; background-position: right 0.6rem center; font-size: 13px; }
.tiles.four { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.filters { display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: end; margin: 0 0 1rem; }
.filters .field { gap: 0.3rem; }
.filters .grow { flex: 1 1 16rem; }
.filters label { color: var(--muted); font-size: 12.5px; }
.filters input { padding: 0.5rem 0.7rem; font-size: 14.5px; }
.filters select { flex: none; }
.fleet { min-width: 44rem; font-size: 13px; }
.fleet th, .fleet td { vertical-align: top; }
.fleet tbody th { min-width: 9rem; font-weight: 400; }
.fleet .owner { min-width: 10rem; }
.fleet thead th[data-sort] { padding-top: 0; }
.sort {
  display: inline-flex;
  gap: 0.25rem;
  align-items: center;
  padding: 0;
  color: inherit;
  background: none;
  border: 0;
  border-radius: 4px;
  font: inherit;
  white-space: nowrap;
}
.sort:hover { color: var(--text); }
.sort:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.sort::after { content: "↕"; opacity: 0.35; font-size: 11px; }
[aria-sort] > .sort { color: var(--text); }
[aria-sort="ascending"] > .sort::after { content: "↑"; opacity: 1; }
[aria-sort="descending"] > .sort::after { content: "↓"; opacity: 1; }
.num .sort { flex-direction: row-reverse; }
.cell-main { display: block; color: var(--text); font-weight: 500; overflow-wrap: anywhere; }
.cell-sub { display: block; margin: 0.15rem 0 0; color: var(--faint); font-size: 12.5px; overflow-wrap: anywhere; }
code.cell-sub { padding: 0; background: none; font-size: 11.5px; word-break: break-all; }
.fleet .states { margin: 0 0 0.1rem; }
.fleet .models { min-width: 7rem; max-width: 12rem; color: var(--muted); overflow-wrap: break-word; }
.fleet .quiet { color: var(--faint); }
.fleet .when { white-space: nowrap; color: var(--muted); }
.fleet tr.gone .cell-main, .fleet tr.gone td { color: var(--faint); }
.state.net { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 35%, transparent); }
.state.net::before { background: var(--accent); border-radius: 2px; }
.fleet + .empty, .table-wrap + .empty { margin: 0.75rem 0 0; }

/* The messages and inbox pages: conversations with the administrators. */
.conversations { display: grid; margin: 0; padding: 0; list-style: none; }
.conversation { display: grid; gap: 0.3rem; padding: 0.8rem 0; border-bottom: 1px solid var(--line); }
.conversation:first-child { padding-top: 0; }
.conversation:last-child { padding-bottom: 0; border-bottom: 0; }
.conversation-subject { justify-self: start; color: var(--text); font-weight: 500; overflow-wrap: anywhere; }
.conversation.unread .conversation-subject { font-weight: 650; }
.conversation-meta { display: flex; flex-wrap: wrap; gap: 0.3rem 0.8rem; align-items: center; margin: 0; color: var(--faint); font-size: 13px; }
.back { margin: 0 0 0.6rem; font-size: 13.5px; }
.back a { color: var(--muted); }
.back a::before { content: "← "; }
.thread { display: grid; gap: 0.75rem; margin: 0 0 1.25rem; padding: 0; list-style: none; }
.thread:empty { display: none; }
.note { display: grid; gap: 0.3rem; min-width: 0; padding: 0.75rem 0.95rem 0.85rem; border: 1px solid var(--line); border-radius: 10px; }
.note.from-admin { background: color-mix(in srgb, var(--accent) 6%, transparent); border-color: color-mix(in srgb, var(--accent) 22%, transparent); }
.note-head { display: flex; flex-wrap: wrap; gap: 0.2rem 0.75rem; align-items: baseline; justify-content: space-between; margin: 0; font-size: 12.5px; }
.note-who { color: var(--muted); font-weight: 600; overflow-wrap: anywhere; }
.note-head time { color: var(--faint); font-variant-numeric: tabular-nums; }
.note-body { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 15px; line-height: 1.6; }
.thread + form, .thread ~ form { padding-top: 1.1rem; border-top: 1px solid var(--line); }
.card > .alert:not(:empty) { margin: 0 0 1rem; }
.fleet .subject { min-width: 12rem; }
.fleet tr.waiting .subject .cell-main { font-weight: 650; }
@media (forced-colors: active) {
  .note.from-admin { border-color: CanvasText; }
}

/* With the Admin tab there are nine tabs: a little tighter, so they fit beside Log out. Narrower, they get a row of their own. */
@media (min-width: 1041px) {
  .nav:has(.drop:not([hidden])) > a { padding-left: 0.45rem; padding-right: 0.45rem; }
  .nav:has(.drop:not([hidden])) .drop-button { padding-left: 0.45rem; padding-right: 0.3rem; }
}
@media (max-width: 760px) {
  .playground { grid-template-columns: minmax(0, 1fr); }
  .tiles.four { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

/* Where the tabs don't fit between the mark and Log out: those two on one row, and the tabs across the whole of the next. */
@media (max-width: 1040px) {
  .masthead { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "brand out" "nav nav"; gap: 0.55rem 1rem; padding: 0.7rem 1.5rem 0.55rem; }
  .nav { margin: 0 -0.25rem; overflow-x: auto; scrollbar-width: none; }
  .nav a { flex: 1 0 auto; padding: 0.5rem; text-align: center; }
  .drop { flex: 1 0 auto; }
  .drop-button { flex: 1 0 auto; padding: 0.5rem 0.35rem 0.5rem 0.5rem; }
}
@media (max-width: 640px) {
  .masthead { padding: 0.7rem 1rem 0.55rem; }
  .signed + main, .signed + main.wide { padding-top: 2.25rem; }
  .tiles, .tiles.four { grid-template-columns: minmax(0, 1fr); gap: 0.5rem; }
  .tile { display: flex; flex-wrap: wrap; gap: 0 0.75rem; align-items: baseline; padding: 0.75rem 1rem; }
  .tile-label { flex: 1 0 100%; }
  .tile .tile-value { font-size: 1.35rem; }
  .col[aria-pressed="true"] .cap { display: none; }
}
/* Phones: tighter tabs, so more of them fit on one row; the rest scroll. */
@media (max-width: 420px) {
  .nav a { padding: 0.4rem 0.3rem; font-size: 13px; }
  .drop-button { padding: 0.4rem 0.2rem 0.4rem 0.3rem; font-size: 13px; }
}
@media (max-width: 480px) {
  main { padding-top: 3rem; }
  .machine { padding: 0.95rem 1rem 1rem; }
  .machine-actions { display: grid; flex: 1 1 100%; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .facts { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.7rem 1rem; }
  .forwarding { padding: 0.8rem 0.8rem 0.1rem; }
  .forwarding .router { padding: 0.7rem 0.75rem 0.05rem; }
  .card { padding: 1rem; }
  .chart { margin-left: 2.9rem; }
  .m3 { display: none; }
  .m1 { display: inline; }
  .opt { display: none; }
  /* Without its optional columns, the admin table scrolls sideways rather than squeezing every word. */
  .fleet { min-width: 34rem; }
}
/* The narrowest phones: tighter still, and tighter tables. Below 360px wide the tabs scroll. */
@media (max-width: 380px) {
  .nav a { padding: 0.4rem 0.25rem; font-size: 12.5px; }
  .drop-button { padding: 0.4rem 0.15rem 0.4rem 0.25rem; font-size: 12.5px; }
  th, td { padding-left: 0.4rem; padding-right: 0.4rem; }
  th .prefix { white-space: normal; word-break: break-all; }
}
`;
