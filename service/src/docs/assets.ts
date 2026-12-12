// The stylesheet and script of the /docs page (page.ts). They are served as
// files, /docs/style.css and /docs/script.js, because the page's content
// security policy allows no inline styles or scripts.

import { THEME_CSS } from '../web/shared.js';

export const DOCS_CSS = `${THEME_CSS}
html { scroll-padding-top: 1.5rem; }

.layout { display: grid; grid-template-columns: 15.5rem minmax(0, 1fr); }

.side {
  position: sticky;
  top: 0;
  height: 100vh;
  overflow-y: auto;
  padding: 2rem 1.25rem 2rem 1.5rem;
  border-right: 1px solid var(--line);
  font-size: 13.5px;
}
.brand { display: block; color: var(--text); font-weight: 600; margin-bottom: 1.5rem; }
.brand:hover { text-decoration: none; }
.token { display: grid; gap: 0.3rem; color: var(--faint); font-size: 12px; }
.token input { font-size: 12px; }
.hint { color: var(--faint); font-size: 12px; line-height: 1.5; margin: 0.4rem 0 0; }
.side ul { list-style: none; padding: 0; margin: 1.5rem 0; }
.side li a { display: block; padding: 0.18rem 0; color: var(--muted); }
.side li a:hover { color: var(--text); text-decoration: none; }
.side li.sub a { padding-left: 0.8rem; }
.side li.group {
  margin: 1.1rem 0 0.25rem;
  color: var(--faint);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.07em;
  text-transform: uppercase;
}
.spec { color: var(--faint); font-size: 12px; }

main { max-width: 47rem; padding: 3.5rem 3.5rem 8rem; }
h1 { font-size: 1.65rem; font-weight: 600; letter-spacing: -0.015em; margin: 0 0 1.25rem; }
h2 { font-size: 1.2rem; font-weight: 600; letter-spacing: -0.01em; margin: 2.75rem 0 0.75rem; }
h3 { font-size: 1.02rem; font-weight: 600; margin: 0 0 0.4rem; }
h4 {
  margin: 1.6rem 0 0.4rem;
  color: var(--faint);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.07em;
  text-transform: uppercase;
}
p { margin: 0.65rem 0; }
ul, ol { padding-left: 1.25rem; }
li { margin: 0.3rem 0; }
li::marker { color: var(--faint); }
strong { font-weight: 600; }

pre {
  background: var(--code);
  padding: 0.9rem 1.1rem;
  border-radius: 8px;
  overflow-x: auto;
  font-size: 13px;
  line-height: 1.55;
}
pre code { background: none; padding: 0; font-size: inherit; }

table { width: 100%; border-collapse: collapse; margin: 1rem 0; font-size: 13.5px; }
th, td { text-align: left; vertical-align: top; padding: 0.5rem 1rem 0.5rem 0; border-bottom: 1px solid var(--line); }
th { color: var(--faint); font-size: 11px; font-weight: 600; letter-spacing: 0.07em; text-transform: uppercase; }
td:first-child, :not(pre) > code { white-space: nowrap; }
code.words { white-space: normal; }
code.words > span { white-space: nowrap; }

.tag { margin-top: 4.5rem; padding-top: 0.5rem; border-top: 1px solid var(--line); }
.tag > h2 { margin-top: 2rem; }
.lead { color: var(--muted); }
.op { margin-top: 3.25rem; }
.op > p, .op > ul, .op > ol { color: var(--muted); }

.endpoint { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.6rem; margin: 0 0 0.9rem; }
.endpoint code { background: none; padding: 0; font-size: 13.5px; color: var(--text); }
.method { font: 600 11px var(--mono); letter-spacing: 0.04em; }
.method.get { color: var(--green); }
.method.post { color: var(--accent); }
.method.patch, .method.put { color: var(--amber); }
.method.delete { color: var(--red); }
.auth { color: var(--faint); font-size: 12.5px; margin-left: auto; }

.fields { margin: 0; }
.field { padding: 0.55rem 0; border-top: 1px solid var(--line); }
.field:first-child { border-top: 0; padding-top: 0.2rem; }
.field dt { font-size: 13.5px; }
.field dt code { background: none; padding: 0; font-size: 13px; font-weight: 600; color: var(--text); }
.type { margin-left: 0.6rem; color: var(--faint); font: 12px var(--mono); }
.flag { margin-left: 0.6rem; color: var(--amber); font-size: 11.5px; }
.field dd { margin: 0.1rem 0 0; color: var(--muted); font-size: 14px; }
.field dd:empty { display: none; }
.note { color: var(--faint); margin-left: 0.25rem; }
.field dd .fields, .field dd .variant { margin-top: 0.45rem; padding-left: 0.9rem; border-left: 1px solid var(--line); }
.variant-label { margin: 0.6rem 0 0.2rem; color: var(--faint); font-size: 12.5px; }

.responses { display: grid; gap: 0.2rem; }
.resp { display: flex; gap: 0.9rem; font-size: 14px; color: var(--muted); }
.status { flex: none; width: 2.6rem; font: 13px/1.65 var(--mono); }
.s2 { color: var(--green); }
.s4 { color: var(--amber); }
.s5 { color: var(--red); }
.sd { color: var(--faint); }

details { margin-top: 1rem; }
summary { display: inline-block; cursor: pointer; color: var(--muted); font-size: 13.5px; list-style: none; user-select: none; }
summary::-webkit-details-marker { display: none; }
summary::before { content: "›"; display: inline-block; width: 0.9em; color: var(--faint); transition: transform 0.15s; }
details[open] > summary::before { transform: rotate(90deg); }
summary:hover { color: var(--text); }
details.more > .fields, details.more > .variant { margin-top: 0.6rem; }

.try form { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.7rem; margin-top: 0.8rem; padding: 1rem 1.1rem; border: 1px solid var(--line); border-radius: 8px; }
.try label { display: grid; gap: 0.3rem; color: var(--faint); font-size: 12px; }
input, textarea {
  width: 100%;
  padding: 0.5rem 0.65rem;
  color: var(--text);
  background: var(--bg);
  border: 1px solid var(--line);
  border-radius: 6px;
  font: 13px/1.5 var(--mono);
}
textarea { resize: vertical; }
input:focus, textarea:focus { outline: none; border-color: var(--accent); }
button {
  justify-self: start;
  padding: 0.42rem 1.05rem;
  color: var(--bg);
  background: var(--text);
  border: 0;
  border-radius: 6px;
  font: 500 13px var(--sans);
  cursor: pointer;
}
button:disabled { opacity: 0.45; cursor: default; }
.result .line { margin: 0.2rem 0 0; color: var(--faint); font: 12.5px var(--mono); }
.result pre { margin: 0.5rem 0 0; max-height: 30rem; }

@media (max-width: 860px) {
  .layout { display: block; }
  .side { position: static; height: auto; border-right: 0; border-bottom: 1px solid var(--line); padding: 1.5rem 1.25rem; }
  .side ul, .spec { display: none; }
  main { padding: 2.25rem 1.25rem 5rem; }
  .auth { margin-left: 0; }
  td:first-child { white-space: normal; }
}
`;

export const DOCS_JS = `"use strict";
(() => {
  // Shared with the account pages (web/account/): signing in there signs in here, for this tab.
  const SESSION_KEY = "ndx-session";
  const token = document.getElementById("token");
  token.value = sessionStorage.getItem(SESSION_KEY) || "";
  const setToken = (value) => {
    token.value = value;
    sessionStorage.setItem(SESSION_KEY, value);
  };
  token.addEventListener("input", () => setToken(token.value.trim()));

  for (const form of document.querySelectorAll(".try form")) {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      send(form);
    });
  }

  // Ids in responses fill the matching empty inputs elsewhere on the page.
  const ID_INPUTS = { mach_: "id", key_: "keyId", req_: "requestId" };
  function remember(value) {
    if (typeof value !== "string") return;
    for (const [prefix, name] of Object.entries(ID_INPUTS)) {
      if (!value.startsWith(prefix)) continue;
      for (const input of document.querySelectorAll('.try input[name="' + name + '"]')) {
        if (!input.value) input.value = value;
      }
    }
  }
  function rememberAll(value) {
    if (Array.isArray(value)) value.slice(0, 1).forEach(rememberAll);
    else if (value && typeof value === "object") Object.values(value).forEach(rememberAll);
    else remember(value);
  }

  async function send(form) {
    const button = form.querySelector("button");
    const result = form.querySelector(".result");
    const line = result.querySelector(".line");
    const out = result.querySelector("code");
    const show = (text) => {
      result.hidden = false;
      line.textContent = text;
      out.textContent = "";
    };

    let path = form.dataset.path;
    const query = new URLSearchParams();
    for (const input of form.querySelectorAll("input[data-in]")) {
      const value = input.value.trim();
      if (!value) continue;
      if (input.dataset.in === "path") path = path.replace("{" + input.name + "}", encodeURIComponent(value));
      else query.set(input.name, value);
    }
    const missing = path.match(/\\{(\\w+)\\}/);
    if (missing) return show("Fill in " + missing[1] + ".");

    const headers = {};
    const credential = token.value.trim();
    if (form.dataset.auth === "yes" && credential) headers.authorization = "Bearer " + credential;
    let body;
    const textarea = form.querySelector("textarea");
    if (textarea && textarea.value.trim()) {
      try {
        JSON.parse(textarea.value);
      } catch (err) {
        return show("The body is not valid JSON: " + err.message);
      }
      body = textarea.value;
      headers["content-type"] = "application/json";
    }

    button.disabled = true;
    show("Sending…");
    const started = performance.now();
    try {
      const url = path + (query.toString() ? "?" + query : "");
      const res = await fetch(url, { method: form.dataset.method, headers, body });
      const parts = [res.status + " " + res.statusText, Math.round(performance.now() - started) + " ms"];
      for (const name of ["x-request-id", "x-ndexed-machine-id", "retry-after"]) {
        const value = res.headers.get(name);
        if (value) parts.push(name + ": " + value);
      }
      line.textContent = parts.join("  ·  ");
      remember(res.headers.get("x-request-id"));

      const type = res.headers.get("content-type") || "";
      if (type.startsWith("text/event-stream") && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          out.textContent += decoder.decode(value, { stream: true });
        }
        return;
      }
      const text = await res.text();
      if (!text) {
        out.textContent = "(no body)";
        return;
      }
      try {
        const json = JSON.parse(text);
        out.textContent = JSON.stringify(json, null, 2);
        if (res.ok) {
          rememberAll(json);
          if (json.session && json.session.token) {
            setToken(json.session.token);
            line.textContent += "  ·  token saved";
          }
        }
      } catch {
        out.textContent = text;
      }
    } catch (err) {
      line.textContent = "The request failed: " + err.message;
    } finally {
      button.disabled = false;
    }
  }
})();
`;
