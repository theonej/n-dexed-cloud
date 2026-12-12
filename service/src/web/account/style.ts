// The stylesheet of the account pages (pages.ts): one narrow, centred column.

import { THEME_CSS } from '../shared.js';

export const ACCOUNT_CSS = `${THEME_CSS}
:root { --edge: #dcdcd8; --field: #ffffff; }
@media (prefers-color-scheme: dark) {
  :root { --edge: #36383d; --field: #1c1d20; }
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
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

@media (max-width: 480px) {
  main { padding-top: 3rem; }
}
`;
