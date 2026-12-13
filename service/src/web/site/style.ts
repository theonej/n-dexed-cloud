// The stylesheet of the website (page.ts). It builds on the palette the docs
// and account pages share, follows the system's light or dark mode, and keeps
// all motion in CSS, switched off for people who ask for reduced motion.

import { THEME_CSS } from '../shared.js';

export const SITE_CSS = `${THEME_CSS}
:root {
  --surface: #ffffff;
  --edge: #e2e2de;
  --wash: #f4f4f1;
  --glow-1: #6d8cf0;
  --glow-2: #a68bfa;
  --glow-3: #2cc5b0;
  --grad: linear-gradient(100deg, #3a63c8 0%, #6f55e8 52%, #0f9483 100%);
  --on-grad: #ffffff;
  --shadow: 0 1px 2px rgb(20 24 40 / 5%), 0 18px 48px -18px rgb(30 40 90 / 22%);
  --shadow-sm: 0 1px 2px rgb(20 24 40 / 5%), 0 6px 20px -12px rgb(30 40 90 / 18%);
  --wrap: 1120px;
}
@media (prefers-color-scheme: dark) {
  :root {
    --surface: #1c1d21;
    --edge: #2d2f34;
    --wash: #1a1b1e;
    --glow-1: #3f63d6;
    --glow-2: #7a5be0;
    --glow-3: #1d9c8b;
    --grad: linear-gradient(100deg, #93b2f5 0%, #b9a2ff 52%, #5fd6c4 100%);
    --on-grad: #15161a;
    --shadow: 0 1px 2px rgb(0 0 0 / 40%), 0 24px 64px -24px rgb(0 0 0 / 70%);
    --shadow-sm: 0 1px 2px rgb(0 0 0 / 35%), 0 10px 28px -16px rgb(0 0 0 / 60%);
  }
}
@property --tok { syntax: "<integer>"; initial-value: 0; inherits: false; }

html { scroll-padding-top: 76px; }
@media (prefers-reduced-motion: no-preference) {
  html { scroll-behavior: smooth; }
}
body { font-size: 16px; overflow-x: hidden; }
h1, h2, h3 { color: var(--text); text-wrap: balance; }
p { text-wrap: pretty; }
.wrap { max-width: var(--wrap); margin: 0 auto; padding: 0 24px; }
.wrap.narrow { max-width: 800px; }

.skip { position: absolute; top: -60px; left: 12px; z-index: 100; padding: 8px 14px; color: var(--bg); background: var(--text); border-radius: 8px; }
.skip:focus { top: 12px; }
/* Read by screen readers, not shown. */
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
/* The name, kept on one line (shared.ts keepName). */
.nd { white-space: nowrap; }

/* Logo */
.logo { display: inline-flex; align-items: center; gap: 9px; color: var(--text); font-size: 17px; font-weight: 700; letter-spacing: -0.02em; white-space: nowrap; }
.logo:hover { text-decoration: none; }
.mark-bg { fill: var(--accent); }
.mark-fg { fill: none; stroke: var(--bg); stroke-width: 2.4; stroke-linecap: round; }
.mark-dot { fill: var(--bg); }

/* Buttons */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 46px;
  padding: 0 20px;
  border-radius: 11px;
  font-size: 15px;
  font-weight: 600;
  white-space: nowrap;
  transition: transform 0.15s ease, box-shadow 0.15s ease, border-color 0.15s ease, opacity 0.15s ease;
}
.btn:hover { text-decoration: none; }
.btn-primary {
  color: var(--bg);
  background: var(--text);
  box-shadow: 0 10px 28px -12px color-mix(in srgb, var(--text) 70%, transparent);
}
.btn-primary:hover { transform: translateY(-1px); box-shadow: 0 14px 32px -12px color-mix(in srgb, var(--text) 80%, transparent); }
.btn-ghost {
  color: var(--text);
  background: color-mix(in srgb, var(--surface) 72%, transparent);
  border: 1px solid var(--edge);
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
}
.btn-ghost:hover { border-color: color-mix(in srgb, var(--text) 30%, var(--edge)); }
.btn-sm { height: 36px; padding: 0 14px; border-radius: 9px; font-size: 14px; }

/* Header */
.nav {
  position: sticky;
  top: 0;
  z-index: 20;
  background: color-mix(in srgb, var(--bg) 74%, transparent);
  -webkit-backdrop-filter: saturate(160%) blur(14px);
  backdrop-filter: saturate(160%) blur(14px);
  border-bottom: 1px solid color-mix(in srgb, var(--line) 80%, transparent);
}
.nav-inner { display: flex; align-items: center; gap: 36px; height: 64px; }
.nav-links { display: flex; gap: 26px; }
.nav-links a, .nav-login { color: var(--muted); font-size: 14.5px; font-weight: 500; white-space: nowrap; }
.nav-links a:hover, .nav-login:hover { color: var(--text); text-decoration: none; }
.nav-actions { display: flex; align-items: center; gap: 18px; margin-left: auto; }

/* Hero */
.hero { position: relative; isolation: isolate; overflow: hidden; padding: 88px 0 104px; }
.hero::before {
  content: "";
  position: absolute;
  inset: -160px -10% auto;
  z-index: -2;
  height: 760px;
  background:
    radial-gradient(38% 48% at 22% 32%, color-mix(in srgb, var(--glow-1) 30%, transparent), transparent 70%),
    radial-gradient(34% 44% at 78% 22%, color-mix(in srgb, var(--glow-2) 26%, transparent), transparent 70%),
    radial-gradient(30% 40% at 62% 74%, color-mix(in srgb, var(--glow-3) 18%, transparent), transparent 70%);
  filter: blur(24px);
}
.hero::after {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  background-image:
    linear-gradient(color-mix(in srgb, var(--line) 85%, transparent) 1px, transparent 1px),
    linear-gradient(90deg, color-mix(in srgb, var(--line) 85%, transparent) 1px, transparent 1px);
  background-size: 52px 52px;
  -webkit-mask-image: radial-gradient(ellipse 75% 65% at 50% 28%, #000 25%, transparent 78%);
  mask-image: radial-gradient(ellipse 75% 65% at 50% 28%, #000 25%, transparent 78%);
}
.hero-grid { display: grid; grid-template-columns: minmax(0, 1.08fr) minmax(0, 0.92fr); gap: 64px; align-items: center; }
.pill {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  margin: 0;
  padding: 6px 14px 6px 11px;
  color: var(--muted);
  background: color-mix(in srgb, var(--surface) 75%, transparent);
  border: 1px solid var(--edge);
  border-radius: 999px;
  font-size: 13.5px;
  font-weight: 500;
}
.pill .dot { width: 8px; height: 8px; background: var(--green); border-radius: 50%; animation: ping 2.2s ease-out infinite; }
h1 { margin: 22px 0 22px; font-size: clamp(2.6rem, 5.4vw, 4.3rem); font-weight: 750; line-height: 1.03; letter-spacing: -0.038em; }
.grad { padding-bottom: 0.06em; color: transparent; background: var(--grad); -webkit-background-clip: text; background-clip: text; }
.lede { max-width: 34rem; margin: 0 0 32px; color: var(--muted); font-size: clamp(1.06rem, 1.5vw, 1.2rem); line-height: 1.6; }
.cta { display: flex; flex-wrap: wrap; gap: 12px; }
.fine { margin: 22px 0 0; color: var(--faint); font-size: 14px; }

/* The machine card */
.device {
  padding: 20px;
  color: var(--text);
  background: color-mix(in srgb, var(--surface) 86%, transparent);
  border: 1px solid var(--edge);
  border-radius: 20px;
  box-shadow: var(--shadow);
  -webkit-backdrop-filter: blur(14px);
  backdrop-filter: blur(14px);
  font-size: 13.5px;
}
.device-top { display: flex; align-items: center; gap: 10px; }
.status {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 3px 10px;
  color: var(--green);
  background: color-mix(in srgb, var(--green) 13%, transparent);
  border-radius: 999px;
  font-size: 12px;
  font-weight: 650;
}
.status i { width: 7px; height: 7px; background: currentColor; border-radius: 50%; animation: blink 1.6s ease-in-out infinite; }
.host { font-family: var(--mono); font-size: 13px; font-weight: 600; }
.chip { margin-left: auto; padding: 3px 9px; color: var(--muted); background: var(--code); border-radius: 7px; font-family: var(--mono); font-size: 12px; }
.device-meta { margin: 10px 0 14px; color: var(--faint); font-size: 12.5px; }
.ledger { margin: 0; padding: 0; list-style: none; border-top: 1px solid var(--line); }
.ledger li {
  display: grid;
  grid-template-columns: 74px minmax(0, 1fr) auto 52px;
  gap: 10px;
  align-items: center;
  padding: 11px 2px;
  border-bottom: 1px solid var(--line);
  font-family: var(--mono);
  font-size: 12.5px;
  animation: rise 0.55s ease-out backwards;
}
.ledger li:nth-child(1) { animation-delay: 0.15s; }
.ledger li:nth-child(2) { animation-delay: 0.45s; }
.ledger li:nth-child(3) { animation-delay: 0.75s; }
.ledger li:nth-child(4) { animation-delay: 1.05s; }
.ledger .id { color: var(--muted); }
.ledger .kind { color: var(--faint); }
.ledger .tok { color: var(--text); font-variant-numeric: tabular-nums; text-align: right; }
.ledger .ok { justify-self: end; color: var(--green); font-weight: 700; }
.ledger .bar { position: relative; height: 4px; overflow: hidden; background: var(--line); border-radius: 2px; }
.ledger .bar i { position: absolute; inset: 0 auto 0 0; width: 45%; background: var(--grad); border-radius: 2px; animation: sweep 1.8s ease-in-out infinite; }
/* The streaming request counts up, then starts over as the next one. It stays
   under 1,000, since a CSS counter cannot print a thousands separator. */
.count { --tok: 912; counter-reset: tok var(--tok); animation: count 7s linear 1.2s infinite backwards; }
.count::after { content: counter(tok); }
.device-foot { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; padding-top: 16px; }
.device-foot .label { display: block; color: var(--faint); font-size: 12px; }
.device-foot strong { font-size: 27px; font-weight: 700; letter-spacing: -0.025em; font-variant-numeric: tabular-nums; }
.spark { display: flex; align-items: flex-end; gap: 4px; height: 40px; }
.spark i { width: 7px; background: color-mix(in srgb, var(--accent) 40%, transparent); border-radius: 2px; }
.spark i:last-child { background: var(--accent); }
${[38, 52, 30, 64, 46, 72, 58, 40, 80, 66, 90, 100].map((h, i) => `.spark i:nth-child(${i + 1}) { height: ${h}%; }`).join('\n')}

/* At a glance */
.facts { background: color-mix(in srgb, var(--surface) 55%, transparent); border-block: 1px solid var(--line); }
.facts-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); }
.facts-grid > div { padding: 26px 24px; border-left: 1px solid var(--line); }
.facts-grid > div:first-child { border-left: 0; padding-left: 0; }
.facts strong { display: block; margin-bottom: 4px; font-size: 15px; }
.facts span { color: var(--muted); font-size: 14px; line-height: 1.5; }

/* Sections */
.section { padding: 112px 0; }
.section.alt { background: var(--wash); border-block: 1px solid var(--line); }
.section-head { max-width: 42rem; margin: 0 0 52px; }
.kicker { margin: 0 0 12px; color: var(--accent); font-size: 13px; font-weight: 650; letter-spacing: 0.08em; text-transform: uppercase; }
h2 { margin: 0 0 18px; font-size: clamp(1.85rem, 3.4vw, 2.6rem); font-weight: 720; line-height: 1.1; letter-spacing: -0.03em; }
.section-head > p:last-child, .split p:not([class]) { margin: 0 0 16px; color: var(--muted); font-size: 1.07rem; }
h3 { margin: 0 0 8px; font-size: 18px; font-weight: 650; letter-spacing: -0.015em; }
.split { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 72px; align-items: center; }
.split.top { align-items: start; }
/* Three cards of explanation (the pricing and models pages). */
.facts-list { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; }
.facts-list article { padding: 26px; background: var(--surface); border: 1px solid var(--edge); border-radius: 18px; }
.facts-list p { margin: 0; color: var(--muted); font-size: 15px; }
.facts-list strong { color: var(--text); font-variant-numeric: tabular-nums; }

/* Steps */
.steps { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; margin: 0; padding: 0; list-style: none; }
.step { display: flex; flex-direction: column; padding: 28px; background: var(--surface); border: 1px solid var(--edge); border-radius: 18px; box-shadow: var(--shadow-sm); }
.step p { flex: 1; margin: 0 0 22px; color: var(--muted); font-size: 15px; }
.num { display: grid; place-items: center; width: 34px; height: 34px; margin-bottom: 20px; color: var(--on-grad); background: var(--grad); border-radius: 10px; font-size: 15px; font-weight: 700; }
pre { margin: 0; padding: 13px 16px; overflow-x: auto; background: var(--code); border: 1px solid var(--line); border-radius: 11px; font-family: var(--mono); font-size: 13.5px; line-height: 1.6; }
pre code { padding: 0; background: none; font-size: inherit; }
.prompt { margin-right: 8px; color: var(--faint); user-select: none; }
pre.code { margin: 8px 0 18px; }
.more { margin: 0 0 16px; font-size: 1.07rem; font-weight: 600; }

/* Metering */
.checks { display: grid; gap: 14px; margin: 28px 0 0; padding: 0; list-style: none; }
.checks li { position: relative; padding-left: 34px; color: var(--muted); }
.checks li::before {
  content: "✓";
  position: absolute;
  top: 1px;
  left: 0;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 13%, transparent);
  border-radius: 50%;
  font-size: 12px;
  font-weight: 700;
}
.checks strong, .needs strong { color: var(--text); font-weight: 650; }
/* Privacy: the server in its sandbox, inside the computer. */
.privacy .checks code { font-size: 0.92em; }
.vault { margin: 0; }
.vault-host { padding: 22px; background: var(--surface); border: 1px solid var(--edge); border-radius: 22px; box-shadow: var(--shadow); }
.vault-label { margin: 0 0 14px; color: var(--faint); font-size: 12.5px; font-weight: 650; letter-spacing: 0.08em; text-transform: uppercase; }
.vault-box {
  padding: 18px;
  background: linear-gradient(var(--surface), var(--surface)) padding-box, var(--grad) border-box;
  border: 2px solid transparent;
  border-radius: 16px;
  box-shadow: 0 14px 36px -18px color-mix(in srgb, var(--glow-2) 70%, transparent);
}
.vault-title { display: flex; align-items: center; gap: 10px; margin: 0 0 14px; font-weight: 650; }
.vault-tag { margin-left: auto; padding: 2px 10px; color: var(--accent); background: color-mix(in srgb, var(--accent) 10%, transparent); border-radius: 999px; font-size: 12px; font-weight: 650; letter-spacing: 0.04em; }
.vault-in { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin: 0; padding: 0; list-style: none; }
.vault-in li { padding: 9px 12px; background: var(--wash); border: 1px solid var(--line); border-radius: 10px; font-size: 14px; }
.vault-out { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin: 16px 0 0; padding: 0; list-style: none; }
.vault-out li { display: flex; align-items: center; gap: 8px; padding: 9px 12px; color: var(--faint); border: 1px dashed var(--edge); border-radius: 10px; font-size: 14px; }
.vault-out .icon { flex: none; width: 15px; height: 15px; margin: 0; padding: 0; color: inherit; background: none; border-radius: 0; }
.vault figcaption { margin: 14px 4px 0; color: var(--muted); font-size: 14px; }
.meter { padding: 26px; background: var(--surface); border: 1px solid var(--edge); border-radius: 20px; box-shadow: var(--shadow); }
.meter-head { display: flex; justify-content: space-between; color: var(--faint); font-size: 13px; }
.meter-head .host { color: var(--text); }
.bars { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 12px; align-items: end; height: 190px; margin: 24px 0 10px; }
.day { display: flex; flex-direction: column; justify-content: flex-end; height: 100%; transform-origin: bottom; }
.day i { display: block; }
.day .c { background: var(--accent); border-radius: 0 0 5px 5px; }
.day .p { background: color-mix(in srgb, var(--accent) 30%, transparent); border-radius: 5px 5px 0 0; }
${[
  [26, 14],
  [34, 18],
  [22, 12],
  [44, 24],
  [38, 20],
  [56, 30],
  [48, 27],
]
  .map(([p, c], i) => `.day:nth-child(${i + 1}) .p { height: ${p}%; }\n.day:nth-child(${i + 1}) .c { height: ${c}%; }`)
  .join('\n')}
.days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 12px; color: var(--faint); font-size: 12px; text-align: center; }
.legend { display: flex; gap: 18px; margin: 18px 0 0; color: var(--muted); font-size: 12.5px; }
.legend span::before { content: ""; display: inline-block; width: 10px; height: 10px; margin-right: 7px; border-radius: 3px; vertical-align: -1px; }
.key-c::before { background: var(--accent); }
.key-p::before { background: color-mix(in srgb, var(--accent) 30%, transparent); }
.totals { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin: 20px 0 0; padding: 18px 0 0; border-top: 1px solid var(--line); }
.totals div { display: flex; flex-direction: column; justify-content: space-between; }
.totals dt { color: var(--faint); font-size: 12px; }
.totals dd { margin: 2px 0 0; font-size: 23px; font-weight: 700; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }

/* Features */
.features { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; }
.features article { padding: 28px; background: var(--surface); border: 1px solid var(--edge); border-radius: 18px; box-shadow: var(--shadow-sm); transition: transform 0.2s ease, border-color 0.2s ease; }
.features article:hover { transform: translateY(-2px); border-color: color-mix(in srgb, var(--accent) 35%, var(--edge)); }
.features p { margin: 0; color: var(--muted); font-size: 15px; }
.icon { display: block; box-sizing: content-box; width: 22px; height: 22px; margin-bottom: 18px; padding: 10px; color: var(--accent); background: color-mix(in srgb, var(--accent) 11%, transparent); border-radius: 12px; }

/* Routing diagram */
.route {
  display: grid;
  grid-template-columns: auto minmax(20px, 1fr) auto minmax(20px, 1fr) auto;
  align-items: center;
  padding: 30px 26px;
  background: var(--surface);
  border: 1px solid var(--edge);
  border-radius: 20px;
  box-shadow: var(--shadow);
}
.route-node { padding: 12px 16px; text-align: center; background: var(--bg); border: 1px solid var(--edge); border-radius: 13px; font-size: 14.5px; font-weight: 650; }
.route-node small, .machines small { display: block; color: var(--faint); font-size: 12px; font-weight: 500; }
.route-node.hub { color: var(--on-grad); background: var(--grad); border: 0; box-shadow: 0 12px 32px -12px color-mix(in srgb, var(--glow-2) 70%, transparent); }
.route-node.hub small { color: inherit; opacity: 0.8; }
.wire { height: 2px; margin: 0 8px; background: repeating-linear-gradient(90deg, var(--accent) 0 7px, transparent 7px 14px); opacity: 0.75; animation: flow 0.7s linear infinite; }
.machines { display: grid; gap: 9px; margin: 0; padding: 0; list-style: none; }
.machines li {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  background: var(--bg);
  border: 1px solid var(--edge);
  border-radius: 11px;
  font-family: var(--mono);
  font-size: 12.5px;
  font-weight: 600;
}
.machines li::before { content: ""; flex: none; width: 8px; height: 8px; border-radius: 50%; }
.machines small { margin-left: auto; font-family: var(--sans); }
.machines .idle::before { background: var(--green); }
.machines .active { border-color: color-mix(in srgb, var(--accent) 55%, var(--edge)); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 14%, transparent); }
.machines .active::before { background: var(--accent); animation: blink 1.2s ease-in-out infinite; }
.machines .busy { opacity: 0.55; }
.machines .busy::before { background: var(--amber); }

/* Requirements */
.needs { display: grid; gap: 14px; margin: 0; padding: 0; list-style: none; counter-reset: need; }
.needs li { position: relative; padding: 22px 24px 22px 70px; color: var(--muted); background: var(--surface); border: 1px solid var(--edge); border-radius: 16px; counter-increment: need; }
.needs li::before {
  content: counter(need);
  position: absolute;
  top: 20px;
  left: 22px;
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  border-radius: 9px;
  font-size: 14px;
  font-weight: 700;
}

/* FAQ */
.faq { border-top: 1px solid var(--line); }
.faq details { border-bottom: 1px solid var(--line); }
.faq summary { position: relative; padding: 22px 44px 22px 0; cursor: pointer; font-size: 17px; font-weight: 600; list-style: none; }
.faq summary::-webkit-details-marker { display: none; }
.faq summary::after { content: "+"; position: absolute; top: 50%; right: 6px; color: var(--faint); font-size: 24px; font-weight: 400; line-height: 1; transform: translateY(-50%); transition: transform 0.2s ease; }
.faq details[open] summary::after { transform: translateY(-50%) rotate(45deg); }
.faq summary:hover { color: var(--accent); }
.faq details p { max-width: 46rem; margin: -4px 0 24px; color: var(--muted); }

/* Closing call to action */
.final { padding: 112px 0; }
.final-inner {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  padding: 72px 28px;
  text-align: center;
  background: var(--surface);
  border: 1px solid var(--edge);
  border-radius: 28px;
  box-shadow: var(--shadow);
}
.final-inner::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  background:
    radial-gradient(45% 70% at 15% 0%, color-mix(in srgb, var(--glow-1) 22%, transparent), transparent 70%),
    radial-gradient(45% 70% at 85% 100%, color-mix(in srgb, var(--glow-3) 18%, transparent), transparent 70%);
}
.final h2 { font-size: clamp(2rem, 4vw, 3rem); }
.final p { margin: 0 0 30px; color: var(--muted); font-size: 1.1rem; }
.final code { white-space: nowrap; }
.final .cta { justify-content: center; }

/* Footer */
.footer { padding: 36px 0 48px; border-top: 1px solid var(--line); }
.footer-inner { display: flex; flex-wrap: wrap; align-items: center; gap: 18px 32px; }
.footer .logo { font-size: 15px; }
.footer nav { display: flex; flex-wrap: wrap; gap: 22px; }
.footer nav a { color: var(--muted); font-size: 14px; }
.copyright { margin-left: auto; color: var(--faint); font-size: 14px; }

@keyframes ping {
  0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--green) 55%, transparent); }
  75%, 100% { box-shadow: 0 0 0 9px transparent; }
}
@keyframes blink { 50% { opacity: 0.35; } }
@keyframes rise { from { opacity: 0; transform: translateY(8px); } }
@keyframes sweep { from { transform: translateX(-100%); } to { transform: translateX(230%); } }
@keyframes count { from { --tok: 0; } to { --tok: 987; } }
@keyframes flow { to { background-position: 14px 0; } }
@keyframes grow { from { transform: scaleY(0.08); } }

/* The usage bars grow as they scroll into view, where browsers can do that. */
@supports (animation-timeline: view()) {
  @media (prefers-reduced-motion: no-preference) {
    .day { animation: grow linear both; animation-timeline: view(); animation-range: entry 5% cover 40%; }
  }
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; }
}

/* Too narrow for every link of the header: the home page's section links go first. */
@media (max-width: 1180px) {
  .nav-home { display: none; }
}
@media (max-width: 960px) {
  .nav-links { display: none; }
  .hero { padding: 56px 0 72px; }
  .hero-grid, .split { grid-template-columns: minmax(0, 1fr); gap: 48px; }
  .steps, .features, .facts-list { grid-template-columns: minmax(0, 1fr); }
  .facts-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .facts-grid > div:nth-child(odd) { border-left: 0; padding-left: 0; }
  .facts-grid > div:nth-child(n + 3) { border-top: 1px solid var(--line); }
  .section, .final { padding: 80px 0; }
}
@media (min-width: 640px) and (max-width: 960px) {
  .features { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 560px) {
  .wrap { padding: 0 18px; }
  .nav-actions { gap: 14px; }
  .facts-grid { grid-template-columns: minmax(0, 1fr); }
  .facts-grid > div { border-left: 0; padding-left: 0; }
  .facts-grid > div + div { border-top: 1px solid var(--line); }
  .route { grid-template-columns: minmax(0, 1fr); justify-items: center; padding: 24px 18px; }
  .route .machines { justify-self: stretch; }
  .vault-out { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .wire { width: 2px; height: 26px; margin: 6px 0; background: repeating-linear-gradient(180deg, var(--accent) 0 7px, transparent 7px 14px); animation-name: flow-down; }
  .needs li { padding-left: 64px; }
  .final-inner { padding: 56px 20px; border-radius: 22px; }
  .copyright { margin-left: 0; width: 100%; }
}
@keyframes flow-down { to { background-position: 0 14px; } }
`;
