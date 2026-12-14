// The styles of the page for companies (page.ts). It also loads the website's
// stylesheet, and uses its hero, sections, cards, buttons and the routing
// diagram's nodes and machines.

export const PRIVATE_AI_CSS = `
.pill .icon { width: 14px; height: 14px; margin: 0; padding: 0; color: var(--green); background: none; border-radius: 0; }

/* The company network: apps, the router and the employees' computers inside
   a dashed edge, and the one thing that crosses it. */
.estate { color: var(--text); }
.estate-net {
  display: grid;
  justify-items: center;
  padding: 20px 22px 18px;
  background: color-mix(in srgb, var(--surface) 86%, transparent);
  border: 2px dashed color-mix(in srgb, var(--accent) 45%, var(--edge));
  border-radius: 22px;
  box-shadow: var(--shadow);
  -webkit-backdrop-filter: blur(14px);
  backdrop-filter: blur(14px);
}
.estate-label {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-self: stretch;
  margin: 0 0 18px;
  color: var(--accent);
  font-size: 12.5px;
  font-weight: 650;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.estate .icon { flex: none; width: 15px; height: 15px; margin: 0; padding: 0; color: inherit; background: none; border-radius: 0; }
.estate .route-node { min-width: min(240px, 100%); }
.estate-wire {
  width: 2px;
  height: 24px;
  margin: 6px 0;
  background: repeating-linear-gradient(180deg, var(--accent) 0 7px, transparent 7px 14px);
  opacity: 0.75;
  animation: flow-down 0.7s linear infinite;
}
.estate-machines { grid-template-columns: repeat(2, minmax(0, 1fr)); justify-self: stretch; }
.estate-keep {
  display: flex;
  align-items: center;
  gap: 10px;
  justify-self: stretch;
  margin: 18px 0 0;
  padding: 14px 2px 0;
  color: var(--muted);
  border-top: 1px solid var(--line);
  font-size: 14px;
}
.estate-keep::before {
  content: "✓";
  display: grid;
  flex: none;
  place-items: center;
  width: 20px;
  height: 20px;
  color: var(--green);
  background: color-mix(in srgb, var(--green) 14%, transparent);
  border-radius: 50%;
  font-size: 11px;
  font-weight: 700;
}
.estate-out { display: flex; align-items: flex-start; gap: 10px; margin: 14px 8px 0; color: var(--muted); font-size: 14px; }
.estate-out .icon { margin-top: 3px; color: var(--faint); }
.estate-out strong { color: var(--text); font-weight: 650; }

/* Privacy: what leaves the company, set apart. */
.edge {
  margin: 28px 0 0;
  padding: 18px 20px;
  background: var(--surface);
  border: 1px solid var(--edge);
  border-left: 3px solid var(--accent);
  border-radius: 14px;
}
.edge p { margin: 0; }
.edge .edge-title { margin-bottom: 4px; color: var(--text); font-weight: 650; }
.edge p:not([class]) { margin: 0; color: var(--muted); font-size: 15px; }

/* Pricing */
.plan-example { margin: 8px 0 0; padding: 16px 0 0; color: var(--muted); border-top: 1px solid var(--line); font-size: 1.07rem; }
.plan-example strong { color: var(--text); font-weight: 650; white-space: nowrap; }
.plan { padding: 30px 28px 24px; background: var(--surface); border: 1px solid var(--edge); border-radius: 22px; box-shadow: var(--shadow); }
.plan-name { margin: 0 0 10px; color: var(--accent); font-size: 13px; font-weight: 650; letter-spacing: 0.08em; text-transform: uppercase; }
.plan-price { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; margin: 0; color: var(--muted); font-size: 15px; }
.plan-price strong { color: var(--text); font-size: 54px; font-weight: 750; letter-spacing: -0.035em; line-height: 1.05; font-variant-numeric: tabular-nums; }
.plan .checks { margin: 22px 0 26px; padding: 22px 0 0; border-top: 1px solid var(--line); }
.plan .btn { width: 100%; }
.plan-note { margin: 12px 0 0; color: var(--faint); font-size: 13px; text-align: center; }

.final .final-mail { margin: 24px 0 0; color: var(--faint); font-size: 15px; }

@media (max-width: 560px) {
  .estate-net { padding: 18px 14px 16px; }
  .estate-machines { grid-template-columns: minmax(0, 1fr); }
  .plan { padding: 26px 20px 20px; }
  .plan-price strong { font-size: 46px; }
}
`;
