// The pricing page's own styles (page.ts). It also loads the website's
// stylesheet, and uses its colours, sections and buttons.

export const PRICING_CSS = `
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.price-hero { padding: 72px 0 40px; }
.price-hero h1 { margin: 0 0 18px; }
.price-hero .lede { max-width: 40rem; margin-bottom: 0; }
.price-tiers { padding: 24px 0 96px; }

/* One card per tier: its prices, then the Claude price it is set against. */
.tiers { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
.tier {
  display: flex;
  flex-direction: column;
  padding: 26px 24px 24px;
  background: var(--surface);
  border: 1px solid var(--edge);
  border-radius: 18px;
  box-shadow: var(--shadow-sm);
}
.tier h3 { margin: 0 0 4px; font-size: 20px; }
.tier-size { margin: 0 0 22px; color: var(--muted); font-size: 14.5px; }
.rates { display: grid; gap: 14px; margin: 0 0 22px; }
.rates dt { color: var(--faint); font-size: 12.5px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; }
.rates dd { margin: 2px 0 0; color: var(--muted); font-size: 14px; }
.rates strong { color: var(--text); font-size: 30px; font-weight: 720; letter-spacing: -0.025em; line-height: 1.15; }
.vs { margin: auto 0 0; padding: 16px 0 0; color: var(--muted); border-top: 1px solid var(--line); font-size: 13.5px; line-height: 1.55; }
.off { display: block; margin-bottom: 3px; color: var(--green); font-weight: 650; }
.tiers-note { margin: 22px 0 0; color: var(--faint); font-size: 14px; }

/* Where it can, each card shares its four rows (name, size, prices, Claude
   price) with the cards beside it, so a size that wraps to two lines does not
   push that card's prices below its neighbours'. */
@supports (grid-template-rows: subgrid) {
  .tier { display: grid; grid-row: span 4; grid-template-rows: subgrid; row-gap: 0; }
  .vs { margin: 0; align-self: start; }
}

.facts-list { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; }
.facts-list article { padding: 26px; background: var(--surface); border: 1px solid var(--edge); border-radius: 18px; }
.facts-list p { margin: 0; color: var(--muted); font-size: 15px; }
.facts-list strong { color: var(--text); font-variant-numeric: tabular-nums; }

.price-end { text-align: center; }
.price-end .lede { margin: 0 auto 28px; }
.price-end .cta { justify-content: center; }

@media (max-width: 1040px) {
  .tiers { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 960px) {
  .facts-list { grid-template-columns: minmax(0, 1fr); }
  .price-tiers { padding-bottom: 72px; }
}
@media (max-width: 560px) {
  .price-hero { padding: 48px 0 28px; }
  .tiers { grid-template-columns: minmax(0, 1fr); }
  .rates { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .rates dd span { display: block; }
}
`;
