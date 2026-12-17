// What the HTML pages (the docs at /docs, sign-up at /signup) have in common:
// the palette and base styles, the n-dexed mark and tab icon, the forms' trap
// field and token script, and helpers for writing HTML.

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
.mark-bg { fill: var(--accent); }
.mark-fg { fill: none; stroke: var(--bg); stroke-width: 2.4; stroke-linecap: round; }
.mark-dot { fill: var(--bg); }
.trap { position: absolute; left: -10000px; width: 1px; height: 1px; overflow: hidden; }
`;

/**
 * A field that people never see, in the forms that send email or create
 * accounts (sign-up, password reset, contact). Bots that fill in every field
 * fill it in, and the server then sends nothing (auth/forms.ts). Its name is
 * not one that browsers or password managers fill in, and its label speaks to
 * anyone who sees it all the same, such as without the stylesheet.
 */
export const TRAP_FIELD = `<div class="trap" aria-hidden="true"><label for="subject">Leave this field empty</label><input id="subject" name="subject" type="text" tabindex="-1" autocomplete="off"></div>`;

/**
 * Script for the pages with those forms. formCheck(form) gives what the
 * server checks with the form: the form token, which it gets when the page
 * opens (GET /v1/forms/token) and gives no sooner than the server takes it,
 * so a quick person waits a moment at most; and the trap field. It never
 * throws: without a token, the server's refusal says what to do.
 */
export const FORM_CHECK_JS = `
  const formToken = (() => {
    async function get() {
      try {
        const res = await fetch("/v1/forms/token", { cache: "no-store" });
        const body = await res.json();
        if (!res.ok || !body || typeof body.token !== "string") return null;
        return { token: body.token, at: Date.now(), wait: body.waitSeconds * 1000, ttl: body.expiresInSeconds * 1000 };
      } catch {
        return null;
      }
    }
    let pending = get();
    return async () => {
      let got = await pending;
      // None, as the server was out of reach, or about to run out: get another.
      if (!got || Date.now() - got.at > got.ttl - 60000) got = await (pending = get());
      if (!got) return "";
      const left = got.at + got.wait - Date.now();
      if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
      return got.token;
    };
  })();
  async function formCheck(form) {
    const trap = form.elements.namedItem("subject");
    return { formToken: await formToken(), trap: trap ? trap.value : "" };
  }
`;

/**
 * The n-dexed mark: an "n" on a rounded square, coloured by THEME_CSS so it
 * follows light and dark. It heads the website and the account pages.
 */
export const MARK = `<svg class="mark" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><rect class="mark-bg" width="24" height="24" rx="7"/><path class="mark-fg" d="M8 17v-5.5a4 4 0 0 1 8 0V17"/><circle class="mark-dot" cx="17.5" cy="6.5" r="1.6"/></svg>`;

/** The tab icon of every page: the mark, in the light theme's colours. */
export const FAVICON = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="7" fill="#3a63c8"/><path d="M8 17v-5.5a4 4 0 0 1 8 0V17" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/><circle cx="17.5" cy="6.5" r="1.6" fill="#fff"/></svg>`,
)}`;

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

/** A day of the month in words: "1st", "2nd", "23rd". */
export function ordinal(n: number): string {
  const suffix = n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th';
  return `${n}${suffix}`;
}
