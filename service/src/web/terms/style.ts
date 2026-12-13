// The terms page's own styles (page.ts). It also loads the website's
// stylesheet, and uses its colours, header and footer. On wide screens the
// contents stay beside the text; on narrow ones they come first.

export const TERMS_CSS = `
.terms-hero { padding: 72px 0 40px; }
.terms-hero h1 { margin: 0 0 18px; }
.terms-hero .lede { max-width: 40rem; margin-bottom: 14px; }
.updated { margin: 0; color: var(--muted); font-size: 14.5px; }

.terms-layout {
  display: grid;
  grid-template-columns: 232px minmax(0, 1fr);
  gap: 64px;
  align-items: start;
  padding-top: 24px;
  padding-bottom: 112px;
}

/* Contents: beside the text, and stays in view while it scrolls. */
.terms-toc { position: sticky; top: 96px; max-height: calc(100vh - 120px); overflow-y: auto; }
.terms-toc h2 { margin: 0 0 12px; color: var(--muted); font-size: 12.5px; font-weight: 650; letter-spacing: 0.06em; text-transform: uppercase; }
.terms-toc ol { display: grid; gap: 1px; margin: 0; padding: 0; list-style: none; }
.terms-toc a { display: block; padding: 5px 0 5px 14px; color: var(--muted); border-left: 2px solid var(--line); font-size: 14px; line-height: 1.4; }
.terms-toc a:hover { color: var(--text); border-left-color: var(--accent); text-decoration: none; }

.terms-text { max-width: 44rem; font-size: 16px; line-height: 1.7; }
.terms-text p { margin: 0 0 14px; }
.terms-text ul { display: grid; gap: 10px; margin: 0 0 14px; padding-left: 22px; }
.terms-text a { text-decoration: underline; text-underline-offset: 2px; }
.terms-text code { padding: 1px 5px; background: var(--code); border-radius: 5px; font-family: var(--mono); font-size: 0.88em; }

.terms-summary {
  margin: 0 0 56px;
  padding: 26px 28px 22px;
  background: var(--surface);
  border: 1px solid var(--edge);
  border-radius: 18px;
  box-shadow: var(--shadow-sm);
}
.terms-summary h2 { margin: 0 0 4px; font-size: 20px; font-weight: 680; letter-spacing: -0.015em; }
.terms-summary > p { margin: 0 0 16px; color: var(--muted); font-size: 14.5px; }

.terms-section { margin: 0 0 44px; }
.terms-section h2 { margin: 0 0 14px; font-size: 1.4rem; font-weight: 700; line-height: 1.25; letter-spacing: -0.02em; }
.terms-section h2 .n { color: var(--muted); font-weight: 600; }

/* The fee: the one section set apart, with a worked example. */
.terms-section.fee {
  padding: 28px 28px 14px;
  background: var(--surface);
  border: 1px solid var(--edge);
  border-radius: 18px;
  box-shadow: var(--shadow-sm);
}
.fee-split {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin: 22px 0 22px;
  background: var(--wash);
  border: 1px solid var(--line);
  border-radius: 14px;
}
.fee-split div { padding: 16px 18px; }
.fee-split div + div { border-left: 1px solid var(--line); }
.fee-split dt { color: var(--muted); font-size: 13px; line-height: 1.4; }
.fee-split dd { margin: 4px 0 0; color: var(--text); font-size: 26px; font-weight: 720; letter-spacing: -0.02em; line-height: 1.2; font-variant-numeric: tabular-nums; }
.fee-split dd span { color: var(--muted); font-size: 14px; font-weight: 550; letter-spacing: 0; }

@media (max-width: 960px) {
  .terms-layout { grid-template-columns: minmax(0, 1fr); gap: 40px; padding-bottom: 88px; }
  .terms-toc { position: static; max-width: 44rem; max-height: none; overflow: visible; padding: 22px 24px; background: var(--surface); border: 1px solid var(--edge); border-radius: 18px; }
  .terms-toc ol { grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 24px; }
}
@media (max-width: 560px) {
  .terms-hero { padding: 48px 0 28px; }
  .terms-toc { padding: 18px 20px; }
  .terms-toc ol { grid-template-columns: minmax(0, 1fr); }
  .terms-toc a { padding-top: 3px; padding-bottom: 3px; }
  .terms-summary, .terms-section.fee { padding-left: 20px; padding-right: 20px; }
  .fee-split { grid-template-columns: minmax(0, 1fr); }
  .fee-split div + div { border-left: 0; border-top: 1px solid var(--line); }
  .fee-split div { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding: 12px 16px; }
  .fee-split dd { margin: 0; font-size: 20px; white-space: nowrap; }
}
`;
