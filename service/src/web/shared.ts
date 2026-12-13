// What the HTML pages (the docs at /docs, sign-up at /signup) have in common:
// the palette and base styles, and helpers for writing HTML.

/** Colours, fonts and base element styles. Light or dark follows the system. */
export const THEME_CSS = `
:root {
  color-scheme: light dark;
  --bg: #fbfbfa;
  --text: #2b2c30;
  --muted: #62656d;
  --faint: #8e9198;
  --line: #e8e8e5;
  --code: #f1f1ee;
  --accent: #3a63c8;
  --green: #2f7d57;
  --amber: #9a6212;
  --red: #b9382b;
  --sans: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif;
  --mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #161719;
    --text: #dadbde;
    --muted: #a0a3ab;
    --faint: #767982;
    --line: #2a2c30;
    --code: #1f2124;
    --accent: #93b2f5;
    --green: #74c79d;
    --amber: #dfb468;
    --red: #ef8f84;
  }
}
* { box-sizing: border-box; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font: 15px/1.65 var(--sans);
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; text-underline-offset: 2px; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 3px; }
code { font-family: var(--mono); font-size: 0.86em; background: var(--code); padding: 0.12em 0.36em; border-radius: 4px; }
`;

/** Escapes text for HTML content and attribute values. */
export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/**
 * Keeps the name "n-dexed" on one line wherever it falls in the text of some
 * HTML (the website's .nd class): a line may otherwise break at its hyphen,
 * leaving "n-" behind. Tags and their attributes are left alone.
 */
export function keepName(html: string): string {
  return html.replace(/(^|>)([^<]*)/g, (_, edge: string, text: string) => edge + text.replaceAll('n-dexed', '<span class="nd">n-dexed</span>'));
}

/** A short content hash, so browsers fetch an asset again when it changes. */
export function version(content: string): string {
  let h = 0;
  for (let i = 0; i < content.length; i++) h = (Math.imul(h, 31) + content.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
