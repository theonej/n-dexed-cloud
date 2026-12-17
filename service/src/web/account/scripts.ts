// The scripts of the account pages (pages.ts), one per page. Each is the
// shared code below followed by the page's own, inside one function, so
// nothing leaks between them and no page looks up another page's elements.
//
// The session token is kept in sessionStorage under SESSION_KEY: for this
// browser tab only, and read by the docs page's Try it as well. Logging out
// forgets it; sessions are signed tokens that expire on their own, and changing
// the password ends all of them.

import { CONVERSATION_MAX_MESSAGES } from '../../db/conversations.js';
import { MACHINE_NAME_MAX_LENGTH } from '../../machines/service.js';
import {
  PLAYGROUND_MAX_DOCUMENT_BYTES,
  PLAYGROUND_MAX_FILE_BYTES,
  PLAYGROUND_MAX_FILE_BYTES_PER_REQUEST,
  PLAYGROUND_MAX_FILES_PER_MESSAGE,
  PLAYGROUND_MAX_MESSAGE_LENGTH,
  PLAYGROUND_MAX_MESSAGES,
  PLAYGROUND_MAX_TOKENS,
} from '../../playground/playground.js';
import { TIERS, dollars } from '../../pricing/rates.js';
import { DOWNLOAD_HELPERS } from '../downloads/helpers.js';
import { FORM_CHECK_JS } from '../shared.js';
import type { PageName } from './pages.js';

export const SESSION_KEY = 'ndx-session';

const COMMON = `
  const SESSION_KEY = ${JSON.stringify(SESSION_KEY)};
  const $ = (id) => document.getElementById(id);

  const session = {
    get() {
      try {
        return sessionStorage.getItem(SESSION_KEY) || "";
      } catch {
        return "";
      }
    },
    set(token) {
      try {
        sessionStorage.setItem(SESSION_KEY, token);
        return true;
      } catch {
        return false;
      }
    },
    clear() {
      try {
        sessionStorage.removeItem(SESSION_KEY);
        sessionStorage.removeItem(SESSION_KEY + "-admin");
      } catch {
        // Nothing was stored.
      }
    },
    /**
     * Whether the account signed in on this tab administers the service, as
     * last seen. It only shows the Admin tab: the server decides who gets in.
     */
    admin(on) {
      try {
        if (on === undefined) return sessionStorage.getItem(SESSION_KEY + "-admin") === "1";
        if (on) sessionStorage.setItem(SESSION_KEY + "-admin", "1");
        else sessionStorage.removeItem(SESSION_KEY + "-admin");
      } catch {
        // Without storage there is no session either.
      }
      return Boolean(on);
    },
  };

  /** Storage can be turned off, and then this tab cannot stay signed in. */
  function canSignIn(alert) {
    try {
      sessionStorage.setItem(SESSION_KEY + "-check", "1");
      sessionStorage.removeItem(SESSION_KEY + "-check");
      return true;
    } catch {
      alert.textContent = "This browser blocks storage for this site, so it can't keep you signed in. Allow site data, then try again.";
      return false;
    }
  }

  /**
   * Calls the API. Never throws: status is 0 when the server could not be
   * reached, and error is the body's error object, or {}.
   */
  async function api(method, path, body, token) {
    const headers = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    if (token) headers.authorization = "Bearer " + token;
    try {
      const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      const data = await res.json().catch(() => null);
      return {
        status: res.status,
        ok: res.ok,
        body: data,
        error: (data && data.error) || {},
        retryAfter: Number(res.headers.get("retry-after")) || 0,
      };
    } catch {
      return { status: 0, ok: false, body: null, error: {}, retryAfter: 0 };
    }
  }

  /** How long a 429 or 503 asks to wait, in words. */
  function wait(r) {
    const minutes = Math.max(1, Math.ceil(r.retryAfter / 60));
    return minutes + (minutes === 1 ? " minute" : " minutes");
  }

  /** A sentence for a failure that has no better explanation on its page. */
  function trouble(r, what) {
    if (r.status === 0) return "Could not reach the server. Check your connection and try again.";
    if (r.status === 429) return "Too many attempts. Try again in " + wait(r) + ".";
    if (r.error.code === "email_unavailable") return "The email could not be sent. Try again in a minute.";
    if (r.error.code === "invalid_form_token") return "This page has expired. Reload it and try again.";
    if (r.error.code === "form_too_soon") return "Wait a few seconds, then try again.";
    if (r.status >= 500) return "Something went wrong on our side. Try again in a moment.";
    return what + ": " + (r.error.message || "status " + r.status) + ".";
  }

  function setError(input, message) {
    $(input.id + "-error").textContent = message;
    if (message) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  }
  function fail(input, message) {
    setError(input, message);
    input.focus();
  }
  /** Shows each [input, message]; true when there was any, after focusing the first. */
  function report(problems) {
    for (const [input, message] of problems) setError(input, message);
    if (problems.length) problems[0][0].focus();
    return problems.length > 0;
  }
  /** An error goes away as soon as its field is edited. */
  function clearOnInput(inputs) {
    for (const input of inputs) input.addEventListener("input", () => setError(input, ""));
  }

  function emailProblems(email) {
    if (!email.value) return [[email, "Enter your email address."]];
    if (email.validity.typeMismatch) return [[email, "Enter a valid email address, like name@example.com."]];
    return [];
  }

  /** Wires the Show button to the password fields it controls. */
  function showToggle(button, inputs) {
    button.addEventListener("click", () => {
      const show = inputs[0].type === "password";
      for (const input of inputs) input.type = show ? "text" : "password";
      button.textContent = show ? "Hide" : "Show";
      button.setAttribute("aria-pressed", String(show));
    });
  }

  /** Checks a new password and its confirmation; returns what is wrong, as for report(). */
  function newPassword(password, confirm) {
    const min = password.minLength;
    password.addEventListener("input", () => $("password-hint").classList.toggle("met", password.value.length >= min));
    return () => {
      if (password.value.length < min) return [[password, password.value ? "Use at least " + min + " characters." : "Choose a password."]];
      if (confirm.value !== password.value) return [[confirm, confirm.value ? "The passwords don't match." : "Enter the password again."]];
      return [];
    };
  }
  const passwordTooShort = (password) => "Use at least " + password.minLength + " characters.";

  /** Disables a button and says what it is doing; idle() puts it back. */
  function busy(button, label) {
    if (!button.dataset.label) button.dataset.label = button.textContent;
    button.disabled = true;
    button.textContent = label;
  }
  function idle(button) {
    button.disabled = false;
    if (button.dataset.label) button.textContent = button.dataset.label;
  }

  /**
   * The token of an emailed link, which follows "#". It is taken out of the
   * address bar at once, so it does not end up in bookmarks or shared screens;
   * the tab's history keeps it, so a reload still works.
   */
  function linkToken() {
    const fromHash = location.hash.slice(1);
    if (fromHash) {
      history.replaceState({ token: fromHash }, "", location.pathname + location.search);
      return fromHash;
    }
    const state = history.state;
    return state && typeof state.token === "string" ? state.token : "";
  }
  function forgetLinkToken() {
    history.replaceState(null, "", location.pathname + location.search);
  }
  // The Admin tab, for administrators (logging in and the account page note
  // who is one), opens a menu of their pages. The menu hangs from the bar
  // rather than from the tabs, which scroll sideways on narrow screens and
  // would cut it off, so it is placed below the button when it opens.
  const adminTab = document.querySelector(".nav .drop");
  if (adminTab) {
    if (session.admin()) adminTab.hidden = false;
    const button = adminTab.querySelector(".drop-button");
    const menu = adminTab.querySelector(".drop-menu");
    const bar = adminTab.closest("header");
    const place = () => {
      const b = button.getBoundingClientRect();
      const top = bar.getBoundingClientRect();
      const room = document.documentElement.clientWidth - menu.offsetWidth - 8;
      menu.style.top = Math.round(b.bottom - top.top + 6) + "px";
      menu.style.left = Math.round(Math.max(8, Math.min(b.left, room)) - top.left) + "px";
    };
    const show = (open) => {
      button.setAttribute("aria-expanded", String(open));
      menu.hidden = !open;
      if (open) place();
    };
    button.addEventListener("click", () => show(menu.hidden));
    adminTab.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || menu.hidden) return;
      show(false);
      button.focus();
    });
    // Tabbing past the menu closes it. A click elsewhere closes it too; a
    // click on one of its links can leave focus nowhere, so that is left to
    // the click.
    adminTab.addEventListener("focusout", (event) => {
      if (event.relatedTarget && !adminTab.contains(event.relatedTarget)) show(false);
    });
    document.addEventListener("click", (event) => {
      if (!adminTab.contains(event.target)) show(false);
    });
    adminTab.parentElement.addEventListener("scroll", () => show(false), { passive: true });
    addEventListener("resize", () => menu.hidden || place());
    // Back to a page kept in memory: closed, as it was left.
    addEventListener("pageshow", () => show(false));
  }
  // Where the bar's tabs do not all fit, they scroll: bring this page's into view.
  document.querySelector(".nav > a[aria-current], .nav .drop-button.current")?.scrollIntoView({ block: "nearest", inline: "nearest" });

  /** A link pasted into a tab already on its page changes only the hash, which loads nothing: start over. */
  function restartOnNewLink() {
    window.addEventListener("hashchange", () => location.reload());
  }
`;

const SIGNUP = `${FORM_CHECK_JS}
  const form = $("signup");
  const email = $("email");
  const password = $("password");
  const confirm = $("confirm");
  const submit = $("submit");
  const formError = $("form-error");
  const passwordProblems = newPassword(password, confirm);
  clearOnInput([email, password, confirm]);
  showToggle($("show"), [password, confirm]);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    formError.textContent = "";
    if (report(emailProblems(email).concat(passwordProblems())) || !canSignIn(formError)) return;

    busy(submit, "Creating account…");
    const r = await api("POST", "/v1/auth/signup", { email: email.value, password: password.value, ...(await formCheck(form)) });
    if (r.ok && r.body && r.body.session && session.set(r.body.session.token)) {
      location.assign("/account?welcome");
      return;
    }
    idle(submit);
    const message = r.error.message || "";
    if (r.error.code === "email_taken") return fail(email, "An account with this email already exists.");
    if (r.status === 400 && message.startsWith("email")) return fail(email, "Enter a valid email address, like name@example.com.");
    if (r.status === 400 && message.startsWith("password")) return fail(password, passwordTooShort(password));
    formError.textContent = r.status === 429
      ? "Too many sign-ups from this network. Try again in " + wait(r) + "."
      : trouble(r, "Sign-up failed");
  });
`;

const LOGIN = `
  const form = $("login");
  const email = $("email");
  const password = $("password");
  const submit = $("submit");
  const formError = $("form-error");
  clearOnInput([email, password]);
  showToggle($("show"), [password]);
  // A page of this site that sent the visitor here to log in, such as the download page.
  const next = new URLSearchParams(location.search).get("next");
  // The billing page, back from a checkout, keeps the payment it is waiting for.
  const back = /^\\/billing(\\?payment=pay_[0-9a-f]{20}(&cancelled=1)?)?$/;
  // The messages pages, opened from an email's link to a conversation.
  const conversation = /^\\/(messages|inbox)(\\?id=conv_[0-9a-f]{20})?$/;
  const destination =
    next === "/downloads" || next === "/earnings" || next === "/admin" || next === "/users" || next === "/emails" || next === "/customers" || back.test(next || "") || conversation.test(next || "")
      ? next
      : "/account";

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    formError.textContent = "";
    const problems = emailProblems(email);
    if (!password.value) problems.push([password, "Enter your password."]);
    if (report(problems) || !canSignIn(formError)) return;

    busy(submit, "Logging in…");
    const r = await api("POST", "/v1/auth/login", { email: email.value, password: password.value });
    if (r.ok && r.body && r.body.session && session.set(r.body.session.token)) {
      session.admin(r.body.account && r.body.account.admin === true);
      location.assign(destination);
      return;
    }
    idle(submit);
    if (r.status === 401) {
      formError.textContent = "Wrong email or password.";
      password.select();
      return password.focus();
    }
    if (r.status === 400 && (r.error.message || "").startsWith("email")) return fail(email, "Enter a valid email address, like name@example.com.");
    formError.textContent = trouble(r, "Login failed");
  });
`;

const ACCOUNT = `
  const token = session.get();
  if (!token) {
    location.replace("/login");
    return;
  }
  let account = null;
  let loading = null;

  const params = new URLSearchParams(location.search);
  if (params.has("welcome")) {
    $("title").textContent = "Welcome to n-dexed cloud";
    document.title = "Welcome · n-dexed cloud";
    history.replaceState(null, "", location.pathname);
  }
  $("base-url").textContent = location.origin + "/v1";

  function signOut() {
    session.clear();
    location.replace("/login");
  }
  $("logout").addEventListener("click", signOut);

  /** Fetches the account and shows it; one fetch at a time. */
  function load() {
    loading ??= (async () => {
      const r = await api("GET", "/v1/account", undefined, token);
      loading = null;
      if (r.status === 401) return signOut();
      if (r.ok && r.body) {
        account = r.body;
        if (session.admin() !== (account.admin === true)) {
          session.admin(account.admin === true);
          const tab = document.querySelector(".nav .drop");
          if (tab) tab.hidden = account.admin !== true;
        }
        return render();
      }
      // A failed refresh keeps showing what was loaded before.
      if (account) return;
      $("loading").hidden = true;
      $("load-error").textContent = trouble(r, "Could not load your account");
    })();
    return loading;
  }

  function render() {
    const verified = account.emailVerified;
    $("loading").hidden = true;
    $("load-error").textContent = "";
    $("main").hidden = false;
    $("who").textContent = account.email;

    $("pending").hidden = !account.pendingEmail;
    $("pending-to").textContent = account.pendingEmail || "";

    $("step-verify").classList.toggle("done", verified);
    $("verify-todo").hidden = verified;
    $("verify-done").hidden = !verified;
    $("verify-to").textContent = account.email;

    $("create-key").disabled = !verified;
    $("key-locked").hidden = verified;
  }

  // Opening the emailed link happens in another tab: look again on coming back.
  function refresh() {
    if (account && (!account.emailVerified || account.pendingEmail)) load();
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refresh();
  });
  window.addEventListener("focus", refresh);

  async function resend(button, status) {
    busy(button, "Sending…");
    status.textContent = "";
    const r = await api("POST", "/v1/account/verification-email", undefined, token);
    idle(button);
    if (r.status === 401) return signOut();
    if (r.ok && r.body) {
      status.textContent = "Sent to " + r.body.sentTo + ".";
      return;
    }
    if (r.error.code === "already_verified") {
      status.textContent = "Your address is already verified.";
      return load();
    }
    status.textContent = r.status === 429
      ? "Sent too many times. Try again in " + wait(r) + "."
      : trouble(r, "Could not send it");
  }
  $("resend").addEventListener("click", () => resend($("resend"), $("resend-status")));
  $("pending-resend").addEventListener("click", () => resend($("pending-resend"), $("pending-status")));

  $("create-key").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const error = $("key-error");
    busy(button, "Creating…");
    error.textContent = "";
    const r = await api("POST", "/v1/account/api-keys", { name: "default" }, token);
    if (r.status === 401) return signOut();
    if (!r.ok || !r.body || !r.body.key) {
      idle(button);
      if (r.error.code === "email_not_verified") {
        error.textContent = "Verify your email address first.";
        return load();
      }
      error.textContent = trouble(r, "Could not create a key") + (r.status === 400 ? " You can manage keys on the API keys page." : "");
      return;
    }
    $("key-value").textContent = r.body.key;
    $("key").hidden = false;
    button.hidden = true;
    $("step-key").classList.add("done");
    $("copy-key").focus();
  });

  // n-dexed: the latest version, for this computer unless another platform is chosen.
  async function loadDownloads() {
    const [r, preferred] = await Promise.all([api("GET", "/v1/downloads", undefined, token), detectPlatform()]);
    $("download-loading").hidden = true;
    if (r.status === 401) return signOut();
    const release = r.ok && r.body ? r.body.releases.find((x) => x.version === r.body.latest) : null;
    if (!release) {
      $("download-error").textContent = r.ok ? "No version has been published yet. Check back soon." : downloadTrouble(r);
      return;
    }
    const select = $("platform");
    fillPlatforms(select, release, preferred);
    // macOS and Linux install with the command, Windows with the downloaded file.
    const command = keepInstallCommand($("command"), token, (r) => {
      if (r.status === 401) return signOut();
      $("download-error").textContent = r.ok ? "" : downloadTrouble(r);
    });
    const describe = () => {
      const file = binaries(release).find((f) => f.platform === select.value);
      $("download-meta").textContent = file ? "Version " + release.version + " · " + formatSize(file.size) : "";
      const byCommand = installsByCommand(select.value);
      $("download-button").hidden = byCommand;
      $("command-box").hidden = !byCommand;
      $("download-error").textContent = "";
      if (byCommand) command.get();
    };
    select.addEventListener("change", describe);
    describe();
    $("download").hidden = false;

    $("copy-command").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      if (!(await command.get())) return;
      await copyText($("command"), button, $("command-status"), "Command");
      $("step-download").classList.add("done");
    });

    $("download-button").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      if (button.disabled) return;
      busy(button, "Starting…");
      $("download-error").textContent = "";
      const d = await download(token, { platform: select.value, version: release.version });
      if (d.status === 401) return signOut();
      if (!d.ok) {
        idle(button);
        $("download-error").textContent = downloadTrouble(d);
        return;
      }
      $("step-download").classList.add("done");
      setTimeout(() => idle(button), 1500);
    });
  }

  $("copy-key").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const value = $("key-value");
    try {
      await navigator.clipboard.writeText(value.textContent);
      button.textContent = "Copied";
      $("copy-status").textContent = "API key copied.";
    } catch {
      // No clipboard access: select the key so it can be copied by hand.
      const range = document.createRange();
      range.selectNodeContents(value);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      button.textContent = "Selected";
      $("copy-status").textContent = "API key selected. Copy it with your keyboard.";
    }
    setTimeout(() => (button.textContent = "Copy"), 2000);
  });

  load();
  loadDownloads();
`;

const EARNINGS = `
  const token = session.get();
  if (!token) {
    location.replace("/login?next=/earnings");
    return;
  }
  function signOut() {
    session.clear();
    location.replace("/login");
  }
  $("logout").addEventListener("click", signOut);

  let data = null;
  let payouts = null;
  let verified = true;
  let selected = "";
  let loadedAt = 0;

  // Amounts arrive as exact decimal strings, and are shown without float arithmetic.
  const group = (digits) => digits.replace(/\\B(?=(\\d{3})+(?!\\d))/g, ",");
  /** Decimals an amount needs: its own, without trailing zeros, and at least 2. */
  const places = (amount) => Math.max(2, (String(amount).split(".")[1] || "").replace(/0+$/, "").length);
  /** "$1,234.56"; with places given, exactly that many decimals (amounts have at least as many). */
  function money(amount, decimals) {
    const [whole, fraction = ""] = String(amount).split(".");
    const n = decimals ?? places(amount);
    return "$" + group(whole) + "." + fraction.padEnd(n, "0").slice(0, n);
  }
  const count = (n) => group(String(n));
  const tokens = (n) => count(n) + (n === 1 ? " token" : " tokens");
  /** "December 2026", or with a style, the month alone: "Dec" (short), "D" (narrow). */
  function monthName(m, style) {
    const date = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1));
    const options = style ? { month: style, timeZone: "UTC" } : { month: "long", year: "numeric", timeZone: "UTC" };
    return date.toLocaleDateString("en-US", options);
  }
  /** "January 1, 2027" for a UTC day, "2027-01-01". */
  const longDay = (period) => new Date(period + "T00:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  /** "Dec 12, 2026" for a moment, in the reader's time zone. */
  const shortDay = (iso) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  /** "1st", "2nd", "23rd". */
  const ordinal = (n) => n + (n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th");
  const thisMonth = () => new Date().toISOString().slice(0, 7);
  const safeUrl = (url) => typeof url === "string" && /^https:\\/\\//.test(url);
  function make(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  async function load() {
    const [r, p, a] = await Promise.all([
      api("GET", "/v1/earnings", undefined, token),
      api("GET", "/v1/payouts", undefined, token),
      api("GET", "/v1/account", undefined, token),
    ]);
    if (r.status === 401 || p.status === 401) return signOut();
    if (!r.ok || !r.body) {
      // A failed refresh keeps showing what was loaded before.
      if (data) return;
      $("loading").hidden = true;
      $("load-error").textContent = trouble(r, "Could not load your earnings");
      return;
    }
    data = r.body;
    if (a.ok && a.body) verified = a.body.emailVerified;
    loadedAt = Date.now();
    const months = data.months.map((m) => m.month);
    if (!months.includes(selected)) selected = months[months.length - 1];
    $("loading").hidden = true;
    $("load-error").textContent = "";
    $("main").hidden = false;
    render();
    if (p.ok && p.body) {
      payouts = p.body;
      $("payout-error").textContent = "";
      renderPayouts();
    } else if (!payouts) {
      $("payouts-on").hidden = false;
      $("payout-error").textContent = trouble(p, "Could not load your payouts");
    }
  }

  function render() {
    const months = data.months;
    const last = months[months.length - 1];
    const before = months[months.length - 2];
    $("this-month").textContent = money(last.earnings);
    $("this-month-tokens").textContent = served(last);
    $("last-month").textContent = before ? money(before.earnings) : "–";
    $("last-month-tokens").textContent = before ? served(before) : "";
    $("year").textContent = money(data.totals.earnings);
    $("year-tokens").textContent = served(data.totals);
    renderChart();
    renderMonth();
  }
  const served = (x) => count(x.requests) + (x.requests === 1 ? " request" : " requests") + " served";

  // ---- payouts ----

  /** The setup's state, as a word and the class of its dot, and what it means. */
  const SETUP = {
    not_started: ["Not set up", "off", "Set up payouts with Stripe to be paid what your machines earn. Stripe asks for your identity, tax and bank details; n-dexed never sees them. Payouts are for people and businesses in the United States."],
    needs_information: ["Needs information", "wait", "Stripe needs more information before it can pay you."],
    pending: ["Checking", "busy", "Stripe is checking your details. Come back later to see whether it's done."],
    active: ["Ready", "ok", "Payouts are set up. Stripe pays what you're paid into your bank account."],
    restricted: ["Restricted", "bad", "Stripe isn't letting your account receive payouts right now. Continue on Stripe to see why."],
    unknown: ["Unknown", "off", "Stripe couldn't be reached just now, so where your setup stands isn't known. Try again in a minute."],
  };
  const PAYOUT_STATUSES = { pending: ["On its way", "busy"], paid: ["Paid", "ok"], failed: ["Failed", "bad"] };

  function renderPayouts() {
    const p = payouts;
    renderPayoutRows(p.payouts);
    // Turned off after payouts were made: they aren't "not yet".
    $("payouts-off").hidden = p.enabled || p.payouts.length > 0;
    $("payouts-paused").hidden = p.enabled || p.payouts.length === 0;
    $("payouts-on").hidden = !p.enabled;
    $("payout-state").hidden = !p.enabled;
    if (!p.enabled) return;
    const status = p.setup.status;
    const [label, kind, text] = SETUP[status] || [status, "off", ""];
    $("payout-state").className = "state " + kind;
    $("payout-state").textContent = label;
    $("payout-text").textContent =
      status === "active" && p.setup.actionRequired ? "Payouts are set up, but Stripe asks for more information. Give it soon, so payouts don't stop." : text;

    const b = p.balance;
    const s = p.schedule;
    $("available").textContent = money(b.available);
    $("held-label").textContent = "Held, under " + s.holdDays + (s.holdDays === 1 ? " day old" : " days old");
    $("held").textContent = money(b.held);
    $("paid-out").textContent = money(b.paidOut) + (b.inProgressMicros > 0 ? " (" + money(b.inProgress) + " on its way)" : "");
    $("next-payout").textContent = longDay(s.nextDate);
    $("payout-rules").textContent =
      "Payouts are made on the " + ordinal(s.day) + " of each month (UTC), of earnings at least " + s.holdDays +
      (s.holdDays === 1 ? " day" : " days") + " old, once they add up to " + money(s.minimum) +
      ". Less waits for a later month. Payouts are rounded down to the cent; the rest waits too.";

    const setup = $("payout-setup");
    const needsStripe = status !== "active" && status !== "unknown" && status !== "pending";
    setup.textContent = status === "not_started" ? "Set up payouts" : "Continue on Stripe";
    setup.hidden = !(needsStripe || p.setup.actionRequired) || !verified;
    $("payout-locked").hidden = verified || !(needsStripe || p.setup.actionRequired);
    $("payout-dashboard").hidden = !["active", "pending", "restricted"].includes(status);
  }

  function renderPayoutRows(list) {
    const rows = list.map((p) => {
      const row = make("tr");
      const when = make("th", "", shortDay(p.paidAt || p.createdAt));
      when.scope = "row";
      const [label, kind] = PAYOUT_STATUSES[p.status] || [p.status, "off"];
      const status = make("td");
      status.append(make("span", "state " + kind, label));
      if (p.status === "failed") status.append(" ", make("span", "cell-sub", payouts.enabled ? "Paid with a later payout" : "Still owed"));
      row.append(when, make("td", "opt", longDay(p.through)), status, make("td", "num", money(p.amount)));
      return row;
    });
    $("payout-rows").replaceChildren(...rows);
    $("payouts-table").hidden = rows.length === 0;
  }

  /** Asks for a link to Stripe's pages and goes there: null when leaving, or else what went wrong ("" when the page shows it). */
  async function toStripe(which, button) {
    $("payout-error").textContent = "";
    if (button) busy(button, "Opening Stripe…");
    const r = await api("POST", "/v1/payouts/" + which, undefined, token);
    if (r.ok && r.body && safeUrl(r.body.url)) {
      location.assign(r.body.url);
      return null;
    }
    if (button) idle(button);
    if (r.status === 401) {
      signOut();
      return null;
    }
    if (r.error.code === "email_not_verified") {
      verified = false;
      if (payouts) renderPayouts();
      return "";
    }
    if (r.error.code === "payouts_unavailable" && payouts && payouts.enabled) return "Stripe couldn't be reached. Try again in a minute.";
    if (r.error.code === "stripe_refused" || r.error.code === "payouts_not_set_up") return r.error.message;
    return trouble(r, "Could not open Stripe");
  }
  for (const [id, which] of [["payout-setup", "onboarding"], ["payout-dashboard", "dashboard"]]) {
    $(id).addEventListener("click", async (event) => {
      const button = event.currentTarget;
      if (button.disabled) return;
      const problem = await toStripe(which, button);
      if (problem) $("payout-error").textContent = problem;
    });
  }

  /** Says how a visit to Stripe went, above the figures. */
  function notice(text) {
    $("return-text").textContent = text;
    $("return").hidden = !text;
  }

  // Back from Stripe: ?payouts=return after onboarding; refresh or dashboard
  // when a link had expired, which asks for a new one and goes back.
  const back = new URLSearchParams(location.search).get("payouts");
  if (back) history.replaceState(null, "", location.pathname);

  // ---- chart ----

  /** A round step for about four gridlines up to max dollars. */
  function niceStep(max) {
    if (!(max > 0)) return 0.25;
    const rough = max / 4;
    const power = Math.pow(10, Math.floor(Math.log10(rough)));
    const step = [1, 2, 2.5, 5, 10].map((f) => f * power).find((s) => s >= rough);
    return Math.max(step, 0.01);
  }
  const axisMoney = (v) =>
    v >= 10000
      ? "$" + new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v)
      : "$" + v.toLocaleString("en-US", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });

  function renderChart() {
    const months = data.months;
    // Bar heights are a picture of the amounts; the numbers shown stay exact strings.
    const values = months.map((m) => Number(m.earnings));
    const step = niceStep(Math.max(...values));
    const top = Math.max(step, Math.ceil(Math.max(...values) / step - 1e-9) * step);

    const ticks = $("ticks");
    ticks.replaceChildren();
    for (let v = 0; v <= top + step / 2; v += step) {
      const line = document.createElement("div");
      line.className = "tick";
      line.style.bottom = (v / top) * 100 + "%";
      const label = document.createElement("span");
      label.textContent = axisMoney(Math.round(v * 100) / 100);
      line.append(label);
      ticks.append(line);
    }

    const columns = $("columns");
    columns.replaceChildren();
    months.forEach((m, i) => {
      const col = document.createElement("button");
      col.type = "button";
      col.className = "col";
      col.dataset.month = m.month;
      col.setAttribute("aria-label", monthName(m.month) + ": " + money(m.earnings) + ", " + served(m));
      // The selected month's amount, over its bar.
      const cap = document.createElement("span");
      cap.className = "cap";
      cap.textContent = money(m.earnings);
      const bar = document.createElement("span");
      bar.className = "bar";
      bar.style.height = (values[i] / top) * 100 + "%";
      const label = document.createElement("span");
      label.className = "col-label";
      const short = document.createElement("span");
      short.className = "m3";
      short.textContent = monthName(m.month, "short");
      const initial = document.createElement("span");
      initial.className = "m1";
      initial.textContent = monthName(m.month, "narrow");
      label.append(short, initial);
      col.append(cap, bar, label);

      col.addEventListener("click", () => select(m.month));
      col.addEventListener("pointerenter", () => showTip(col, m));
      col.addEventListener("pointerleave", hideTip);
      col.addEventListener("focus", () => showTip(col, m));
      col.addEventListener("blur", hideTip);
      columns.append(col);
    });
    markSelected();
  }

  /** The selected month's column is pressed, and is the one the Tab key reaches. */
  function markSelected() {
    for (const col of $("columns").children) {
      const on = col.dataset.month === selected;
      col.setAttribute("aria-pressed", String(on));
      col.tabIndex = on ? 0 : -1;
    }
  }

  // Left and right arrows move between months, as in one control.
  $("columns").addEventListener("keydown", (event) => {
    const months = data.months.map((m) => m.month);
    const i = months.indexOf(selected);
    const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: months.length - 1 }[event.key];
    if (next === undefined || !months[next]) return;
    event.preventDefault();
    select(months[next]);
    $("columns").children[next].focus();
  });

  function select(month) {
    selected = month;
    markSelected();
    renderMonth();
  }

  function showTip(col, m) {
    const tip = $("tip");
    const value = document.createElement("strong");
    value.textContent = money(m.earnings);
    const detail = document.createElement("span");
    detail.textContent = monthName(m.month) + " · " + served(m);
    tip.replaceChildren(value, detail);
    tip.hidden = false;
    const chart = $("chart");
    const bar = col.querySelector(".bar");
    const center = col.offsetLeft + col.offsetWidth / 2;
    const half = tip.offsetWidth / 2;
    tip.style.left = Math.min(Math.max(center, half), chart.clientWidth - half) + "px";
    tip.style.bottom = bar.offsetHeight + 10 + "px";
  }
  function hideTip() {
    $("tip").hidden = true;
  }

  function renderMonth() {
    const m = data.months.find((x) => x.month === selected);
    $("month-title").textContent = monthName(m.month);
    $("month-note").textContent = m.month === thisMonth() ? "So far this month" : "";
    const rows = $("rows");
    rows.replaceChildren();
    // One number of decimals for each column, so the amounts line up.
    const earned = Math.max(places(m.earnings), ...m.machines.map((x) => places(x.earnings)));
    const charged = Math.max(places(m.charged), ...m.machines.map((x) => places(x.charged)));
    for (const machine of m.machines) {
      const row = document.createElement("tr");
      const name = document.createElement("th");
      name.scope = "row";
      name.textContent = machine.name;
      if (machine.status === "deleted") {
        const tag = document.createElement("span");
        tag.className = "tag";
        tag.textContent = "deleted";
        name.append(" ", tag);
      }
      row.append(
        name,
        cell(count(machine.requests), "num opt"),
        cell(count(machine.tokens), "num opt"),
        cell(money(machine.charged, charged), "num opt"),
        cell(money(machine.earnings, earned), "num"),
      );
      rows.append(row);
    }
    $("total-requests").textContent = count(m.requests);
    $("total-tokens").textContent = count(m.tokens);
    $("total-charged").textContent = money(m.charged, charged);
    $("total-earned").textContent = money(m.earnings, earned);

    const empty = m.machines.length === 0;
    $("month-table").hidden = empty;
    $("no-machines").hidden = !empty;
    if (empty) {
      const ever = data.months.some((x) => x.machines.length > 0);
      $("no-machines").textContent = ever
        ? "No machines were connected this month."
        : "No machines yet. Connect one from your account page, and turn on its switch on the Machines page to serve other members.";
    }
  }

  function cell(text, className) {
    const td = document.createElement("td");
    td.className = className;
    td.textContent = text;
    return td;
  }

  // Coming back to the tab after a while: fetch the figures again.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && data && Date.now() - loadedAt > 60000) load();
  });

  if (back === "refresh" || back === "dashboard") {
    // A Stripe link expired: make a new one and go back to Stripe.
    notice("Taking you back to Stripe…");
    toStripe(back === "refresh" ? "onboarding" : "dashboard").then((problem) => {
      if (problem === null) return;
      notice(problem ? "Stripe couldn't be opened again. " + problem : "");
      load();
    });
  } else {
    if (back === "return") notice("Welcome back. If Stripe is still checking your details, this page shows it.");
    load();
  }
`;

const BILLING = `
  const token = session.get();
  if (!token) {
    location.replace("/login?next=" + encodeURIComponent(location.pathname + location.search));
    return;
  }
  function signOut() {
    session.clear();
    location.replace("/login");
  }
  $("logout").addEventListener("click", signOut);

  const PAYMENT_ID = /^pay_[0-9a-f]{20}$/;
  /** After a checkout, how often and for how long to ask whether the payment came through. */
  const POLL_MS = 3000;
  const POLL_FOR_MS = 120000;
  const METHODS = { card: "Card", bitcoin: "Bitcoin" };
  const STATUSES = {
    pending: ["Awaiting payment", "wait"],
    processing: ["Confirming", "busy"],
    paid: ["Paid", "ok"],
    expired: ["Expired", "off"],
    failed: ["Failed", "bad"],
  };

  const form = $("add");
  const other = $("other");
  const buttons = [$("pay-card"), $("pay-bitcoin")];
  const payments = $("payments");
  let billing = null;
  let verified = true;
  let loadedAt = 0;
  let cursor = null;

  // Amounts arrive in micros (millionths of a dollar), and are shown exactly.
  const places = (micros) => Math.max(2, String(Math.abs(micros) % 1000000).padStart(6, "0").replace(/0+$/, "").length);
  /** "$25.00", "$0.000112", "−$0.50"; with decimals given, exactly that many (amounts have at most as many). */
  function money(micros, decimals) {
    const abs = Math.abs(micros);
    const n = decimals ?? places(micros);
    const fraction = String(abs % 1000000).padStart(6, "0").slice(0, n);
    return (micros < 0 ? "\\u2212" : "") + "$" + group(String(Math.floor(abs / 1000000))) + "." + fraction;
  }
  const tokens = (n) => count(n) + (n === 1 ? " token" : " tokens");
  /** "Sat, Dec 12" for a UTC day, "2026-12-12". */
  const utcDay = (period) =>
    new Date(period + "T00:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  const safeUrl = (url) => typeof url === "string" && /^https?:\\/\\//.test(url);
  const cell = (text, className) => make("td", className, text);

  /** The balance, the payment methods, and the past 30 days of network requests. */
  async function load() {
    const [b, a, u] = await Promise.all([
      api("GET", "/v1/billing", undefined, token),
      api("GET", "/v1/account", undefined, token),
      api("GET", "/v1/usage", undefined, token),
    ]);
    if (b.status === 401 || a.status === 401) return signOut();
    if (!b.ok || !b.body) {
      // A failed refresh keeps showing what was loaded before.
      if (billing) return;
      $("loading").hidden = true;
      $("load-error").textContent = trouble(b, "Could not load your balance");
      return;
    }
    billing = b.body;
    if (a.ok && a.body) verified = a.body.emailVerified;
    loadedAt = Date.now();
    $("loading").hidden = true;
    $("load-error").textContent = "";
    $("main").hidden = false;
    renderBalance();
    renderAdd();
    if (u.ok && u.body) renderSpending(u.body);
  }

  function renderBalance() {
    const micros = billing.balanceMicros;
    $("balance").textContent = money(micros);
    $("balance-sub").textContent =
      micros > 0 ? "For requests to the network" : micros < 0 ? "Below zero: add credit to use the network" : "Add credit to use the network";
  }

  function renderAdd() {
    const m = billing.methods;
    const any = m.card || m.bitcoin;
    form.hidden = !any || !verified;
    $("add-locked").hidden = !any || verified;
    $("add-unavailable").hidden = any;
    $("pay-card").hidden = !m.card;
    $("pay-bitcoin").hidden = !m.bitcoin;
    $("pay-bitcoin").className = m.card ? "secondary" : "primary";
    $("pay-hint").textContent =
      m.card && m.bitcoin
        ? "You finish paying on Stripe's page for a card, or BTCPay Server's for Bitcoin, then come back here."
        : m.card
          ? "You finish paying on Stripe's page, then come back here."
          : "You finish paying on BTCPay Server's page, then come back here.";
  }

  function renderSpending(usage) {
    const t = usage.totals;
    $("spent").textContent = money(t.costMicros);
    $("spent-sub").textContent = tokens(t.networkTokens);
    $("requests").textContent = count(t.networkRequests);
    $("requests-sub").textContent = t.networkRequests ? "Served by other members' machines" : "None yet";
    const days = usage.daily.filter((d) => d.networkRequests > 0).sort((x, y) => (x.period < y.period ? 1 : -1));
    // One number of decimals for the whole column, so the amounts line up.
    const decimals = Math.max(2, ...days.map((d) => places(d.costMicros)));
    const rows = days.map((d) => {
      const row = make("tr");
      const when = make("th", "", utcDay(d.period));
      when.scope = "row";
      row.append(when, cell(count(d.networkRequests), "num"), cell(count(d.networkTokens), "num opt"), cell(money(d.costMicros, decimals), "num"));
      return row;
    });
    $("spending").replaceChildren(...rows);
    $("spending-table").hidden = days.length === 0;
    $("no-spending").hidden = days.length > 0;
  }

  function paymentRow(p) {
    const row = make("tr");
    row.dataset.id = p.id;
    const when = make("th");
    when.scope = "row";
    when.append(time(p.createdAt, day(p.createdAt)));
    const [label, kind] = STATUSES[p.status] || [p.status, "off"];
    const status = make("td");
    status.append(make("span", "state " + kind, label));
    if (p.status === "pending" && safeUrl(p.checkoutUrl)) {
      const a = link(p.checkoutUrl, "Finish paying");
      a.className = "finish";
      status.append(" ", a);
    }
    row.append(when, cell(METHODS[p.method] || p.method), status, cell(money(p.amountMicros), "num"));
    return row;
  }

  function showPaymentsState() {
    const none = payments.children.length === 0;
    $("payments-table").hidden = none;
    $("no-payments").hidden = !none;
    $("more-payments").hidden = !cursor;
  }

  /** The newest payments, or with more, the next page of older ones. */
  async function loadPayments(more) {
    const query = more && cursor ? "&cursor=" + encodeURIComponent(cursor) : "";
    const r = await api("GET", "/v1/billing/payments?limit=20" + query, undefined, token);
    if (r.status === 401) return signOut();
    if (!r.ok || !r.body) {
      $("payments-error").textContent = trouble(r, "Could not load your payments");
      return;
    }
    $("payments-error").textContent = "";
    const rows = r.body.data.map(paymentRow);
    if (more) payments.append(...rows);
    else payments.replaceChildren(...rows);
    cursor = r.body.nextCursor;
    showPaymentsState();
    return rows.length;
  }

  /** Shows a payment's latest state in the list. */
  function showPayment(p) {
    const row = paymentRow(p);
    const old = [...payments.children].find((r) => r.dataset.id === p.id);
    if (old) old.replaceWith(row);
    else payments.prepend(row);
    showPaymentsState();
  }

  $("more-payments").addEventListener("click", async () => {
    const button = $("more-payments");
    if (button.disabled) return;
    busy(button, "Loading…");
    const added = await loadPayments(true);
    idle(button);
    if (added !== undefined) $("payments-status").textContent = added + (added === 1 ? " older payment shown." : " older payments shown.");
  });

  // Choosing Other asks for an amount.
  form.addEventListener("change", (event) => {
    if (event.target.name !== "amount") return;
    const isOther = event.target.value === "other";
    $("other-field").hidden = !isOther;
    setError(other, "");
    if (isOther) other.focus();
  });
  clearOnInput([other]);

  /** The chosen amount in whole dollars, or null after showing what is wrong with it. */
  function chosenAmount() {
    const picked = form.querySelector('input[name="amount"]:checked');
    if (!picked) return null;
    if (picked.value !== "other") return Number(picked.value);
    const min = Number(other.min);
    const max = Number(other.max);
    const value = other.value.trim();
    const n = Number(value);
    let problem = "";
    if (!value) problem = "Enter an amount.";
    else if (!Number.isInteger(n)) problem = "Use whole dollars, like 20.";
    else if (n < min) problem = "The smallest payment is $" + min + ".";
    else if (n > max) problem = "The largest payment is $" + count(max) + ".";
    if (!problem) return n;
    fail(other, problem);
    return null;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (buttons.some((b) => b.disabled)) return;
    // Enter in the amount field submits with the first button, which may be hidden.
    let button = event.submitter;
    if (!button || button.hidden || !buttons.includes(button)) button = buttons.find((b) => !b.hidden);
    if (!button) return;
    $("add-error").textContent = "";
    const amount = chosenAmount();
    if (amount === null) return;
    const method = button.value;
    for (const b of buttons) b.disabled = true;
    busy(button, "Opening checkout…");
    const r = await api("POST", "/v1/billing/checkout", { method, amount }, token);
    if (r.ok && r.body && safeUrl(r.body.url)) {
      // The checkout is the provider's page; it sends the payer back here.
      location.assign(r.body.url);
      return;
    }
    for (const b of buttons) idle(b);
    if (r.status === 401) return signOut();
    if (r.error.code === "email_not_verified") {
      verified = false;
      return renderAdd();
    }
    if (r.error.code === "payments_unavailable") {
      $("add-error").textContent = (method === "card" ? "Card" : "Bitcoin") + " payments aren't available right now. Try again in a few minutes.";
      return;
    }
    if (r.status === 400 && !$("other-field").hidden) return fail(other, (r.error.message || "Check the amount") + ".");
    $("add-error").textContent = trouble(r, "Could not start the payment");
  });

  /** Says how a checkout went, above the balance; done is for good news. */
  function notice(text, done) {
    $("return-text").textContent = text;
    $("return").className = done ? "notice ok" : "notice";
    $("return").hidden = !text;
  }
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  /** Back from a checkout: asks after the payment until it settles, for a while. */
  async function follow(id) {
    notice("Checking your payment…");
    const until = Date.now() + POLL_FOR_MS;
    for (;;) {
      const r = await api("GET", "/v1/billing/payments/" + encodeURIComponent(id), undefined, token);
      if (r.status === 401) return signOut();
      if (r.status === 404) return notice("That payment isn't in your account.");
      const late = Date.now() >= until;
      if (r.ok && r.body) {
        const p = r.body;
        showPayment(p);
        if (p.status === "paid") {
          notice("Thank you: " + money(p.amountMicros) + " was added to your credit.", true);
          return load();
        }
        if (p.status === "expired" || p.status === "failed") return notice("The payment didn't go through, so no credit was added.");
        if (p.status === "processing") {
          if (late) return notice("Your payment is still being confirmed. Your credit goes up as soon as it is: look again later.");
          notice(
            p.method === "bitcoin"
              ? "Your payment arrived and is waiting for confirmation on the Bitcoin network, which can take a while. Your credit goes up once it's confirmed."
              : "Your payment is being confirmed. Your credit goes up once it is.",
          );
        } else {
          if (late) return notice("The payment hasn't come through yet. If you finished paying, it shows here as soon as it does.");
          notice("Waiting for your payment to come through…");
        }
      } else if (late) {
        return notice(trouble(r, "Could not check your payment"));
      }
      await pause(POLL_MS);
    }
  }

  // The checkout sends the payer back with the payment's id, and says when they left it.
  const params = new URLSearchParams(location.search);
  const returned = params.get("payment") || "";
  const cancelled = params.get("cancelled") === "1";
  if (params.has("payment") || params.has("cancelled")) history.replaceState(null, "", location.pathname);

  // Coming back to the tab after a while, or with the Back button from a checkout: look again.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && billing && Date.now() - loadedAt > 60000) {
      load();
      loadPayments(false);
    }
  });
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    for (const b of buttons) idle(b);
    load();
    loadPayments(false);
  });

  (async () => {
    await load();
    if (!billing) return;
    await loadPayments(false);
    if (cancelled) notice("You left the checkout without paying, so nothing was charged.");
    else if (PAYMENT_ID.test(returned)) follow(returned);
  })();
`;

const VERIFY_EMAIL = `
  const token = linkToken();
  restartOnNewLink();
  const signedIn = Boolean(session.get());
  const title = $("title");
  const message = $("message");
  const retry = $("retry");
  const next = $("continue");
  next.href = signedIn ? "/account" : "/login";
  next.textContent = signedIn ? "Continue to your account" : "Log in";

  function show(heading, text, canRetry) {
    title.textContent = heading;
    message.textContent = text;
    retry.hidden = !canRetry;
    $("next").hidden = false;
    document.title = heading + " · n-dexed cloud";
    title.focus();
  }
  const verified = (email) => {
    forgetLinkToken();
    show("Email verified", email + " is verified. You're all set.", false);
  };

  async function verify() {
    const r = await api("POST", "/v1/auth/verify-email", { token });
    if (r.ok && r.body) return verified(r.body.account.email);
    if (r.status === 400) {
      // Opened a second time, or the first try's answer was lost: if this tab
      // is signed in, the account says whether the address is verified.
      if (signedIn) {
        const a = await api("GET", "/v1/account", undefined, session.get());
        if (a.ok && a.body && a.body.emailVerified && !a.body.pendingEmail) return verified(a.body.email);
      }
      forgetLinkToken();
      return show(
        "This link no longer works",
        "Verification links work once and expire after a while. " +
          (signedIn ? "Ask for a new one from your account." : "Log in to ask for a new one."),
        false,
      );
    }
    if (r.error.code === "email_taken") {
      forgetLinkToken();
      return show("This address is taken", "Another account started using this address first, so your account keeps its current one.", false);
    }
    show("Your email is not verified yet", trouble(r, "Verification failed"), true);
  }

  retry.addEventListener("click", () => {
    busy(retry, "Trying again…");
    verify().finally(() => idle(retry));
  });

  if (token) verify();
  else show("This link is incomplete", "Open the link from the email again. If you copied it, make sure you copied all of it.", false);
`;

// Unsubscribes as it opens: opening the link is the one click. Fetching the
// link, as mail scanners do, unsubscribes nobody, since this script sends the
// request. The button undoes it, and then does it again.
const UNSUBSCRIBE = `
  const token = linkToken();
  restartOnNewLink();
  const title = $("title");
  const message = $("message");
  const toggle = $("toggle");
  let action = null;

  /** Shows the outcome, with the button for what can be done next (null: none). */
  function show(heading, text, next) {
    title.textContent = heading;
    message.textContent = text;
    action = next && next.run;
    toggle.hidden = !next;
    delete toggle.dataset.label;
    if (next) toggle.textContent = next.label;
    $("next").hidden = false;
    document.title = heading + " · n-dexed cloud";
    title.focus();
  }

  const subscribe = { label: "Subscribe again", run: () => change("/v1/email/resubscribe") };
  const unsubscribe = { label: "Unsubscribe", run: () => change("/v1/email/unsubscribe") };

  async function change(path) {
    const r = await api("POST", path, { token });
    if (r.ok && r.body) {
      if (r.body.subscribed) return show("You're subscribed again", r.body.email + " gets emails like the welcome email again.", unsubscribe);
      return show(
        "You're unsubscribed",
        r.body.email + " won't get emails like the welcome email anymore. " +
          "Emails about your account, such as password resets and answers to your messages, still come.",
        subscribe,
      );
    }
    if (r.status === 400) {
      forgetLinkToken();
      return show(
        "This link doesn't work",
        "Open the link from the email again. If you copied it, make sure you copied all of it. If the account was deleted, it gets no more emails.",
        null,
      );
    }
    show("Something went wrong", trouble(r, "Your emails could not be changed"), { label: "Try again", run: () => change(path) });
  }

  toggle.addEventListener("click", () => {
    if (!action) return;
    busy(toggle, "One moment…");
    action().finally(() => idle(toggle));
  });

  if (token) change("/v1/email/unsubscribe");
  else show("This link is incomplete", "Open the link from the email again. If you copied it, make sure you copied all of it.", null);
`;

const RESET_PASSWORD = `
  const token = linkToken();
  restartOnNewLink();

  function only(section) {
    for (const id of ["request", "sent", "choose", "invalid"]) $(id).hidden = id !== section;
  }

  if (!token) {${FORM_CHECK_JS}
    const form = $("request-form");
    const email = $("email");
    const submit = $("request-submit");
    const formError = $("request-form-error");
    clearOnInput([email]);

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      formError.textContent = "";
      if (report(emailProblems(email))) return;

      busy(submit, "Sending…");
      const r = await api("POST", "/v1/auth/password-reset", { email: email.value, ...(await formCheck(form)) });
      idle(submit);
      if (r.ok) {
        $("sent-to").textContent = email.value;
        only("sent");
        return $("sent-title").focus();
      }
      if (r.status === 400 && (r.error.message || "").startsWith("email")) return fail(email, "Enter a valid email address, like name@example.com.");
      formError.textContent = r.status === 429
        ? "Too many reset requests. Try again in " + wait(r) + "."
        : trouble(r, "Could not send the link");
    });
  } else {
    only("choose");
    const form = $("choose-form");
    const password = $("password");
    const confirm = $("confirm");
    const submit = $("choose-submit");
    const formError = $("choose-form-error");
    const passwordProblems = newPassword(password, confirm);
    clearOnInput([password, confirm]);
    showToggle($("show"), [password, confirm]);
    password.focus();

    const invalid = () => {
      forgetLinkToken();
      only("invalid");
      $("invalid-title").focus();
    };

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      formError.textContent = "";
      if (report(passwordProblems()) || !canSignIn(formError)) return;

      busy(submit, "Changing password…");
      const r = await api("POST", "/v1/auth/password-reset/confirm", { token, password: password.value });
      if (r.ok && r.body && r.body.session && session.set(r.body.session.token)) {
        forgetLinkToken();
        location.assign("/account");
        return;
      }
      idle(submit);
      const message = r.error.message || "";
      if (r.status === 400 && message.startsWith("password")) return fail(password, passwordTooShort(password));
      if (r.status === 400) return invalid();
      formError.textContent = trouble(r, "Could not change the password");
    });
  }
`;

/**
 * Code the machines and API keys pages share: numbers, dates, and a dialog
 * that asks before something can't be undone.
 */
const MANAGE_HELPERS = `
  const group = (digits) => digits.replace(/\\B(?=(\\d{3})+(?!\\d))/g, ",");
  const count = (n) => group(String(n));
  const day = (iso) => new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
  const moment = (iso) => new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
  const relative = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" });
  const UNITS = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]];
  /** "just now", "5 minutes ago", "yesterday", "3 months ago". */
  function ago(iso) {
    const seconds = (Date.parse(iso) - Date.now()) / 1000;
    if (Math.abs(seconds) < 45) return "just now";
    const [unit, size] = UNITS.find(([, size]) => Math.abs(seconds) >= size) || UNITS[UNITS.length - 1];
    return relative.format(Math.round(seconds / size), unit);
  }
  /** A <time> showing words, with the exact moment on hover. */
  function time(iso, words) {
    const el = document.createElement("time");
    el.dateTime = iso;
    el.title = moment(iso);
    el.textContent = words;
    return el;
  }
  /** An element with a class and, optionally, text. */
  function make(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function link(href, text) {
    const a = make("a", "", text);
    a.href = href;
    return a;
  }

  /**
   * A dialog that asks before an action. The returned function opens it with a
   * message and the action, which resolves to an error message, or "" when
   * done. The dialog stays open, showing the error, until the action succeeds
   * or it is cancelled. Focus goes back to the button that opened it, or to
   * fallback when that button is gone.
   */
  function confirmer(dialog, parts, fallback) {
    let action = null;
    let opener = null;
    parts.cancel.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => {
      action = null;
      (opener && opener.isConnected ? opener : fallback).focus();
    });
    parts.confirm.addEventListener("click", async () => {
      if (!action || parts.confirm.disabled) return;
      const run = action;
      busy(parts.confirm, parts.busyLabel);
      parts.error.textContent = "";
      const problem = await run();
      idle(parts.confirm);
      if (problem) parts.error.textContent = problem;
      else if (dialog.open) dialog.close();
    });
    return (message, run, from) => {
      parts.text.textContent = message;
      parts.error.textContent = "";
      action = run;
      opener = from;
      dialog.showModal();
      parts.cancel.focus();
    };
  }
`;

/**
 * What the chat and playground pages share, after MANAGE_HELPERS: files
 * attached to a message, checked as machines check them; the files a machine
 * makes from its answer, to download; the web pages an answer cites; and
 * reading an answer as it streams. It looks up no elements: the pages hand
 * it theirs.
 */
const CONVERSATION_HELPERS = `
  const NEWLINE = String.fromCharCode(10);
  const size = (n) =>
    n === 1 ? "1 byte" : n < 1024 ? n + " bytes" : n < 1048576 ? Math.round(n / 1024) + " KB" : (n / 1048576).toFixed(1).replace(/\\.0$/, "") + " MB";
  const bytesOf = (files) => files.reduce((n, f) => n + f.bytes, 0);

  /** A file's name and size, as a chip, with anything else to show in it. */
  function chip(f, ...extra) {
    const el = make("li", "file");
    const name = make("span", "file-name", f.name);
    name.title = f.name;
    // The spaces keep the name, size and button apart for screen readers; the chip's layout ignores them.
    el.append(name, " ", make("span", "file-size", size(f.bytes)), ...extra.flatMap((e) => [" ", e]));
    return el;
  }

  /**
   * Whether a file is a PDF, as machines decide: it starts with a PDF's
   * header, or it isn't text and has the header in its first kilobyte.
   */
  function isPdf(b) {
    const header = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
    const at = (i) => header.every((v, j) => b[i + j] === v);
    if (at(0)) return true;
    if (!notText(b)) return false;
    for (let i = 1; i + header.length <= Math.min(b.length, 1024); i++) if (at(i)) return true;
    return false;
  }

  /**
   * What an office file is, as machines tell it: by the parts named in a zip
   * file (.xlsx, .ods, .docx and others), or the streams in a compound file
   * (.xls, .doc and others). { type } for a spreadsheet, the media type to
   * send it as; { why } for one machines don't read, as the end of a
   * sentence about it; null for a file that is neither.
   */
  function officeKind(b) {
    const zip = [0x50, 0x4b, 3, 4].every((v, i) => b[i] === v);
    const compound = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((v, i) => b[i] === v);
    if (!zip && !compound) return null;
    // Whether the file has a name in it: in ASCII, as zip files name their
    // parts, or in UTF-16 and ended by a NUL, as compound files name streams.
    const has = (name, wide) => {
      const p = [];
      for (const c of name) p.push(...(wide ? [c.charCodeAt(0), 0] : [c.charCodeAt(0)]));
      if (wide) p.push(0, 0);
      for (let i = b.indexOf(p[0]); i >= 0 && i + p.length <= b.length; i = b.indexOf(p[0], i + 1)) {
        let j = 1;
        while (j < p.length && b[i + j] === p[j]) j++;
        if (j === p.length) return true;
      }
      return false;
    };
    const word = { why: "is a Word document." };
    const powerPoint = { why: "is a PowerPoint presentation." };
    if (zip) {
      if (has("xl/workbook.xml")) return { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
      if (has("xl/workbook.bin")) return { why: "is an Excel binary workbook (.xlsb). Save it in Excel as an Excel workbook (.xlsx)." };
      if (has("application/vnd.oasis.opendocument.spreadsheet")) return { type: "application/vnd.oasis.opendocument.spreadsheet" };
      if (has("word/document.xml") || has("application/vnd.oasis.opendocument.text")) return word;
      if (has("ppt/presentation.xml") || has("application/vnd.oasis.opendocument.presentation")) return powerPoint;
      if (has("Index/Document.iwa")) return { why: "is an Apple Numbers, Pages or Keynote file. Export it as Excel, CSV, Word or PDF (File > Export To)." };
      return { why: "is a zip file." };
    }
    if (has("EncryptedPackage", true)) return { why: "needs a password to open. Save a copy without the password." };
    if (has("WordDocument", true)) return word;
    if (has("PowerPoint Document", true)) return powerPoint;
    if (has("Workbook", true) || has("Book", true)) return { type: "application/vnd.ms-excel" };
    return null;
  }

  /**
   * What a file is when it isn't text, as the end of a sentence about it
   * ("is an image."), or "" when it is text. Machines read text as UTF-8, or
   * UTF-16 with a byte-order mark, with no NUL characters. This asks the
   * same, and names the kinds of file people most often try.
   */
  function notText(b) {
    const at = (offset, ...values) => values.every((v, i) => b[offset + i] === (typeof v === "string" ? v.charCodeAt(0) : v));
    let text = null;
    try {
      if (at(0, 0xef, 0xbb, 0xbf)) text = new TextDecoder("utf-8", { fatal: true }).decode(b.subarray(3));
      else if (at(0, 0xff, 0xfe)) text = new TextDecoder("utf-16le", { fatal: true }).decode(b.subarray(2));
      else if (at(0, 0xfe, 0xff)) text = new TextDecoder("utf-16be", { fatal: true }).decode(b.subarray(2));
      else text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b);
    } catch {
      text = null;
    }
    if (text !== null && !text.includes(String.fromCharCode(0))) return "";
    if (at(0, 0x89, "P", "N", "G") || at(0, 0xff, 0xd8, 0xff) || at(0, "G", "I", "F", "8") || (at(0, "R", "I", "F", "F") && at(8, "W", "E", "B", "P"))) {
      return "is an image.";
    }
    if (at(0, "P", "K", 3, 4)) return "is a zip file.";
    return "isn't text, or isn't saved as UTF-8.";
  }

  function base64(b) {
    let s = "";
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return btoa(s);
  }

  /**
   * Files to send with the next message: attached with a button, pasted into
   * the message, or dropped on the conversation, and checked as machines
   * check them. o has the page's parts: { area, list, input, button, error,
   * message, status }; held(), the bytes of the files the conversation
   * already holds, which go again with every message; and startOver, the
   * sentence that says how to start a conversation without them. While the
   * button is disabled, no files are taken. Returns files(), the files to
   * send, as { name, bytes, modified, data }, data a data URL; take(), which
   * hands them over and empties the list; and putBack(files), for a message
   * that didn't go.
   */
  function attachments(o) {
    const MAX_FILE_BYTES = ${PLAYGROUND_MAX_FILE_BYTES};
    const MAX_DOCUMENT_BYTES = ${PLAYGROUND_MAX_DOCUMENT_BYTES};
    const MAX_FILES = ${PLAYGROUND_MAX_FILES_PER_MESSAGE};
    const MAX_FILE_BYTES_IN_ALL = ${PLAYGROUND_MAX_FILE_BYTES_PER_REQUEST};
    let attached = [];

    /** Lists the files to send with the next message, each with a button to take it off. */
    function show() {
      o.list.replaceChildren(
        ...attached.map((f) => {
          const remove = make("button", "link", "Remove");
          remove.type = "button";
          remove.setAttribute("aria-label", "Remove " + f.name);
          remove.addEventListener("click", () => {
            attached = attached.filter((a) => a !== f);
            o.error.textContent = "";
            show();
            o.message.focus();
          });
          return chip(f, remove);
        }),
      );
      o.list.hidden = attached.length === 0;
    }

    /** Adds files to send with the next message, saying why any can't go. One batch at a time. */
    let adding = Promise.resolve();
    function add(list) {
      adding = adding.then(async () => {
        if (o.button.disabled) return;
        const problems = [];
        let notTextFiles = 0;
        for (const f of list) {
          if (attached.some((a) => a.name === f.name && a.bytes === f.size && a.modified === f.lastModified)) continue;
          if (attached.length >= MAX_FILES) {
            problems.push("A message can take " + MAX_FILES + " files.");
            break;
          }
          if (f.size === 0) {
            problems.push(f.name + " is empty.");
            continue;
          }
          if (f.size > Math.max(MAX_FILE_BYTES, MAX_DOCUMENT_BYTES)) {
            problems.push(f.name + " is larger than " + size(Math.max(MAX_FILE_BYTES, MAX_DOCUMENT_BYTES)) + ", the most a file can be.");
            continue;
          }
          if (o.held() + bytesOf(attached) + f.size > MAX_FILE_BYTES_IN_ALL) {
            problems.push(
              f.name + " would take this conversation's files past " + size(MAX_FILE_BYTES_IN_ALL) + ", the most it can hold" +
                (o.held() > 0 ? ". " + o.startOver : "."),
            );
            continue;
          }
          let b;
          try {
            b = new Uint8Array(await f.arrayBuffer());
          } catch {
            problems.push("Couldn't read " + f.name + ".");
            continue;
          }
          // A PDF, a spreadsheet, a text file, or why it is none of them.
          const why = notText(b);
          const kind = isPdf(b) ? { type: "application/pdf" } : officeKind(b) || (why ? { why } : { type: "text/plain" });
          if (kind.why) {
            problems.push(f.name + " " + kind.why);
            notTextFiles++;
            continue;
          }
          if (kind.type === "text/plain" && f.size > MAX_FILE_BYTES) {
            problems.push(f.name + " is larger than " + size(MAX_FILE_BYTES) + ", the most a text file can be.");
            continue;
          }
          attached.push({ name: f.name, bytes: f.size, modified: f.lastModified, data: "data:" + kind.type + ";base64," + base64(b) });
        }
        if (notTextFiles) problems.push("Only text files, PDFs and spreadsheets can be sent for now.");
        show();
        o.error.replaceChildren(...problems.map((p) => make("p", "", p)));
        if (attached.length) o.status.textContent = attached.length === 1 ? "1 file attached." : attached.length + " files attached.";
      });
      return adding;
    }

    o.button.addEventListener("click", () => o.input.click());
    o.input.addEventListener("change", () => {
      const files = [...o.input.files];
      o.input.value = "";
      add(files).then(() => o.message.focus());
    });
    o.message.addEventListener("paste", (event) => {
      const files = [...((event.clipboardData && event.clipboardData.files) || [])];
      if (!files.length) return;
      event.preventDefault();
      add(files);
    });

    // Files dropped on the conversation are attached. Dropped anywhere else,
    // they are refused, rather than the browser leaving the page to show them.
    const carriesFiles = (event) => Boolean(event.dataTransfer) && [...event.dataTransfer.types].includes("Files");
    let dragDepth = 0;
    o.area.addEventListener("dragenter", (event) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      dragDepth++;
      if (!o.button.disabled) o.area.classList.add("dropping");
    });
    o.area.addEventListener("dragleave", (event) => {
      if (!carriesFiles(event)) return;
      if (--dragDepth <= 0) {
        dragDepth = 0;
        o.area.classList.remove("dropping");
      }
    });
    o.area.addEventListener("drop", (event) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      dragDepth = 0;
      o.area.classList.remove("dropping");
      add([...event.dataTransfer.files]).then(() => o.message.focus());
    });
    window.addEventListener("dragover", (event) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = o.area.contains(event.target) && !o.button.disabled ? "copy" : "none";
    });
    window.addEventListener("drop", (event) => {
      if (carriesFiles(event)) event.preventDefault();
    });

    return {
      files: () => attached,
      take() {
        const files = attached;
        attached = [];
        o.error.textContent = "";
        show();
        return files;
      },
      putBack(files) {
        attached = files.concat(attached);
        show();
      },
    };
  }

  /**
   * What to show for a file a machine made from its answer, as a Word
   * document, PDF or spreadsheet: a link to download it, or why there is
   * none, and anything it could not keep. The link's object URL is added to
   * downloads, for the page to let go of when the conversation is cleared.
   */
  function made(f, downloads) {
    const out = [];
    let bytes = null;
    try {
      const s = atob(f.file_data || "");
      bytes = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
    } catch {
      bytes = null;
    }
    const name = f.filename || "the file";
    if (bytes && bytes.length) {
      const url = URL.createObjectURL(new Blob([bytes], { type: f.mime_type || "application/octet-stream" }));
      downloads.push(url);
      const a = make("a", "link", "Download");
      a.href = url;
      a.download = name;
      a.setAttribute("aria-label", "Download " + name);
      const list = make("ul", "files");
      list.setAttribute("aria-label", "Files in the answer");
      list.append(chip({ name, bytes: bytes.length }, a));
      out.push(list);
    } else {
      out.push(make("p", "meta bad", "Couldn't make " + name + (f.error ? ": " + f.error : "") + (/[.!?]$/.test(f.error || "") ? "" : ".")));
    }
    for (const note of f.notes || []) out.push(make("p", "meta", note));
    return out;
  }

  /**
   * The web pages a machine read for an answer, numbered as the answer
   * cites them ([1]), each a link that opens in a new tab.
   */
  function cited(list) {
    const box = make("div", "sources");
    const ol = make("ol");
    ol.setAttribute("aria-label", "Web pages the answer used");
    list.forEach((s, i) => {
      let url;
      try {
        url = new URL(String(s && s.url));
      } catch {
        return;
      }
      if (url.protocol !== "https:" && url.protocol !== "http:") return;
      const li = make("li");
      li.value = i + 1;
      const title = String((s && s.title) || "").trim();
      const a = make("a", "", title || url.hostname);
      a.href = url.href;
      a.target = "_blank";
      a.rel = "noopener noreferrer nofollow";
      li.append(a);
      if (title) li.append(make("span", "host", url.hostname));
      ol.append(li);
    });
    box.append(make("p", "sources-head", "Sources"), ol);
    return box;
  }

  /**
   * What a machine's n-dexed is too old to read, by the message it refused a
   * file with: "files", "PDFs" or "spreadsheets"; or "" for another message.
   */
  function tooOldFor(said) {
    if (/content of type "file" is not supported/.test(said)) return "files";
    if (/is a PDF; only text files can be read/.test(said)) return "PDFs";
    // Before spreadsheets, machines took .xlsx and .ods for zip files, and .xls for text in another encoding.
    if (/is a zip file, as Word, Excel and PowerPoint files are/.test(said) || /file "[^"]*\\.(xlsx?|xlsm|ods)" is not text, or not in UTF-8/i.test(said)) {
      return "spreadsheets";
    }
    return "";
  }

  /** A machine's message about one file ("messages[0]: content[1]: file "a.pdf" is ..."), as a sentence about it by its name; or "". */
  function aboutFile(said) {
    const file = /^messages\\[\\d+\\]: content\\[\\d+\\]: file "(.*)" (is .*)$/.exec(said);
    return file ? file[1] + " " + file[2] + (/[.!?]$/.test(file[2]) ? "" : ".") : "";
  }

  /**
   * Reads an answer streamed as server-sent events into out, handing each
   * piece of text to on.text, how far a file the machine is writing has got
   * to on.progress, the file to on.file, and the web pages it read to
   * on.sources. Fills out.text, usage, finish, file and sources, and
   * out.stopped or out.error when it ends early. Never rejects.
   */
  async function readAnswer(res, signal, on, out) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const line = (raw) => {
      const text = raw.charCodeAt(raw.length - 1) === 13 ? raw.slice(0, -1) : raw;
      if (!text.startsWith("data:")) return;
      const data = text.slice(5).trim();
      if (!data || data === "[DONE]") return;
      let chunk;
      try {
        chunk = JSON.parse(data);
      } catch {
        return;
      }
      if (chunk.error) {
        out.error = chunk.error.message ? "The machine reported an error: " + chunk.error.message : "The machine reported an error.";
        return;
      }
      if (chunk.usage) out.usage = chunk.usage;
      const choice = chunk.choices && chunk.choices[0];
      if (!choice) return;
      const delta = choice.delta || {};
      if (delta.content) {
        out.text += delta.content;
        on.text(delta.content);
      }
      if (delta.file_progress) on.progress(delta.file_progress);
      if (delta.file) {
        out.file = delta.file;
        on.file(delta.file);
      }
      if (Array.isArray(delta.sources) && delta.sources.length) {
        out.sources = delta.sources;
        on.sources(delta.sources);
      }
      if (choice.finish_reason) out.finish = choice.finish_reason;
    };
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let end;
        while ((end = buffer.indexOf(NEWLINE)) >= 0) {
          line(buffer.slice(0, end));
          buffer = buffer.slice(end + 1);
        }
      }
      if (buffer) line(buffer);
    } catch {
      if (signal.aborted) out.stopped = true;
      else out.error = "The connection broke before the answer was complete";
    }
    return out;
  }
`;

const MACHINES = `
  const token = session.get();
  if (!token) {
    location.replace("/login");
    return;
  }
  function signOut() {
    session.clear();
    location.replace("/login");
  }
  $("logout").addEventListener("click", signOut);

  const MAX_NAME = ${MACHINE_NAME_MAX_LENGTH};
  const list = $("machines");
  const listStatus = $("list-status");
  /** Each machine's card, by machine id, in the order they were shown. */
  const cards = new Map();
  let loaded = false;
  let loadedAt = 0;
  let loading = null;

  const path = (card, rest) => "/v1/machines/" + encodeURIComponent(card.machine.id) + (rest || "");

  /** Fetches the machines and shows them; one fetch at a time. */
  function load() {
    loading ??= (async () => {
      const r = await api("GET", "/v1/machines", undefined, token);
      loading = null;
      if (r.status === 401) return signOut();
      if (!r.ok || !r.body) {
        // A failed refresh keeps showing what was loaded before.
        if (loaded) return;
        $("loading").hidden = true;
        $("load-error").textContent = trouble(r, "Could not load your machines");
        return;
      }
      loaded = true;
      loadedAt = Date.now();
      show(r.body.data);
    })();
    return loading;
  }

  /**
   * Updates the cards in place, so a refresh never moves focus or undoes a
   * rename in progress: new machines are added at the end, and machines that
   * are gone are taken away.
   */
  function show(machines) {
    $("loading").hidden = true;
    $("load-error").textContent = "";
    $("main").hidden = false;
    const ids = new Set(machines.map((m) => m.id));
    for (const [id, card] of cards) if (!ids.has(id)) drop(card);
    for (const m of machines) {
      let card = cards.get(m.id);
      if (!card) {
        card = build(m);
        cards.set(m.id, card);
        list.append(card.el);
      }
      fill(card, m);
    }
    $("no-machines").hidden = cards.size > 0;
  }

  function drop(card) {
    card.el.remove();
    cards.delete(card.machine.id);
    $("no-machines").hidden = cards.size > 0;
  }

  function build(m) {
    const card = { machine: m, el: make("article", "machine") };
    const nameId = "machine-" + m.id;
    card.el.setAttribute("aria-labelledby", nameId);
    card.head = make("div", "machine-head");
    card.title = make("div", "machine-title");
    card.name = make("h2");
    card.name.id = nameId;
    card.states = make("span", "states");
    card.title.append(card.name, card.states);
    card.actions = make("div", "machine-actions");
    const action = (label, className, run) => {
      const button = make("button", className, label);
      button.type = "button";
      // Each card has the same buttons: the machine's name tells them apart.
      button.setAttribute("aria-describedby", nameId);
      button.addEventListener("click", () => run(card, button));
      card.actions.append(button);
      return button;
    };
    // Online, a machine can be tried in the playground, where that costs nothing.
    card.tryIt = link("/playground?machine=" + encodeURIComponent(m.id), "Try it");
    card.tryIt.className = "secondary";
    card.tryIt.setAttribute("aria-describedby", nameId);
    card.actions.append(card.tryIt);
    card.check = action("Check now", "secondary", checkNow);
    card.pause = action("Pause", "secondary", togglePause);
    card.rename = action("Rename", "secondary", startRename);
    card.remove = action("Remove", "secondary danger-text", askRemove);
    card.head.append(card.title, card.actions);
    card.endpoint = make("code");
    const endpoint = make("p", "endpoint");
    endpoint.append(card.endpoint);
    card.facts = make("dl", "facts");
    card.problem = make("p", "machine-error");
    card.help = make("section", "forwarding");
    card.help.hidden = true;
    card.help.setAttribute("aria-labelledby", "help-" + m.id);
    // Whether other members' requests can use it too: a switch, with what it means now.
    card.serve = make("button", "switch");
    card.serve.type = "button";
    card.serve.setAttribute("role", "switch");
    card.serve.setAttribute("aria-describedby", nameId + " serve-hint-" + m.id);
    card.serve.append(make("span", "track"), make("span", "", "Serve the network"));
    card.serve.addEventListener("click", () => toggleServe(card, card.serve));
    card.serveHint = make("p", "serve-hint");
    card.serveHint.id = "serve-hint-" + m.id;
    const serve = make("div", "serve");
    serve.append(card.serve, card.serveHint);
    card.status = make("p", "status");
    card.status.setAttribute("role", "status");
    card.el.append(card.head, endpoint, card.facts, serve, card.problem, card.help, card.status);
    return card;
  }

  function state(text, kind) {
    return make("span", "state " + kind, text);
  }

  function fact(label, value, className) {
    const row = make("div", className);
    const dd = make("dd");
    dd.append(value);
    row.append(make("dt", "", label), dd);
    return row;
  }

  function fill(card, m) {
    card.machine = m;
    card.name.textContent = m.name;
    card.endpoint.textContent = m.endpoint;

    const states = [];
    if (m.status === "online") states.push(state("Online", "ok"));
    else if (m.status === "offline") states.push(state("Offline", "bad"));
    else states.push(state("Not checked yet", "wait"));
    if (!m.enabled) states.push(state("Paused", "off"));
    else if (m.busy) states.push(state("Serving a request", "busy"));
    card.states.replaceChildren(...states);
    if (!card.pause.disabled) card.pause.textContent = m.enabled ? "Pause" : "Resume";
    card.tryIt.hidden = m.status !== "online";

    const h = m.health;
    const waiting = m.published && m.published.models.some((p) => !p.confirmed);
    const models = m.models.length ? m.models.join(", ") : waiting ? "Waiting for a check to confirm them" : "None yet";
    let connection = m.auth.type === "mtls" ? "Mutual TLS" : "API key";
    const cert = m.auth.clientCert;
    if (cert) connection += ", certificate " + (Date.parse(cert.validTo) < Date.now() ? "expired " : "valid until ") + day(cert.validTo);
    card.facts.replaceChildren(
      fact("Models", models, "fact-models"),
      fact("Last online", h.lastOnlineAt ? time(h.lastOnlineAt, ago(h.lastOnlineAt)) : "Never"),
      fact("Last checked", h.lastCheckedAt ? time(h.lastCheckedAt, ago(h.lastCheckedAt)) : "Not yet"),
      fact("Requests served", count(m.usage.requests)),
      fact("Tokens", count(m.usage.totalTokens) + (m.usage.nonBillableTokens ? " (" + count(m.usage.nonBillableTokens) + " not billable)" : "")),
      fact("Connection", connection),
      fact("Added", time(m.createdAt, day(m.createdAt))),
    );
    if (!card.serve.disabled) card.serve.setAttribute("aria-checked", String(m.serveNetwork));
    card.serveHint.textContent = serveHint(m);

    const failures = h.consecutiveFailures > 1 ? " (" + h.consecutiveFailures + " checks in a row)" : "";
    card.problem.textContent = m.status !== "online" && h.lastError ? "Last check failed" + failures + ": " + h.lastError : "";
    help(card, m);
  }

  /** A paragraph of text and elements. */
  function para(className, ...parts) {
    const p = make("p", className);
    p.append(...parts);
    return p;
  }
  const command = (text) => make("code", "", text);

  /**
   * When the control plane could not connect at all, how to make the machine
   * reachable: port forwarding on its routers, as n-dexed install found
   * them, or what stands in the way instead. Rebuilt only when it changes,
   * so a refresh does not undo a selection in it.
   */
  function help(card, m) {
    const show = m.status !== "online" && m.health.couldNotConnect;
    const key = show ? JSON.stringify([m.endpoint, m.network]) : "";
    if (key === card.helpKey) return;
    card.helpKey = key;
    card.help.hidden = !show;
    if (!show) return card.help.replaceChildren();

    const url = new URL(m.endpoint);
    const port = url.port || (url.protocol === "https:" ? "443" : "80");
    const where = url.hostname + ":" + port;
    const n = m.network;
    const parts = [];
    const heading = (text) => {
      const h3 = make("h3", "", text);
      h3.id = "help-" + m.id;
      parts.push(h3);
    };

    if (!n) {
      heading("Set up port forwarding");
      parts.push(
        para("", "Nothing answered at " + where + ". Check that n-dexed is running on the machine. If it is, and the machine is on a home network, its router has to forward TCP port " + port + " to it."),
        para("", "Run ", command("n-dexed install"), " again on the machine: it finds the router, sets up the forwarding where the router allows it, and sends the steps for that router here."),
      );
    } else if (n.situation === "carrier_nat" || n.situation === "vpn") {
      heading("Port forwarding cannot help here");
      parts.push(para("", "Nothing answered at " + where + "."));
      for (const text of n.explanation) parts.push(para("", text));
    } else if (n.situation === "public_address") {
      heading("Check the firewall");
      parts.push(para("", "Nothing answered at " + where + ". Check that n-dexed is running on the machine."));
      for (const text of n.explanation) parts.push(para("", text));
      parts.push(para("", "If a firewall runs on the machine, allow incoming TCP connections on port " + n.port + "."));
    } else {
      heading("Set up port forwarding");
      parts.push(para("", "Nothing answered at " + where + ". Check that n-dexed is running on the machine. If it is, the " + (n.routers.length > 1 ? "routers most likely do" : "router most likely does") + " not pass connections on to it."));
      for (const text of n.explanation) parts.push(para("", text));
      n.routers.forEach((r, i) => parts.push(routerHelp(r, i, n)));
    }
    if (n && n.situation !== "carrier_nat" && n.situation !== "vpn") parts.push(para("", "Once it is set up, press Check now."));
    if (n) {
      parts.push(para("forwarding-source", "From ", command("n-dexed install"), ", ", time(n.reportedAt, ago(n.reportedAt)), ". If the network has changed since, run it again on the machine."));
    }
    card.help.replaceChildren(...parts);
  }

  /** What to do on one router: the nearest (i = 0), or the one in front of it. */
  function routerHelp(r, i, n) {
    const box = make("div", "router");
    const which = i === 0 ? "This machine's router" : "The router in front of it";
    box.append(make("h4", "", which + ": " + (r.name ? r.name + ", " : "") + r.address));
    const target = i === 0 ? "this machine" : "the first router";
    const rule = "TCP port " + r.externalPort + " to " + r.forwardTo.address + ", port " + r.forwardTo.port + " (" + target + ")";
    if (r.forwarding === "unsupported") {
      for (const text of r.steps) box.append(para("", text));
      return box;
    }
    if (r.forwarding === "automatic") {
      const by = r.methods.length ? " by " + r.methods.join(" and ") : "";
      box.append(
        para("", "n-dexed asked it to forward " + rule + by + ", and keeps that forwarding while it runs."),
        para("", "Routers can drop such forwarding, for instance when UPnP is turned off. If that happened, set it up by hand" + (r.steps.length ? ":" : ".")),
      );
    } else {
      box.append(para("", "Forward " + rule + (r.steps.length ? ":" : ".")));
    }
    if (r.steps.length) {
      const list = make("ol", "forwarding-steps");
      for (const text of r.steps) list.append(make("li", "", text));
      box.append(list);
    }
    if (r.adminUrl && (r.adminUrl.startsWith("http://") || r.adminUrl.startsWith("https://"))) {
      const a = link(r.adminUrl, r.adminUrl);
      a.rel = "noreferrer";
      box.append(para("forwarding-source", "Its settings page, from a device on the same network: ", a));
    }
    if (i === 0) {
      box.append(para("", "In its DHCP or LAN settings, also reserve the address " + n.localAddress + " for this machine, so the forwarding keeps pointing at it."));
    }
    if (r.note) box.append(para("", r.note));
    return box;
  }

  /** Says something on the card for a while. */
  function say(card, text) {
    card.status.textContent = text;
    clearTimeout(card.said);
    card.said = setTimeout(() => {
      if (card.status.textContent === text) card.status.textContent = "";
    }, 10000);
  }

  /** The machine was removed elsewhere, such as from another tab. */
  function gone(card) {
    drop(card);
    listStatus.textContent = card.machine.name + " was already removed.";
    $("title").focus();
  }

  async function checkNow(card, button) {
    if (button.disabled) return;
    busy(button, "Checking…");
    card.status.textContent = "";
    const r = await api("POST", path(card, "/check"), undefined, token);
    idle(button);
    if (r.status === 401) return signOut();
    if (r.status === 404) return gone(card);
    if (!r.ok || !r.body) return say(card, trouble(r, "Could not check it"));
    fill(card, r.body);
    say(card, r.body.status === "online" ? "Checked just now: online." : "Checked just now: it did not answer.");
  }

  async function togglePause(card, button) {
    if (button.disabled) return;
    const enabled = !card.machine.enabled;
    busy(button, enabled ? "Resuming…" : "Pausing…");
    card.status.textContent = "";
    const r = await api("PATCH", path(card), { enabled }, token);
    button.disabled = false;
    delete button.dataset.label;
    button.textContent = card.machine.enabled ? "Pause" : "Resume";
    if (r.status === 401) return signOut();
    if (r.status === 404) return gone(card);
    if (!r.ok || !r.body) return say(card, trouble(r, enabled ? "Could not resume it" : "Could not pause it"));
    fill(card, r.body.machine);
    say(card, enabled ? "Resumed: it gets requests whenever it is online." : "Paused: it gets no new requests. Any in progress finish.");
  }

  /** What the network switch means for this machine as it is now. */
  function serveHint(m) {
    if (!m.serveNetwork) return "Off: only your own requests reach it. Turn it on to let other members' requests use it too.";
    if (!m.enabled) return "On, but the machine is paused: it gets no requests until you resume it.";
    // The network prices a request by the size of the model that answers it.
    const priced = m.published && m.published.models.some((p) => p.confirmed && p.parameters);
    if (!priced) return "On, but it gets no network requests yet: they are priced by model size, and none of its models has a published size.";
    return "On: other members' requests can use it while it is online. They count toward its earnings.";
  }

  async function toggleServe(card, button) {
    if (button.disabled) return;
    const serveNetwork = !card.machine.serveNetwork;
    button.disabled = true;
    card.status.textContent = "";
    const r = await api("PATCH", path(card), { serveNetwork }, token);
    button.disabled = false;
    if (r.status === 401) return signOut();
    if (r.status === 404) return gone(card);
    if (!r.ok || !r.body) {
      button.setAttribute("aria-checked", String(card.machine.serveNetwork));
      return say(card, trouble(r, serveNetwork ? "Could not open it to the network" : "Could not take it off the network"));
    }
    fill(card, r.body.machine);
    say(card, serveNetwork ? "It now serves the network too." : "It now serves only your requests. Any network request in progress finishes.");
  }

  function startRename(card) {
    if (card.form) return;
    const id = "rename-" + card.machine.id;
    const form = make("form", "rename");
    form.method = "post";
    form.noValidate = true;
    const label = make("label", "sr", "New name for " + card.machine.name);
    label.htmlFor = id;
    const input = make("input");
    input.id = id;
    input.type = "text";
    input.maxLength = MAX_NAME;
    input.required = true;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.value = card.machine.name;
    input.setAttribute("aria-describedby", id + "-error");
    const save = make("button", "primary", "Save");
    save.type = "submit";
    const cancel = make("button", "secondary", "Cancel");
    cancel.type = "button";
    const row = make("div", "pick");
    row.append(input, save, cancel);
    const error = make("p", "error");
    error.id = id + "-error";
    form.append(label, row, error);
    clearOnInput([input]);

    card.form = form;
    card.title.hidden = true;
    card.actions.hidden = true;
    card.head.prepend(form);
    input.select();
    input.focus();

    const close = () => {
      form.remove();
      card.form = null;
      card.title.hidden = false;
      card.actions.hidden = false;
      card.rename.focus();
    };
    cancel.addEventListener("click", close);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") close();
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (save.disabled) return;
      const name = input.value.trim();
      if (!name) return fail(input, "Enter a name.");
      if (name === card.machine.name) return close();
      busy(save, "Saving…");
      const r = await api("PATCH", path(card), { name }, token);
      idle(save);
      if (r.status === 401) return signOut();
      if (r.status === 404) return gone(card);
      if (!r.ok || !r.body) return fail(input, trouble(r, "Could not rename it"));
      fill(card, r.body.machine);
      close();
      say(card, "Renamed.");
    });
  }

  const askToRemove = confirmer(
    $("remove-dialog"),
    { text: $("remove-text"), error: $("remove-error"), cancel: $("remove-cancel"), confirm: $("remove-confirm"), busyLabel: "Removing…" },
    $("title"),
  );
  function askRemove(card, button) {
    const name = card.machine.name;
    askToRemove(
      "“" + name + "” stops getting requests at once, and the credentials used to reach it are deleted. " +
        "Its usage and earnings stay in your history. To use it again, register it again.",
      async () => {
        const r = await api("DELETE", path(card), undefined, token);
        if (r.status === 401) {
          signOut();
          return "";
        }
        if (!r.ok && r.status !== 404) return trouble(r, "Could not remove it");
        drop(card);
        listStatus.textContent = "Removed " + name + ".";
        return "";
      },
      button,
    );
  }

  // Health changes on its own: look again every half minute while the page is
  // in view, and on coming back to it.
  setInterval(() => {
    if (document.visibilityState === "visible") load();
  }, 30000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && loaded && Date.now() - loadedAt > 15000) load();
  });

  load();
`;

const PLAYGROUND = `
  const token = session.get();
  if (!token) {
    location.replace("/login");
    return;
  }
  function signOut() {
    session.clear();
    location.replace("/login");
  }
  $("logout").addEventListener("click", signOut);

  const MAX_TOKENS = ${PLAYGROUND_MAX_TOKENS};
  const MAX_MESSAGES = ${PLAYGROUND_MAX_MESSAGES};
  const MAX_MESSAGE_LENGTH = ${PLAYGROUND_MAX_MESSAGE_LENGTH};
  const picker = $("machine");
  const system = $("system");
  const maxTokens = $("max-tokens");
  const temperature = $("temperature");
  const transcript = $("transcript");
  const message = $("message");
  const send = $("send");
  const stop = $("stop");
  const clear = $("clear");
  const askError = $("ask-error");
  const chatStatus = $("chat-status");
  clearOnInput([maxTokens, temperature, message]);
  // On a phone the conversation matters more than the settings past the machine.
  if (matchMedia("(max-width: 760px)").matches) $("more").open = false;

  let machines = [];
  let loaded = false;
  let loadedAt = 0;
  let loading = null;
  /** The conversation as sent to the machine: exactly what the transcript shows. */
  let history = [];
  /** Bytes of the files in history, which go to the machine again with every message. */
  let historyFileBytes = 0;
  /** The files to send with the next message. */
  const attach = attachments({
    area: $("chat"),
    list: $("attached"),
    input: $("files"),
    button: $("attach"),
    error: $("files-error"),
    message,
    status: chatStatus,
    held: () => historyFileBytes,
    startOver: "Clear the conversation to send it.",
  });
  /** Aborts the request in progress, if there is one. */
  let running = null;
  /** Object URLs of the files the machines made, let go when the conversation is cleared. */
  let downloads = [];
  /** Machines whose n-dexed makes files only in the format asked, so cannot be asked for documents: sent without. */
  const noDocuments = new Set();

  /** Fetches the machines for the picker; one fetch at a time. */
  function load() {
    loading ??= (async () => {
      const r = await api("GET", "/v1/machines", undefined, token);
      loading = null;
      if (r.status === 401) return signOut();
      if (!r.ok || !r.body) {
        if (loaded) return;
        $("loading").hidden = true;
        $("load-error").textContent = trouble(r, "Could not load your machines");
        return;
      }
      loaded = true;
      loadedAt = Date.now();
      machines = r.body.data;
      $("loading").hidden = true;
      $("load-error").textContent = "";
      $("main").hidden = false;
      $("no-machines").hidden = machines.length > 0;
      $("playground").hidden = machines.length === 0;
      fillPicker();
    })();
    return loading;
  }

  const usable = (m) => m.status === "online";
  const chosen = () => machines.find((m) => m.id === picker.value);

  /** Lists the machines, keeping the one picked; only online ones can be picked. */
  function fillPicker() {
    const wanted = picker.value || new URLSearchParams(location.search).get("machine") || "";
    const options = machines.map((m) => {
      const option = document.createElement("option");
      option.value = m.id;
      let label = m.name;
      if (m.status === "offline") label += " (offline)";
      else if (m.status !== "online") label += " (not checked yet)";
      else if (!m.enabled) label += " (paused)";
      option.textContent = label;
      option.disabled = !usable(m);
      return option;
    });
    picker.replaceChildren(...options);
    const pick = machines.find((m) => m.id === wanted && usable(m)) || machines.find(usable);
    if (pick) picker.value = pick.id;
    else picker.selectedIndex = -1;
    describe();
  }

  /** What the picked machine runs, and anything to know before sending to it. */
  function describe() {
    const m = chosen();
    const hint = $("machine-hint");
    if (!m || !usable(m)) {
      hint.replaceChildren("None of your machines is online. ", link("/machines", "Check them"), ".");
    } else {
      const notes = [m.models.length ? m.models[0] : "No model reported yet"];
      if (!m.enabled) notes.push("Paused: it gets no other requests, but you can try it here");
      else if (m.busy) notes.push("Serving a request: yours waits for it");
      hint.textContent = notes.join(". ") + ".";
    }
    setRunning(running !== null);
  }
  picker.addEventListener("change", describe);

  /** Send works with an online machine and nothing in progress; Stop only while something is. */
  function setRunning(on) {
    const m = chosen();
    send.disabled = on || !m || !usable(m);
    stop.hidden = !on;
    clear.disabled = on || history.length === 0;
    picker.disabled = on;
  }

  /** The settings to send, or null after showing what is wrong with them. */
  function settings() {
    const problems = [];
    const max = maxTokens.value === "" ? null : Number(maxTokens.value);
    if (max !== null && !(Number.isInteger(max) && max >= 1 && max <= MAX_TOKENS)) {
      problems.push([maxTokens, "Enter a whole number from 1 to " + count(MAX_TOKENS) + ", or leave it empty."]);
    }
    const temp = temperature.value === "" ? null : Number(temperature.value);
    if (temperature.validity.badInput || (temp !== null && !(temp >= 0 && temp <= 2))) {
      problems.push([temperature, "Enter a number from 0 to 2, or leave it empty for the machine's default."]);
    }
    if (problems.length) $("more").open = true;
    if (report(problems)) return null;
    const out = {};
    if (max !== null) out.max_tokens = max;
    if (temp !== null) out.temperature = temp;
    return out;
  }

  /** Adds a turn to the transcript: who said it, any files sent with it, what, and a line of figures under answers. */
  function turn(role, who, text, files = []) {
    const el = make("article", "turn " + role);
    const said = make("div", "said", text);
    const meta = make("p", "meta");
    el.append(make("p", "who", who));
    if (files.length) {
      const list = make("ul", "files");
      list.setAttribute("aria-label", "Files sent");
      list.append(...files.map((f) => chip(f)));
      el.append(list);
    }
    el.append(said, meta);
    transcript.append(el);
    $("empty-chat").hidden = true;
    return { el, said, meta };
  }

  /** True when the page is scrolled to (near) its end, where new text should stay in view. */
  const atEnd = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 96;

  $("ask").addEventListener("submit", (event) => {
    event.preventDefault();
    ask();
  });
  message.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      ask();
    }
  });

  async function ask() {
    if (running || send.disabled) return;
    askError.textContent = "";
    const text = message.value.trim();
    const files = attach.files();
    if (!text && !files.length) return fail(message, "Write a message first.");
    const options = settings();
    if (!options) return;
    const m = chosen();
    const prompt = system.value.trim();
    // With files, the message is a list of parts, as OpenAI's API has it: the files, then the text.
    const content = files.length
      ? files.map((f) => ({ type: "file", file: { filename: f.name, file_data: f.data } })).concat(text ? [{ type: "text", text }] : [])
      : text;
    const messages = (prompt ? [{ role: "system", content: prompt }] : []).concat(history, [{ role: "user", content }]);
    if (messages.length > MAX_MESSAGES) {
      askError.textContent = "This conversation is as long as the playground allows. Clear it to start another.";
      return;
    }

    const asked = turn("user", "You", text, files);
    const answer = turn("assistant", m.name, "");
    answer.el.setAttribute("aria-busy", "true");
    answer.meta.textContent = "Waiting for " + m.name + "…";
    message.value = "";
    attach.take();
    asked.el.scrollIntoView({ block: "nearest" });
    const controller = new AbortController();
    running = controller;
    setRunning(true);
    chatStatus.textContent = "Sent to " + m.name + ".";

    const started = performance.now();
    let first = 0;
    let saying = false;
    const on = {
      text(piece) {
        const follow = atEnd();
        if (!first) first = performance.now();
        if (!saying) {
          saying = true;
          answer.meta.textContent = "";
        }
        answer.said.textContent += piece;
        if (follow) answer.el.scrollIntoView({ block: "end" });
      },
      // A file the machine is writing: how far it has got. Its text isn't shown; a few sentences about it follow the file.
      progress(p) {
        if (!first) first = performance.now();
        const what = p.filename || { docx: "a Word document", pdf: "a PDF", csv: "a spreadsheet", tsv: "a spreadsheet" }[p.format] || "a file";
        answer.meta.textContent = "Writing " + what + "…" + (p.tokens > 0 ? " " + count(p.tokens) + (p.tokens === 1 ? " token" : " tokens") : "");
      },
      file(f) {
        const follow = atEnd();
        if (!saying) answer.meta.textContent = "";
        answer.meta.before(...made(f, downloads));
        if (follow) answer.el.scrollIntoView({ block: "end" });
      },
      // The web pages the machine read for the answer, which it cites by number.
      sources(list) {
        const follow = atEnd();
        answer.meta.before(cited(list));
        if (follow) answer.el.scrollIntoView({ block: "end" });
      },
    };
    const body = { machine: m.id, messages, ...options };
    if (noDocuments.has(m.id)) body.documents = false;
    let result = await stream(body, controller.signal, on);
    if (result.noDocuments && body.documents !== false) {
      // Its n-dexed can't tell when a document is asked for: send again without, as to an older one.
      noDocuments.add(m.id);
      result = await stream({ ...body, documents: false }, controller.signal, on);
    }
    const ended = performance.now();
    running = null;
    answer.el.removeAttribute("aria-busy");

    if (!result.text) {
      // Nothing came back: take the exchange away and put the message back to send again.
      asked.el.remove();
      answer.el.remove();
      $("empty-chat").hidden = history.length > 0;
      if (!message.value) message.value = text;
      attach.putBack(files);
      setRunning(false);
      if (result.stopped) {
        chatStatus.textContent = "Stopped.";
      } else {
        askError.textContent = result.error || "The machine sent an empty answer.";
        if (result.reload) load();
      }
      message.focus();
      return;
    }

    // For a file, the answer shown is a few sentences about it; the machine gets back the file's text, which the model wrote, to change it when asked.
    const f = result.file;
    const said = f && f.file_data && typeof f.text === "string" && f.text && f.text.length <= MAX_MESSAGE_LENGTH ? f.text : result.text;
    history.push({ role: "user", content }, { role: "assistant", content: said });
    historyFileBytes += files.reduce((n, f) => n + f.bytes, 0);
    setRunning(false);
    const facts = [];
    const u = result.usage;
    if (u) facts.push(count(u.prompt_tokens) + " in, " + count(u.completion_tokens) + " out");
    facts.push(seconds(ended - started));
    if (u && first && u.completion_tokens > 1 && ended - first > 50) {
      facts.push((u.completion_tokens / ((ended - first) / 1000)).toFixed(1) + " tokens/s");
    }
    if (result.stopped) facts.push("Stopped");
    else if (result.error) facts.push(result.error);
    else if (result.finish === "length") facts.push("Cut off at the max tokens");
    facts.push("Not billable");
    answer.meta.textContent = facts.join(" · ");
    answer.meta.classList.toggle("bad", Boolean(result.error) && !result.stopped);
    chatStatus.textContent = result.stopped
      ? "Stopped."
      : result.error
        ? "The answer broke off."
        : m.name + " answered" + (result.file && result.file.file_data ? ", with " + result.file.filename + " to download." : ".");
    message.focus();
  }

  const seconds = (ms) => (ms < 10000 ? (ms / 1000).toFixed(1) : String(Math.round(ms / 1000))) + " s";

  stop.addEventListener("click", () => running && running.abort());

  clear.addEventListener("click", () => {
    if (running) return;
    history = [];
    historyFileBytes = 0;
    for (const url of downloads) URL.revokeObjectURL(url);
    downloads = [];
    transcript.replaceChildren();
    $("empty-chat").hidden = false;
    askError.textContent = "";
    setRunning(false);
    chatStatus.textContent = "Conversation cleared.";
    message.focus();
  });

  /** Why a request failed, for the line under the form. */
  function problem(status, error, retryAfter) {
    const m = chosen();
    const name = m ? m.name : "The machine";
    if (status === 0) return "Could not reach the server. Check your connection and try again.";
    if (status === 429) return "That's a lot of messages at once. Try again in " + wait({ retryAfter }) + ".";
    if (error.code === "machine_unreachable") return "Couldn't reach " + name + ". The Machines page has steps to make it reachable.";
    if (error.code === "machine_offline") return name + " is no longer online. The Machines page shows why.";
    if (error.code === "machine_busy") return name + " is busy with other requests. Try again in a moment.";
    if (error.code === "machine_timeout") return name + " took too long to answer.";
    const said = error.message || "";
    const old = tooOldFor(said);
    if (old) return name + " runs a version of n-dexed too old to read " + old + ". Install the newest one on it from the Downloads page, then try again.";
    const file = aboutFile(said);
    if (file) return file;
    if (said) return said.charAt(0).toUpperCase() + said.slice(1) + (/[.!?]$/.test(said) ? "" : ".");
    if (status >= 500) return "Something went wrong on our side. Try again in a moment.";
    return "The request failed (status " + status + ").";
  }

  /**
   * Sends the conversation and reads the answer as it streams, handing what
   * comes to on (readAnswer). Resolves, never rejects, to what came back:
   * { text, usage, finish, stopped, error, reload, file, sources,
   * noDocuments }: file is a document the machine made, sources the web
   * pages the answer cites, and noDocuments says the machine refused to be
   * asked for one.
   */
  async function stream(body, signal, on) {
    const out = { text: "", usage: null, finish: "", stopped: false, error: "", reload: false, file: null, sources: [], noDocuments: false };
    let res;
    try {
      res = await fetch("/v1/playground/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + token },
        body: JSON.stringify(body),
        signal,
      });
    } catch {
      if (signal.aborted) out.stopped = true;
      else out.error = problem(0, {});
      return out;
    }
    if (res.status === 401) {
      signOut();
      return out;
    }
    if (!(res.headers.get("content-type") || "").startsWith("text/event-stream")) {
      const data = await res.json().catch(() => null);
      const error = (data && data.error) || {};
      out.error = problem(res.status, error, Number(res.headers.get("retry-after")) || 0);
      out.reload = error.code === "machine_offline" || error.code === "not_found";
      out.noDocuments = res.status === 400 && /output_file/.test(error.message || "");
      return out;
    }
    return readAnswer(res, signal, on, out);
  }

  // Machines come and go online: look again every half minute while the page
  // is in view, and on coming back to it.
  setInterval(() => {
    if (document.visibilityState === "visible" && !running) load();
  }, 30000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && loaded && Date.now() - loadedAt > 15000) load();
  });

  load();
`;

const CHAT = `
  const token = session.get();
  if (!token) {
    location.replace("/login");
    return;
  }
  function signOut() {
    session.clear();
    location.replace("/login");
  }
  $("logout").addEventListener("click", signOut);

  /** Each size's name and prices per million tokens, as /pricing shows them, smallest first. */
  const SIZES = ${JSON.stringify(Object.fromEntries(TIERS.map((t) => [t.id, { name: t.name, input: dollars(t.input), output: dollars(t.output) }])))};
  const ORDER = ${JSON.stringify(TIERS.map((t) => t.id))};
  const picker = $("model");
  const transcript = $("transcript");
  const message = $("message");
  const send = $("send");
  const stop = $("stop");
  const clear = $("clear");
  const askError = $("ask-error");
  const chatStatus = $("chat-status");
  const attachButton = $("attach");
  clearOnInput([message]);

  /**
   * The models the account's own online machines and the network serve,
   * smallest size first; a model of its own with no size published, last.
   */
  let models = [];
  /** The account's credit, in micros. */
  let balance = 0;
  let loaded = false;
  let loadedAt = 0;
  let loading = null;
  /** The conversation as sent: exactly what the transcript shows. */
  let history = [];
  /** Bytes of the files in history, which go again with every message. */
  let historyFileBytes = 0;
  /** The files to send with the next message. */
  const attach = attachments({
    area: $("chat"),
    list: $("attached"),
    input: $("files"),
    button: attachButton,
    error: $("files-error"),
    message,
    status: chatStatus,
    held: () => historyFileBytes,
    startOver: "Start a new chat to send it.",
  });
  /** Object URLs of the files the machines made, let go of when a new chat starts. */
  let downloads = [];
  /** Models a machine answered for that can't be asked for documents: sent without from then on. */
  const noDocuments = new Set();
  /** Aborts the request in progress, if there is one. */
  let running = null;

  // Amounts arrive in micros (millionths of a dollar), and are shown exactly.
  const places = (micros) => Math.max(2, String(Math.abs(micros) % 1000000).padStart(6, "0").replace(/0+$/, "").length);
  /** "$25.00", "$0.000112", "−$0.50". */
  function money(micros) {
    const abs = Math.abs(micros);
    const fraction = String(abs % 1000000).padStart(6, "0").slice(0, places(micros));
    return (micros < 0 ? "\\u2212" : "") + "$" + count(Math.floor(abs / 1000000)) + "." + fraction;
  }
  const seconds = (ms) => (ms < 10000 ? (ms / 1000).toFixed(1) : String(Math.round(ms / 1000))) + " s";
  const pause = (ms) => new Promise((done) => setTimeout(done, ms));

  /** Fetches the models and the credit; one fetch at a time. */
  function load() {
    loading ??= (async () => {
      const [m, b] = await Promise.all([api("GET", "/v1/models", undefined, token), api("GET", "/v1/billing", undefined, token)]);
      loading = null;
      if (m.status === 401 || b.status === 401) return signOut();
      if (!m.ok || !m.body || !b.ok || !b.body) {
        if (loaded) return;
        $("loading").hidden = true;
        $("load-error").textContent = trouble(m.ok ? b : m, "Could not load the network");
        return;
      }
      loaded = true;
      loadedAt = Date.now();
      // networkMachines leaves out the account's own machines, which the API
      // asks first: a model only they serve can still be asked.
      const rank = (x) => (SIZES[x.tier] ? ORDER.indexOf(x.tier) : ORDER.length);
      models = m.body.data
        .filter((x) => x.machines > 0 || (x.networkMachines > 0 && SIZES[x.tier]))
        .sort((x, y) => rank(x) - rank(y) || x.id.localeCompare(y.id));
      balance = b.body.balanceMicros;
      $("loading").hidden = true;
      $("load-error").textContent = "";
      $("main").hidden = false;
      render();
    })();
    return loading;
  }

  /** Asks for the credit again, after an answer was paid for. */
  async function loadCredit() {
    const r = await api("GET", "/v1/billing", undefined, token);
    if (r.status === 401) return signOut();
    if (!r.ok || !r.body) return;
    balance = r.body.balanceMicros;
    render();
  }

  const chosen = () => models.find((x) => x.id === picker.value);

  function render() {
    const credit = $("credit");
    credit.textContent = money(balance) + " credit";
    credit.classList.toggle("out", balance <= 0);
    $("no-models").hidden = models.length > 0;
    fillPicker();
  }

  /**
   * Lists the models, keeping the one picked: the model in the address, or
   * the first the account's own machine serves, at no charge, or the first.
   */
  function fillPicker() {
    const wanted = picker.value || new URLSearchParams(location.search).get("model") || "";
    picker.replaceChildren(
      ...models.map((x) => {
        const option = document.createElement("option");
        option.value = x.id;
        option.textContent = x.id + " · " + (SIZES[x.tier] ? SIZES[x.tier].name : "your machine");
        return option;
      }),
    );
    const pick = models.find((x) => x.id === wanted) || models.find((x) => x.machines > 0) || models[0];
    if (pick) picker.value = pick.id;
    else picker.selectedIndex = -1;
    describe();
  }

  /** The picked model's size, its prices, and who serves it. */
  function describe() {
    const x = chosen();
    const hint = $("model-hint");
    if (!x) {
      hint.textContent = "No models to ask.";
    } else {
      const size = SIZES[x.tier];
      const notes = [];
      if (x.networkMachines > 0 && size) {
        notes.push(size.name + " model: " + size.input + " per million tokens in, " + size.output + " out");
        notes.push(x.networkMachines === 1 ? "1 machine on the network serves it" : count(x.networkMachines) + " machines on the network serve it");
        // The API tries the account's own machines first, and they cost nothing.
        if (x.machines > 0) notes.push("Your own machine answers first, at no charge, while it's online");
      } else {
        notes.push("Only your own machine serves it, at no charge");
      }
      hint.textContent = notes.join(". ") + ".";
    }
    setRunning(running !== null);
  }
  picker.addEventListener("change", describe);

  function setRunning(on) {
    const x = chosen();
    // The account's own machine answers first, at no charge: only the
    // network's answers need credit, and the API checks it for those.
    const free = Boolean(x && x.machines > 0);
    const ready = Boolean(x) && (balance > 0 || free);
    $("no-credit").hidden = balance > 0 || free;
    send.disabled = on || !ready;
    send.hidden = on;
    stop.hidden = !on;
    message.disabled = !ready && !on;
    attachButton.disabled = !ready;
    picker.disabled = on || models.length === 0;
    clear.disabled = on || history.length === 0;
  }

  /** Adds a turn to the transcript: who said it, any files sent with it, what, and a line of figures under answers. */
  function turn(role, who, text, files = []) {
    const el = make("article", "turn " + role);
    const said = make("div", "said", text);
    const meta = make("p", "meta");
    el.append(make("p", "who", who));
    if (files.length) {
      const list = make("ul", "files");
      list.setAttribute("aria-label", "Files sent");
      list.append(...files.map((f) => chip(f)));
      el.append(list);
    }
    el.append(said, meta);
    transcript.append(el);
    $("empty-chat").hidden = true;
    return { el, said, meta };
  }

  /** True when the page is scrolled to (near) its end, where new text should stay in view. */
  const atEnd = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 96;

  $("ask").addEventListener("submit", (event) => {
    event.preventDefault();
    ask();
  });
  message.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      ask();
    }
  });

  async function ask() {
    if (running || send.disabled) return;
    askError.textContent = "";
    const text = message.value.trim();
    const files = attach.files();
    if (!text && !files.length) return fail(message, "Write a message first.");
    setError(message, "");
    const model = chosen();
    // With files, the message is a list of parts, as OpenAI's API has it: the files, then the text.
    const content = files.length
      ? files.map((f) => ({ type: "file", file: { filename: f.name, file_data: f.data } })).concat(text ? [{ type: "text", text }] : [])
      : text;
    const messages = history.concat([{ role: "user", content }]);

    const asked = turn("user", "You", text, files);
    const answer = turn("assistant", model.id, "");
    answer.el.setAttribute("aria-busy", "true");
    answer.meta.textContent = "Finding a machine…";
    message.value = "";
    attach.take();
    asked.el.scrollIntoView({ block: "nearest" });
    const controller = new AbortController();
    running = controller;
    setRunning(true);
    chatStatus.textContent = model.machines > 0 ? "Sent to your machine." : "Sent to the network.";

    const started = performance.now();
    let saying = false;
    const on = {
      text(piece) {
        const follow = atEnd();
        if (!saying) {
          saying = true;
          answer.meta.textContent = "";
        }
        answer.said.textContent += piece;
        if (follow) answer.el.scrollIntoView({ block: "end" });
      },
      // A file the machine is writing: how far it has got. Its text isn't shown; a few sentences about it follow the file.
      progress(p) {
        const what = p.filename || { docx: "a Word document", pdf: "a PDF", csv: "a spreadsheet", tsv: "a spreadsheet" }[p.format] || "a file";
        answer.meta.textContent = "Writing " + what + "…" + (p.tokens > 0 ? " " + count(p.tokens) + (p.tokens === 1 ? " token" : " tokens") : "");
      },
      file(f) {
        const follow = atEnd();
        if (!saying) answer.meta.textContent = "";
        answer.meta.before(...made(f, downloads));
        if (follow) answer.el.scrollIntoView({ block: "end" });
      },
      // The web pages the machine read for the answer, which it cites by number.
      sources(list) {
        const follow = atEnd();
        answer.meta.before(cited(list));
        if (follow) answer.el.scrollIntoView({ block: "end" });
      },
    };
    // A document comes when the message asks for one ("make it a PDF").
    const body = { model: model.id, messages, stream: true, stream_options: { include_usage: true } };
    if (!noDocuments.has(model.id)) body.output_file = { format: "auto" };
    let result = await stream(body, controller.signal, on);
    if (result.noDocuments && body.output_file) {
      // The machine's n-dexed can't tell when a document is asked for: send again without, as to an older one.
      noDocuments.add(model.id);
      delete body.output_file;
      result = await stream(body, controller.signal, on);
    }
    const ended = performance.now();
    running = null;
    answer.el.removeAttribute("aria-busy");

    if (!result.text) {
      // Nothing came back: take the exchange away and put the message and its files back to send again.
      asked.el.remove();
      answer.el.remove();
      $("empty-chat").hidden = history.length > 0;
      if (!message.value) message.value = text;
      attach.putBack(files);
      setRunning(false);
      if (result.stopped) {
        chatStatus.textContent = "Stopped.";
      } else {
        askError.textContent = result.error || "The machine sent an empty answer.";
        if (result.reload) load();
      }
      message.focus();
      return;
    }

    // For a file, the answer shown is a few sentences about it; the machine gets back the file's text, which the model wrote, to change it when asked.
    const f = result.file;
    const said = f && f.file_data && typeof f.text === "string" && f.text && f.text.length <= ${PLAYGROUND_MAX_MESSAGE_LENGTH} ? f.text : result.text;
    history.push({ role: "user", content }, { role: "assistant", content: said });
    historyFileBytes += bytesOf(files);
    setRunning(false);
    const facts = [];
    const u = result.usage;
    if (u) facts.push(count(u.prompt_tokens) + " in, " + count(u.completion_tokens) + " out");
    facts.push(seconds(ended - started));
    if (result.stopped) facts.push("Stopped");
    else if (result.error) facts.push(result.error);
    else if (result.finish === "length") facts.push("Cut off at the model's limit");
    if (!result.network) facts.push("Your own machine answered, at no charge");
    answer.meta.textContent = facts.join(" · ");
    answer.meta.classList.toggle("bad", Boolean(result.error) && !result.stopped);
    chatStatus.textContent = result.stopped
      ? "Stopped."
      : result.error
        ? "The answer broke off."
        : model.id + " answered" + (f && f.file_data ? ", with " + f.filename + " to download." : ".");
    message.focus();
    if (result.network && result.requestId) priced(result.requestId, answer.meta, facts);
  }

  /**
   * Adds what an answer cost to its line, once the server has recorded the
   * request, which it does as the answer ends; then shows the credit left.
   */
  async function priced(id, meta, facts) {
    for (let i = 1; i <= 5; i++) {
      const r = await api("GET", "/v1/requests/" + encodeURIComponent(id), undefined, token);
      if (r.ok && r.body && typeof r.body.costMicros === "number") {
        meta.textContent = facts.concat(money(r.body.costMicros)).join(" · ");
        break;
      }
      if (r.status !== 404) break;
      await pause(300 * i);
    }
    await loadCredit();
  }

  stop.addEventListener("click", () => running && running.abort());

  clear.addEventListener("click", () => {
    if (running) return;
    history = [];
    historyFileBytes = 0;
    for (const url of downloads) URL.revokeObjectURL(url);
    downloads = [];
    transcript.replaceChildren();
    $("empty-chat").hidden = false;
    askError.textContent = "";
    setRunning(false);
    chatStatus.textContent = "New chat.";
    message.focus();
  });

  /** Why a request failed, for the line under the form; network says whether a machine on the network answered. */
  function problem(status, error, retryAfter, network) {
    if (status === 0) return "Could not reach the server. Check your connection and try again.";
    if (status === 402) return "Your credit has run out. Add credit on the Billing page to keep asking.";
    if (status === 429) return "That's a lot of messages at once. Try again in " + wait({ retryAfter }) + ".";
    if (error.code === "machines_busy") return "Every machine serving this model is busy. Try again in a moment.";
    if (error.code === "machine_failed") return "No machine could answer. Try again, or pick another model.";
    if (status === 404 || error.code === "no_network_machine") return "No machine on the network serves this model now. Pick another.";
    if (error.code === "no_machine_online") return "Your machine that serves this model is offline now. Pick another, or try again when it's back.";
    if (status === 413) return "This conversation is too long to send. Start a new chat.";
    const said = error.message || "";
    const old = tooOldFor(said);
    if (old && network) return "The machine on the network that took this runs a version of n-dexed too old to read " + old + ". Try again, or pick another model.";
    if (old) return "Your machine runs a version of n-dexed too old to read " + old + ". Install the newest one on it from the Downloads page, then try again.";
    const file = aboutFile(said);
    if (file) return file;
    if (said) return said.charAt(0).toUpperCase() + said.slice(1) + (/[.!?]$/.test(said) ? "" : ".");
    if (status >= 500) return "Something went wrong on our side. Try again in a moment.";
    return "The request failed (status " + status + ").";
  }

  /**
   * Sends the conversation and reads the answer as it streams, handing what
   * comes to on (readAnswer). Resolves, never rejects, to what came back:
   * { text, usage, finish, stopped, error, reload, file, sources,
   * noDocuments, network, requestId }: file is a document the machine made,
   * sources the web pages the answer cites, and noDocuments says the
   * machine refused to be asked for one.
   */
  async function stream(body, signal, on) {
    const out = {
      text: "",
      usage: null,
      finish: "",
      stopped: false,
      error: "",
      reload: false,
      file: null,
      sources: [],
      noDocuments: false,
      network: false,
      requestId: "",
    };
    let res;
    try {
      res = await fetch("/v1/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + token },
        body: JSON.stringify(body),
        signal,
      });
    } catch {
      if (signal.aborted) out.stopped = true;
      else out.error = problem(0, {});
      return out;
    }
    if (res.status === 401) {
      signOut();
      return out;
    }
    out.network = res.headers.get("x-ndexed-network") === "true";
    out.requestId = res.headers.get("x-request-id") || "";
    if (!(res.headers.get("content-type") || "").startsWith("text/event-stream")) {
      const data = await res.json().catch(() => null);
      const error = (data && data.error) || {};
      out.error = problem(res.status, error, Number(res.headers.get("retry-after")) || 0, out.network);
      // The credit ran out, or the model's machines left: show what is true now.
      out.reload = res.status === 402 || res.status === 404 || error.code === "no_network_machine" || error.code === "no_machine_online";
      out.noDocuments = res.status === 400 && /output_file/.test(error.message || "");
      return out;
    }
    return readAnswer(res, signal, on, out);
  }

  // Machines join and leave the network: look again every half minute while
  // the page is in view, and on coming back to it.
  setInterval(() => {
    if (document.visibilityState === "visible" && !running) load();
  }, 30000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && loaded && Date.now() - loadedAt > 15000) load();
  });

  load();
`;

const API_KEYS = `
  const token = session.get();
  if (!token) {
    location.replace("/login");
    return;
  }
  function signOut() {
    session.clear();
    location.replace("/login");
  }
  $("logout").addEventListener("click", signOut);

  const max = Number($("key-count").dataset.max) || Infinity;
  const form = $("create");
  const name = $("key-name");
  const submit = $("create-submit");
  const createError = $("create-error");
  const listStatus = $("list-status");
  let keys = [];
  let verified = true;
  let loaded = false;
  clearOnInput([name]);

  async function load() {
    const [k, a, m] = await Promise.all([
      api("GET", "/v1/account/api-keys", undefined, token),
      api("GET", "/v1/account", undefined, token),
      api("GET", "/v1/memories?all=true", undefined, token),
    ]);
    if (k.status === 401 || a.status === 401) return signOut();
    if (!k.ok || !k.body) {
      // A failed refresh keeps showing what was loaded before.
      if (loaded) return;
      $("loading").hidden = true;
      $("load-error").textContent = trouble(k, "Could not load your API keys");
      return;
    }
    keys = k.body.data;
    if (a.ok && a.body) {
      verified = a.body.emailVerified;
      memoryOn = a.body.memory !== false;
    }
    if (m.ok && m.body) {
      memories = m.body.data;
      $("memory-error").textContent = "";
    } else {
      $("memory-error").textContent = trouble(m, "Could not load what the models remember");
    }
    loaded = true;
    render();
    renderMemory();
  }

  // ---- memory ----

  const memoryStatus = $("memory-status");
  const memorySwitch = $("memory-switch");
  let memories = [];
  let memoryOn = true;

  function renderMemory() {
    memorySwitch.setAttribute("aria-checked", String(memoryOn));
    $("memory-count").textContent = memories.length === 1 ? "1 fact" : count(memories.length) + " facts";
    $("no-memories").hidden = memories.length > 0;
    $("forget-all").hidden = memories.length === 0;
    // By user: requests without a user first, then each user's.
    const users = [...new Set(memories.map((x) => x.user))].sort((a, b) => (a === null ? -1 : b === null ? 1 : a.localeCompare(b)));
    $("memories").replaceChildren(
      ...users.map((user) => {
        const group = make("div");
        const heading = make("h3", "", user === null ? "Requests without a user" : "User ");
        if (user !== null) heading.append(make("code", "", user));
        const wrap = make("div", "table-wrap");
        const table = make("table");
        const head = make("thead");
        const hr = make("tr");
        for (const [text, cls] of [["Fact", ""], ["Learned", "opt"], ["", ""]]) {
          const th = make("th", cls);
          th.scope = "col";
          if (text) th.textContent = text;
          else th.append(make("span", "sr", "Actions"));
          hr.append(th);
        }
        head.append(hr);
        const body = make("tbody");
        body.append(...memories.filter((x) => x.user === user).reverse().map(memoryRow));
        table.append(head, body);
        wrap.append(table);
        group.append(heading, wrap);
        return group;
      }),
    );
  }

  function memoryRow(x) {
    const tr = make("tr");
    const fact = make("td", "", x.fact);
    const learned = make("td", "opt");
    learned.append(time(x.createdAt, ago(x.createdAt)));
    const act = make("td", "act");
    const forget = make("button", "secondary danger-text", "Forget");
    forget.type = "button";
    forget.setAttribute("aria-label", "Forget: " + x.fact);
    forget.addEventListener("click", async () => {
      if (forget.disabled) return;
      busy(forget, "Forgetting…");
      const r = await api("DELETE", "/v1/memories/" + encodeURIComponent(x.id), undefined, token);
      if (r.status === 401) return signOut();
      // Already gone, perhaps from another tab: the same outcome.
      if (!r.ok && r.status !== 404) {
        idle(forget);
        $("memory-error").textContent = trouble(r, "Could not forget the fact");
        return;
      }
      memories = memories.filter((y) => y.id !== x.id);
      renderMemory();
      memoryStatus.textContent = "Forgot it.";
      $("memory-title").focus();
    });
    act.append(forget);
    tr.append(fact, learned, act);
    return tr;
  }

  memorySwitch.addEventListener("click", async () => {
    if (memorySwitch.disabled) return;
    const on = !memoryOn;
    memorySwitch.disabled = true;
    $("memory-error").textContent = "";
    const r = await api("PATCH", "/v1/account", { memory: on }, token);
    memorySwitch.disabled = false;
    if (r.status === 401) return signOut();
    if (!r.ok || !r.body) {
      $("memory-error").textContent = trouble(r, on ? "Could not turn memory on" : "Could not turn memory off");
      return;
    }
    memoryOn = r.body.memory !== false;
    renderMemory();
    memoryStatus.textContent = memoryOn ? "Memory is on." : "Memory is off.";
  });

  const askToForget = confirmer(
    $("forget-dialog"),
    { text: $("forget-text"), error: $("forget-error"), cancel: $("forget-cancel"), confirm: $("forget-confirm"), busyLabel: "Forgetting…" },
    $("memory-title"),
  );
  $("forget-all").addEventListener("click", (event) => {
    askToForget(
      "The models forget all " + (memories.length === 1 ? "1 fact" : count(memories.length) + " facts") + " they learned, about everyone. This can't be undone.",
      async () => {
        const r = await api("DELETE", "/v1/memories?all=true", undefined, token);
        if (r.status === 401) {
          signOut();
          return "";
        }
        if (!r.ok) return trouble(r, "Could not forget the facts");
        memories = [];
        renderMemory();
        memoryStatus.textContent = "Forgot everything.";
        return "";
      },
      event.currentTarget,
    );
  });

  const FULL = "Your account has as many keys as it can have. Revoke one to create another.";

  function render() {
    $("loading").hidden = true;
    $("load-error").textContent = "";
    $("main").hidden = false;
    $("keys").replaceChildren(...keys.map(row));
    $("keys-table").hidden = keys.length === 0;
    $("no-keys").hidden = keys.length > 0;
    $("key-count").textContent = keys.length + " of " + max + " keys";

    const locked = $("create-locked");
    const full = keys.length >= max;
    form.hidden = !verified || full;
    locked.hidden = verified && !full;
    if (!verified) locked.replaceChildren("Verify your email address to create keys. ", link("/account", "Go to your account"));
    else if (full) locked.textContent = FULL;
  }

  function row(k) {
    const tr = make("tr");
    // The name, and below it the start of the key, to match it with the one a program has.
    const th = make("th", "", k.name);
    th.scope = "row";
    th.append(make("code", "prefix", k.prefix + "…"));
    const created = make("td", "opt");
    created.append(time(k.createdAt, day(k.createdAt)));
    const used = make("td", k.lastUsedAt ? "" : "never");
    used.append(k.lastUsedAt ? time(k.lastUsedAt, ago(k.lastUsedAt)) : "Never");
    const act = make("td", "act");
    const revoke = make("button", "secondary danger-text", "Revoke");
    revoke.type = "button";
    revoke.setAttribute("aria-label", "Revoke " + k.name);
    revoke.addEventListener("click", () => askRevoke(k, revoke));
    act.append(revoke);
    tr.append(th, created, used, act);
    return tr;
  }

  const askToRevoke = confirmer(
    $("revoke-dialog"),
    { text: $("revoke-text"), error: $("revoke-error"), cancel: $("revoke-cancel"), confirm: $("revoke-confirm"), busyLabel: "Revoking…" },
    $("list-title"),
  );
  function askRevoke(k, button) {
    askToRevoke(
      "“" + k.name + "” (" + k.prefix + "…) stops working at once: programs and machines that use it are refused until they are given another key. This can't be undone.",
      async () => {
        const r = await api("DELETE", "/v1/account/api-keys/" + encodeURIComponent(k.id), undefined, token);
        if (r.status === 401) {
          signOut();
          return "";
        }
        // Already gone, perhaps from another tab: the same outcome.
        if (!r.ok && r.status !== 404) return trouble(r, "Could not revoke the key");
        keys = keys.filter((x) => x.id !== k.id);
        render();
        listStatus.textContent = "Revoked " + k.name + ".";
        return "";
      },
      button,
    );
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    createError.textContent = "";
    const label = name.value.trim();
    if (!label) return fail(name, "Give the key a name.");
    busy(submit, "Creating…");
    const r = await api("POST", "/v1/account/api-keys", { name: label }, token);
    idle(submit);
    if (r.status === 401) return signOut();
    if (r.ok && r.body && r.body.key) {
      keys.push(r.body.apiKey);
      name.value = "";
      $("new-key-name").textContent = r.body.apiKey.name;
      $("new-key-value").textContent = r.body.key;
      $("new-key").hidden = false;
      render();
      $("copy-key").focus();
      return;
    }
    if (r.error.code === "email_not_verified") {
      verified = false;
      return render();
    }
    if (r.error.code === "api_key_limit") {
      createError.textContent = FULL;
      return load();
    }
    createError.textContent = trouble(r, "Could not create the key");
  });

  $("copy-key").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const value = $("new-key-value");
    try {
      await navigator.clipboard.writeText(value.textContent);
      button.textContent = "Copied";
      $("copy-status").textContent = "API key copied.";
    } catch {
      // No clipboard access: select the key so it can be copied by hand.
      const range = document.createRange();
      range.selectNodeContents(value);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      button.textContent = "Selected";
      $("copy-status").textContent = "API key selected. Copy it with your keyboard.";
    }
    setTimeout(() => (button.textContent = "Copy"), 2000);
  });

  // The secret leaves the page once it has been copied.
  $("new-key-done").addEventListener("click", () => {
    $("new-key-value").textContent = "";
    $("new-key").hidden = true;
    (form.hidden ? $("list-title") : name).focus();
  });

  load();
`;

const ADMIN = `
  const token = session.get();
  if (!token) {
    location.replace("/login?next=/admin");
    return;
  }
  function signOut() {
    session.clear();
    location.replace("/login");
  }
  $("logout").addEventListener("click", signOut);

  const rows = $("rows");
  const search = $("search");
  const status = $("status");
  const listStatus = $("list-status");
  /** Every machine, removed ones included, each with the text search looks in. */
  let machines = [];
  let loadedAt = 0;
  let loading = null;
  /** The column the table is sorted by: newest first until a header is chosen. */
  let sort = { key: "added", descending: true };

  const removed = (m) => m.status === "deleted";
  /** Which machines each choice of the status filter shows. */
  const FILTERS = {
    "": (m) => !removed(m),
    online: (m) => m.status === "online",
    offline: (m) => m.status === "offline",
    pending: (m) => m.status === "pending",
    paused: (m) => !removed(m) && !m.enabled,
    network: (m) => !removed(m) && m.serveNetwork,
    removed,
    all: () => true,
  };
  const RANK = { online: 0, pending: 1, offline: 2, deleted: 3 };
  const text = (a, b) => a.localeCompare(b, "en", { sensitivity: "base" });
  const SORTS = {
    name: (a, b) => text(a.name, b.name),
    owner: (a, b) => text(a.owner.email || "~", b.owner.email || "~"),
    status: (a, b) => RANK[a.status] - RANK[b.status] || Number(b.enabled) - Number(a.enabled),
    requests: (a, b) => a.usage.requests - b.usage.requests,
    tokens: (a, b) => a.usage.totalTokens - b.usage.totalTokens,
    added: (a, b) => a.createdAt.localeCompare(b.createdAt),
  };
  /** Columns of words start A to Z; columns of numbers and dates, largest or newest first. */
  const FIRST_DESCENDING = new Set(["requests", "tokens", "added"]);

  const plural = (n, one, many) => count(n) + " " + (n === 1 ? one : many);

  /** Fetches every machine and shows them; one fetch at a time. */
  function load() {
    loading ??= (async () => {
      const r = await api("GET", "/v1/admin/machines?includeRemoved=true", undefined, token);
      loading = null;
      if (r.status === 401) return signOut();
      $("loading").hidden = true;
      if (r.status === 403) {
        session.admin(false);
        $("main").hidden = true;
        $("denied").hidden = false;
        return;
      }
      if (!r.ok || !r.body) {
        // A failed refresh keeps showing what was loaded before.
        if (loadedAt) return void (listStatus.textContent = trouble(r, "Could not refresh"));
        $("load-error").textContent = trouble(r, "Could not load the machines");
        return;
      }
      session.admin(true);
      machines = r.body.data.map((m) => ({
        ...m,
        haystack: [m.name, m.id, m.endpoint, m.owner.email || "", m.owner.name || "", m.owner.id, ...m.models].join(" ").toLowerCase(),
      }));
      loadedAt = Date.now();
      $("load-error").textContent = "";
      $("main").hidden = false;
      tiles();
      counts();
      render();
      stamp();
    })();
    return loading;
  }

  function tiles() {
    const live = machines.filter(FILTERS[""]);
    const n = (keep) => live.filter(keep).length;
    $("t-machines").textContent = count(live.length);
    $("t-accounts").textContent = "from " + plural(new Set(live.map((m) => m.owner.id)).size, "account", "accounts") + ", " + count(n(FILTERS.paused)) + " paused";
    $("t-online").textContent = count(n(FILTERS.online));
    $("t-busy").textContent = count(n((m) => m.busy)) + " serving a request now";
    $("t-offline").textContent = count(n(FILTERS.offline));
    $("t-pending").textContent = count(n(FILTERS.pending)) + " not checked yet";
    $("t-network").textContent = count(n(FILTERS.network));
    $("t-network-online").textContent = count(n((m) => FILTERS.network(m) && m.enabled && m.status === "online")) + " of them online and not paused";
  }

  /** Each choice of the status filter says how many machines it has. */
  function counts() {
    for (const option of status.options) {
      option.dataset.label ??= option.textContent;
      option.textContent = option.dataset.label + " (" + count(machines.filter(FILTERS[option.value]).length) + ")";
    }
  }

  function render() {
    const query = search.value.trim().toLowerCase();
    const keep = FILTERS[status.value] || FILTERS[""];
    const shown = machines.filter((m) => keep(m) && (!query || m.haystack.includes(query)));
    const compare = SORTS[sort.key];
    const direction = sort.descending ? -1 : 1;
    shown.sort((a, b) => direction * compare(a, b) || b.createdAt.localeCompare(a.createdAt));
    rows.replaceChildren(...shown.map(row));

    const none = $("none");
    none.hidden = shown.length > 0;
    none.textContent = machines.length === 0 ? "No machines are enrolled yet." : "No machine matches.";
    const total = machines.filter(keep).length;
    $("shown").textContent = shown.length === total ? plural(total, "machine", "machines") : count(shown.length) + " of " + count(total) + " shown";
    for (const th of document.querySelectorAll("th[data-sort]")) {
      if (th.dataset.sort === sort.key) th.setAttribute("aria-sort", sort.descending ? "descending" : "ascending");
      else th.removeAttribute("aria-sort");
    }
  }

  function state(label, kind) {
    return make("span", "state " + kind, label);
  }

  function row(m) {
    const tr = make("tr");
    if (removed(m)) tr.className = "gone";

    const machine = make("th");
    machine.scope = "row";
    machine.append(make("span", "cell-main", m.name), make("code", "cell-sub", m.endpoint));

    const owner = make("td", "owner");
    owner.append(make("span", "cell-main address", m.owner.email || "Account deleted"));
    if (m.owner.name) owner.append(make("span", "cell-sub", m.owner.name));

    const states = make("span", "states");
    if (removed(m)) states.append(state("Removed", "off"));
    else if (m.status === "online") states.append(state("Online", "ok"));
    else if (m.status === "offline") states.append(state("Offline", "bad"));
    else states.append(state("Not checked yet", "wait"));
    if (!removed(m) && !m.enabled) states.append(state("Paused", "off"));
    if (m.busy) states.append(state("Busy", "busy"));
    if (!removed(m) && m.serveNetwork) states.append(state("Network", "net"));
    // When it was last seen working, unless that is now.
    const h = m.health;
    const health = make("td");
    health.append(states);
    const when = make("span", "cell-sub");
    if (removed(m)) {
      if (m.deletedAt) when.append("removed ", time(m.deletedAt, ago(m.deletedAt)));
    } else if (m.status !== "online") {
      if (h.lastOnlineAt) when.append("last online ", time(h.lastOnlineAt, ago(h.lastOnlineAt)));
      else when.append("never online");
    }
    if (when.childNodes.length) health.append(when);
    if (!removed(m) && m.status !== "online" && h.lastError) health.title = h.lastError;

    const models = make("td", "models", m.models.length ? m.models.join(", ") : "None yet");
    if (!m.models.length) models.classList.add("quiet");

    const added = make("td", "opt when");
    added.append(time(m.createdAt, day(m.createdAt)));

    tr.append(
      machine,
      owner,
      health,
      models,
      make("td", "num opt", count(m.usage.requests)),
      make("td", "num", count(m.usage.totalTokens)),
      added,
    );
    return tr;
  }

  /** How long ago the list was loaded, kept current while the page is open. */
  function stamp() {
    if (loadedAt) $("updated").textContent = "Updated " + ago(new Date(loadedAt).toISOString());
  }
  setInterval(stamp, 30_000);

  search.addEventListener("input", render);
  status.addEventListener("change", render);
  for (const th of document.querySelectorAll("th[data-sort]")) {
    th.querySelector("button").addEventListener("click", () => {
      const key = th.dataset.sort;
      sort = key === sort.key ? { key, descending: !sort.descending } : { key, descending: FIRST_DESCENDING.has(key) };
      render();
    });
  }
  $("refresh").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    if (button.disabled) return;
    busy(button, "Refreshing…");
    listStatus.textContent = "";
    await load();
    idle(button);
    if (!listStatus.textContent) listStatus.textContent = "Refreshed: " + plural(machines.filter(FILTERS[""]).length, "machine", "machines") + ".";
  });

  load();
`;

const USERS = `
  const token = session.get();
  if (!token) {
    location.replace("/login?next=/users");
    return;
  }
  function signOut() {
    session.clear();
    location.replace("/login");
  }
  $("logout").addEventListener("click", signOut);

  const rows = $("rows");
  const search = $("search");
  const filter = $("filter");
  const listStatus = $("list-status");
  /** Every account, each with the text search looks in. */
  let users = [];
  let loadedAt = 0;
  let loading = null;
  /** The column the table is sorted by: newest first until a header is chosen. */
  let sort = { key: "joined", descending: true };

  const DAY = 86400000;
  const within = (u, days) => loadedAt - Date.parse(u.createdAt) <= days * DAY;
  /** Which accounts each choice of the filter shows. */
  const FILTERS = {
    "": () => true,
    verified: (u) => Boolean(u.emailVerifiedAt),
    unverified: (u) => !u.emailVerifiedAt,
    machines: (u) => u.machines > 0,
    credit: (u) => u.balanceMicros > 0,
    payouts: (u) => u.payoutAccount,
    admins: (u) => u.admin,
  };
  const text = (a, b) => a.localeCompare(b, "en", { sensitivity: "base" });
  const SORTS = {
    email: (a, b) => text(a.email, b.email),
    machines: (a, b) => a.machines - b.machines || a.onlineMachines - b.onlineMachines,
    credit: (a, b) => a.balanceMicros - b.balanceMicros,
    joined: (a, b) => a.createdAt.localeCompare(b.createdAt),
  };
  /** Columns of words start A to Z; columns of numbers and dates, largest or newest first. */
  const FIRST_DESCENDING = new Set(["machines", "credit", "joined"]);

  const plural = (n, one, many) => count(n) + " " + (n === 1 ? one : many);
  // Credit is in micros (millionths of a dollar), shown exactly.
  const places = (micros) => Math.max(2, String(Math.abs(micros) % 1000000).padStart(6, "0").replace(/0+$/, "").length);
  /** "$25.00", "$0.000112", "−$0.50". */
  function money(micros) {
    const abs = Math.abs(micros);
    const fraction = String(abs % 1000000).padStart(6, "0").slice(0, places(micros));
    return (micros < 0 ? "\\u2212" : "") + "$" + count(Math.floor(abs / 1000000)) + "." + fraction;
  }

  /** Fetches every account and shows them; one fetch at a time. */
  function load() {
    loading ??= (async () => {
      const r = await api("GET", "/v1/admin/users", undefined, token);
      loading = null;
      if (r.status === 401) return signOut();
      $("loading").hidden = true;
      if (r.status === 403) {
        session.admin(false);
        $("main").hidden = true;
        $("denied").hidden = false;
        return;
      }
      if (!r.ok || !r.body) {
        // A failed refresh keeps showing what was loaded before.
        if (loadedAt) return void (listStatus.textContent = trouble(r, "Could not refresh"));
        $("load-error").textContent = trouble(r, "Could not load the accounts");
        return;
      }
      session.admin(true);
      users = r.body.data.map((u) => ({ ...u, haystack: [u.email, u.name, u.id, u.pendingEmail || ""].join(" ").toLowerCase() }));
      loadedAt = Date.now();
      $("load-error").textContent = "";
      $("main").hidden = false;
      tiles();
      counts();
      render();
      stamp();
    })();
    return loading;
  }

  function tiles() {
    const n = (keep) => users.filter(keep).length;
    $("t-users").textContent = count(users.length);
    $("t-verified").textContent = count(n(FILTERS.verified)) + " verified";
    $("t-week").textContent = count(n((u) => within(u, 7)));
    $("t-month").textContent = count(n((u) => within(u, 30))) + " in 30 days";
    $("t-owners").textContent = count(n(FILTERS.machines));
    $("t-online").textContent = count(n((u) => u.onlineMachines > 0)) + " with one online now";
    $("t-credit").textContent = count(n(FILTERS.credit));
    $("t-credit-total").textContent = money(users.reduce((sum, u) => sum + Math.max(0, u.balanceMicros), 0)) + " in all";
  }

  /** Each choice of the filter says how many accounts it has. */
  function counts() {
    for (const option of filter.options) {
      option.dataset.label ??= option.textContent;
      option.textContent = option.dataset.label + " (" + count(users.filter(FILTERS[option.value]).length) + ")";
    }
  }

  function render() {
    const query = search.value.trim().toLowerCase();
    const keep = FILTERS[filter.value] || FILTERS[""];
    const shown = users.filter((u) => keep(u) && (!query || u.haystack.includes(query)));
    const compare = SORTS[sort.key];
    const direction = sort.descending ? -1 : 1;
    shown.sort((a, b) => direction * compare(a, b) || b.createdAt.localeCompare(a.createdAt));
    rows.replaceChildren(...shown.map(row));

    const none = $("none");
    none.hidden = shown.length > 0;
    none.textContent = users.length === 0 ? "Nobody has signed up yet." : "No account matches.";
    const total = users.filter(keep).length;
    $("shown").textContent = shown.length === total ? plural(total, "account", "accounts") : count(shown.length) + " of " + count(total) + " shown";
    for (const th of document.querySelectorAll("th[data-sort]")) {
      if (th.dataset.sort === sort.key) th.setAttribute("aria-sort", sort.descending ? "descending" : "ascending");
      else th.removeAttribute("aria-sort");
    }
  }

  const state = (label, kind) => make("span", "state " + kind, label);

  function row(u) {
    const tr = make("tr");

    const who = make("th", "owner");
    who.scope = "row";
    who.append(make("span", "cell-main address", u.email));
    if (u.name) who.append(make("span", "cell-sub", u.name));
    if (u.pendingEmail) who.append(make("span", "cell-sub", "Changing to " + u.pendingEmail));
    who.append(make("code", "cell-sub", u.id));

    const states = make("span", "states");
    states.append(u.emailVerifiedAt ? state("Verified", "ok") : state("Not verified", "wait"));
    if (u.admin) states.append(state("Admin", "net"));
    if (u.payoutAccount) states.append(state("Payouts started", "off"));
    const status = make("td");
    status.append(states);

    const machines = make("td", "num quiet", "0");
    if (u.machines > 0) {
      machines.className = "num";
      machines.replaceChildren(make("span", "cell-main", count(u.machines)), make("span", "cell-sub", count(u.onlineMachines) + " online"));
    }

    const credit = make("td", "num", money(u.balanceMicros));
    if (u.balanceMicros === 0) credit.classList.add("quiet");

    const joined = make("td", "when");
    joined.append(time(u.createdAt, day(u.createdAt)), make("span", "cell-sub", ago(u.createdAt)));

    tr.append(who, status, machines, credit, joined);
    return tr;
  }

  /** How long ago the list was loaded, kept current while the page is open. */
  function stamp() {
    if (loadedAt) $("updated").textContent = "Updated " + ago(new Date(loadedAt).toISOString());
  }
  setInterval(stamp, 30_000);

  search.addEventListener("input", render);
  filter.addEventListener("change", render);
  for (const th of document.querySelectorAll("th[data-sort]")) {
    th.querySelector("button").addEventListener("click", () => {
      const key = th.dataset.sort;
      sort = key === sort.key ? { key, descending: !sort.descending } : { key, descending: FIRST_DESCENDING.has(key) };
      render();
    });
  }
  $("refresh").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    if (button.disabled) return;
    busy(button, "Refreshing…");
    listStatus.textContent = "";
    await load();
    idle(button);
    if (!listStatus.textContent) listStatus.textContent = "Refreshed: " + plural(users.length, "account", "accounts") + ".";
  });

  load();
`;

const CUSTOMERS = `
  const token = session.get();
  if (!token) {
    location.replace("/login?next=/customers");
    return;
  }
  function signOut() {
    session.clear();
    location.replace("/login");
  }
  $("logout").addEventListener("click", signOut);

  const form = $("add");
  const name = $("customer-name");
  const contact = $("contact");
  const notes = $("notes");
  const submit = $("add-submit");
  const addError = $("add-error");
  const listStatus = $("list-status");
  const detail = $("detail");
  const statusButton = $("detail-status");
  let customers = [];
  let totals = { customers: 0, active: 0, routers: 0, machines: 0 };
  let loaded = false;
  // The id of the customer whose details show, if any, and the customer as last loaded.
  let shown = null;
  let current = null;
  clearOnInput([name, contact]);

  const path = (id) => "/v1/admin/customers/" + encodeURIComponent(id);

  async function load() {
    const r = await api("GET", "/v1/admin/customers", undefined, token);
    if (r.status === 401) return signOut();
    if (r.status === 403) {
      session.admin(false);
      $("loading").hidden = true;
      $("main").hidden = true;
      $("denied").hidden = false;
      return;
    }
    if (!r.ok || !r.body) {
      // A failed refresh keeps showing what was loaded before.
      if (loaded) return;
      $("loading").hidden = true;
      $("load-error").textContent = trouble(r, "Could not load the customers");
      return;
    }
    session.admin(true);
    customers = r.body.data;
    totals = r.body.totals;
    loaded = true;
    render();
  }

  function render() {
    $("loading").hidden = true;
    $("load-error").textContent = "";
    $("main").hidden = false;
    $("total-machines").textContent = count(totals.machines);
    $("total-routers").textContent = count(totals.routers);
    $("total-customers").textContent = count(totals.customers);
    $("total-active").textContent = count(totals.active) + " active";
    $("customers").replaceChildren(...customers.map(row));
    $("customers-table").hidden = customers.length === 0;
    $("no-customers").hidden = customers.length > 0;
  }

  function state(text, kind) {
    return make("span", "state " + kind, text);
  }
  function button(text, label, onClick) {
    const b = make("button", "secondary", text);
    b.type = "button";
    b.setAttribute("aria-label", label);
    b.addEventListener("click", () => onClick(b));
    return b;
  }

  function row(c) {
    const tr = make("tr");
    // The name, and below it the start of its key and its contact.
    const th = make("th", "", c.name);
    th.scope = "row";
    th.append(make("code", "prefix", c.licensePrefix + "…"));
    if (c.contactEmail) th.append(make("span", "prefix", c.contactEmail));
    const status = make("td");
    status.append(c.status === "active" ? state("Active", "ok") : state("Suspended", "bad"));
    const last = make("td", c.lastReportAt ? "opt" : "opt never");
    last.append(c.lastReportAt ? time(c.lastReportAt, ago(c.lastReportAt)) : "Never");
    // Its details hold what can be done with it.
    const act = make("td", "act");
    act.append(button("Details", "Details of " + c.name, () => details(c.id, true)));
    tr.append(th, status, make("td", "num", count(c.machines)), make("td", "num opt", count(c.routers)), last, act);
    return tr;
  }

  /** After a change: the list, and the details when they show this customer. */
  async function refresh(id) {
    await load();
    if (shown === id) await details(id, false);
  }

  async function details(id, focus) {
    shown = id;
    const r = await api("GET", path(id), undefined, token);
    if (r.status === 401) return signOut();
    // Another customer was opened meanwhile.
    if (shown !== id) return;
    detail.hidden = false;
    current = r.ok && r.body ? r.body.customer : null;
    $("detail-actions").hidden = !current;
    if (!r.ok || !r.body) {
      $("detail-title").textContent = "Customer";
      $("detail-meta").textContent = "";
      $("detail-notes").hidden = true;
      $("routers").replaceChildren();
      $("days").replaceChildren();
      $("detail-error").textContent = r.status === 404 ? "This customer no longer exists." : trouble(r, "Could not load the customer");
    } else {
      const c = r.body.customer;
      $("detail-error").textContent = "";
      $("detail-title").textContent = c.name;
      const meta = [c.status === "active" ? "Active" : "Suspended", "added " + day(c.createdAt), "key " + c.licensePrefix + "…"];
      if (c.contactEmail) meta.unshift(c.contactEmail);
      $("detail-meta").textContent = meta.join(" · ");
      $("detail-notes").textContent = c.notes || "";
      $("detail-notes").hidden = !c.notes;
      statusButton.textContent = c.status === "active" ? "Suspend" : "Resume";
      statusButton.className = c.status === "active" ? "secondary danger-text" : "secondary";

      const routers = r.body.routers;
      $("routers").replaceChildren(...routers.map(routerRow));
      $("routers-table").hidden = routers.length === 0;
      $("no-routers").hidden = routers.length > 0;
      // Newest first.
      const days = r.body.days.slice().reverse();
      $("days").replaceChildren(...days.map(dayRow));
      $("days-table").hidden = days.length === 0;
      $("no-days").hidden = days.length > 0;
    }
    if (focus) $("detail-title").focus();
  }

  function routerRow(x) {
    const tr = make("tr");
    const th = make("th");
    th.scope = "row";
    th.append(make("code", "", x.id));
    const last = make("td");
    last.append(time(x.lastReportAt, ago(x.lastReportAt)));
    // A router silent for a day no longer counts toward the customer's machines.
    if (!x.counted) last.append(" (not counted)");
    tr.append(th, make("td", "num", count(x.machines)), make("td", x.version ? "opt" : "opt never", x.version || "Unknown"), last);
    return tr;
  }

  function dayRow(d) {
    const tr = make("tr");
    const th = make("th", "", new Date(d.date + "T00:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }));
    th.scope = "row";
    tr.append(th, make("td", "num", count(d.machines)));
    return tr;
  }

  statusButton.addEventListener("click", () => current && askStatus(current, statusButton));
  $("detail-key").addEventListener("click", () => current && askReplace(current, $("detail-key")));
  $("detail-delete").addEventListener("click", () => current && askDelete(current, $("detail-delete")));

  $("detail-close").addEventListener("click", () => {
    shown = null;
    detail.hidden = true;
    $("list-title").focus();
  });

  // One dialog asks before each action: its title and button change with it.
  const parts = { text: $("confirm-text"), error: $("confirm-error"), cancel: $("confirm-cancel"), confirm: $("confirm-ok"), busyLabel: "" };
  const ask = confirmer($("confirm-dialog"), parts, $("list-title"));
  // Where focus goes once the dialog has closed, when not back to its button.
  let focusAfter = null;
  $("confirm-dialog").addEventListener("close", () => {
    if (focusAfter) focusAfter.focus();
    focusAfter = null;
  });
  function confirmWith(o, from) {
    $("confirm-title").textContent = o.title;
    delete parts.confirm.dataset.label;
    parts.confirm.textContent = o.label;
    parts.confirm.className = o.danger ? "danger" : "primary";
    parts.busyLabel = o.busy;
    ask(o.message, o.run, from);
  }
  /** Sends a change: { r } when it is done, else { problem }, what went wrong, for the dialog. */
  async function change(method, url, body, what) {
    const r = await api(method, url, body, token);
    if (r.status === 401) {
      signOut();
      return { problem: "" };
    }
    return r.ok ? { r } : { problem: trouble(r, what) };
  }

  function askStatus(c, from) {
    const suspend = c.status === "active";
    confirmWith(
      {
        title: suspend ? "Suspend this customer?" : "Resume this customer?",
        label: suspend ? "Suspend" : "Resume",
        busy: suspend ? "Suspending…" : "Resuming…",
        danger: suspend,
        message: suspend
          ? "The license key of “" + c.name + "” is refused until you resume it: its routers can't report machines or download n-dexed."
          : "The license key of “" + c.name + "” works again.",
        run: async () => {
          const { r, problem } = await change("PATCH", path(c.id), { status: suspend ? "suspended" : "active" }, suspend ? "Could not suspend it" : "Could not resume it");
          if (!r) return problem;
          listStatus.textContent = (suspend ? "Suspended " : "Resumed ") + c.name + ".";
          await refresh(c.id);
          return "";
        },
      },
      from,
    );
  }

  function askReplace(c, from) {
    confirmWith(
      {
        title: "Make a new license key?",
        label: "Make a new key",
        busy: "Making…",
        danger: true,
        message:
          "The key of “" + c.name + "” (" + c.licensePrefix + "…) stops working at once. Its routers stop reporting until their admins enter the new key, which is shown once.",
        run: async () => {
          const { r, problem } = await change("POST", path(c.id) + "/license", undefined, "Could not make a new key");
          if (!r) return problem;
          showKey(r.body.customer.name, r.body.licenseKey);
          focusAfter = $("copy-key");
          await refresh(c.id);
          return "";
        },
      },
      from,
    );
  }

  function askDelete(c, from) {
    confirmWith(
      {
        title: "Delete this customer?",
        label: "Delete customer",
        busy: "Deleting…",
        danger: true,
        message:
          "“" + c.name + "”, its license key and its routers' reports are deleted, and its routers can no longer report or download n-dexed. " +
          "This can't be undone: to stop it for now, suspend it instead.",
        run: async () => {
          const r = await api("DELETE", path(c.id), undefined, token);
          if (r.status === 401) {
            signOut();
            return "";
          }
          // Already gone, perhaps from another tab: the same outcome.
          if (!r.ok && r.status !== 404) return trouble(r, "Could not delete it");
          if (shown === c.id) {
            shown = null;
            detail.hidden = true;
          }
          // Its button went with the details.
          focusAfter = $("list-title");
          listStatus.textContent = "Deleted " + c.name + ".";
          await load();
          return "";
        },
      },
      from,
    );
  }

  function showKey(customer, key) {
    $("new-key-name").textContent = customer;
    $("new-key-value").textContent = key;
    $("new-key").hidden = false;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    addError.textContent = "";
    const company = name.value.trim();
    const email = contact.value.trim();
    const problems = [];
    if (!company) problems.push([name, "Enter the company's name."]);
    if (email && contact.validity.typeMismatch) problems.push([contact, "Enter a valid email address, like name@example.com."]);
    if (report(problems)) return;
    const body = { name: company };
    if (email) body.contactEmail = email;
    if (notes.value.trim()) body.notes = notes.value.trim();
    busy(submit, "Adding…");
    const r = await api("POST", "/v1/admin/customers", body, token);
    idle(submit);
    if (r.status === 401) return signOut();
    if (r.ok && r.body && r.body.licenseKey) {
      form.reset();
      showKey(r.body.customer.name, r.body.licenseKey);
      $("copy-key").focus();
      listStatus.textContent = "Added " + r.body.customer.name + ".";
      await load();
      return;
    }
    addError.textContent = trouble(r, "Could not add the customer");
  });

  $("copy-key").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const value = $("new-key-value");
    try {
      await navigator.clipboard.writeText(value.textContent);
      button.textContent = "Copied";
      $("copy-status").textContent = "License key copied.";
    } catch {
      // No clipboard access: select the key so it can be copied by hand.
      const range = document.createRange();
      range.selectNodeContents(value);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      button.textContent = "Selected";
      $("copy-status").textContent = "License key selected. Copy it with your keyboard.";
    }
    setTimeout(() => (button.textContent = "Copy"), 2000);
  });

  // The secret leaves the page once it has been copied.
  $("new-key-done").addEventListener("click", () => {
    $("new-key-value").textContent = "";
    $("new-key").hidden = true;
    name.focus();
  });

  load();
`;

/**
 * What the messages and inbox pages share, after MANAGE_HELPERS: a
 * conversation's messages as items of a list, and following a link to a
 * conversation within the page.
 */
const THREAD_HELPERS = `
  const CONVERSATION_ID = /^conv_[0-9a-f]{20}$/;
  const plural = (n, one, many) => count(n) + " " + (n === 1 ? one : many);
  const state = (label, kind) => make("span", "state " + kind, label);

  /** One message: who wrote it (who names them), when, and what, as written. */
  function note(m, who) {
    const li = make("li", "note " + (m.from === "admin" ? "from-admin" : "from-user"));
    const head = make("p", "note-head");
    head.append(make("span", "note-who", who(m)), time(m.createdAt, moment(m.createdAt)));
    li.append(head, make("p", "note-body", m.body));
    return li;
  }

  /** A link that opens a conversation on this page; with a modifier key, the browser opens it as usual. */
  function opener(href, text, open) {
    const a = link(href, text);
    a.addEventListener("click", (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      open();
    });
    return a;
  }

  /** The conversation the address names, if any. */
  function linkedConversation() {
    const id = new URLSearchParams(location.search).get("id");
    return id && CONVERSATION_ID.test(id) ? id : null;
  }

  /** Where a 400 points, by the field its message names. */
  function fieldOf(r, fields) {
    if (r.status !== 400) return null;
    const message = r.error.message || "";
    for (const [name, input] of fields) if (message.startsWith(name + ":")) return input;
    return null;
  }
`;

const MESSAGES = `
  const token = session.get();
  if (!token) {
    location.replace("/login?next=" + encodeURIComponent(location.pathname + location.search));
    return;
  }
  function signOut() {
    session.clear();
    location.replace("/login");
  }
  $("logout").addEventListener("click", signOut);

  const listView = $("list-view");
  const thread = $("thread");
  const compose = $("compose");
  const subject = $("subject");
  const message = $("message");
  const composeSubmit = $("compose-submit");
  const reply = $("reply");
  const replyMessage = $("reply-message");
  const replySubmit = $("reply-submit");
  clearOnInput([subject, message, replyMessage]);

  /** The account's conversations, latest message first. */
  let conversations = [];
  let verified = false;
  /** The conversation showing, or null while the list shows. */
  let showing = null;
  const who = (m) => (m.from === "admin" ? "n-dexed cloud" : "You");

  async function load() {
    const [a, c] = await Promise.all([api("GET", "/v1/account", undefined, token), api("GET", "/v1/conversations", undefined, token)]);
    if (a.status === 401 || c.status === 401) return signOut();
    $("loading").hidden = true;
    const failed = !a.ok || !a.body ? a : !c.ok || !c.body ? c : null;
    if (failed) {
      $("load-error").textContent = trouble(failed, "Could not load your messages");
      return;
    }
    // The Admin tab shows for administrators only.
    const adminTab = document.querySelector(".nav .drop");
    if (adminTab) adminTab.hidden = !session.admin(a.body.admin === true);
    verified = a.body.emailVerified === true;
    $("unverified").hidden = verified;
    compose.hidden = !verified;
    conversations = c.body.data;
    $("main").hidden = false;
    renderList();
    const linked = linkedConversation();
    if (linked) await open(linked, false);
  }

  function renderList() {
    $("conversations").replaceChildren(...conversations.map(item));
    $("no-conversations").hidden = conversations.length > 0;
  }

  function item(c) {
    const li = make("li", "conversation" + (c.unread ? " unread" : ""));
    const a = opener("/messages?id=" + c.id, c.subject, () => open(c.id, true));
    a.className = "conversation-subject";
    const meta = make("p", "conversation-meta");
    meta.append(
      c.unread ? state("New answer", "busy") : c.lastFrom === "admin" ? state("Answered", "ok") : state("Waiting for an answer", "wait"),
      make("span", "", plural(c.messages, "message", "messages")),
      time(c.lastMessageAt, ago(c.lastMessageAt)),
    );
    li.append(a, meta);
    return li;
  }

  /** Puts a conversation, as the server returned it, in the list: latest message first. */
  function remember(c) {
    conversations = [c, ...conversations.filter((x) => x.id !== c.id)].sort((x, y) => y.lastMessageAt.localeCompare(x.lastMessageAt));
    renderList();
  }

  function showList(push) {
    showing = null;
    if (push) history.pushState(null, "", "/messages");
    thread.hidden = true;
    listView.hidden = false;
    $("list-title").focus();
  }

  function showThread(c, messages) {
    $("thread-title").textContent = c.subject;
    $("thread-error").textContent = "";
    $("thread-messages").replaceChildren(...messages.map((m) => note(m, who)));
    const full = c.messages >= ${CONVERSATION_MAX_MESSAGES};
    reply.hidden = full || !verified;
    $("thread-full").hidden = !full;
  }

  async function open(id, push) {
    showing = id;
    if (push) history.pushState(null, "", "/messages?id=" + id);
    listView.hidden = true;
    thread.hidden = false;
    $("thread-title").textContent = "Loading…";
    $("thread-error").textContent = "";
    $("thread-messages").replaceChildren();
    $("reply-status").textContent = "";
    $("reply-error").textContent = "";
    reply.hidden = true;
    $("thread-full").hidden = true;
    const r = await api("GET", "/v1/conversations/" + id, undefined, token);
    if (r.status === 401) return signOut();
    // Another conversation, or the list, was opened meanwhile.
    if (showing !== id) return;
    if (!r.ok || !r.body) {
      $("thread-title").textContent = "Message";
      $("thread-error").textContent =
        r.status === 404
          ? "This conversation isn't in this account. If an email led you here, log out and log in with the address it was sent to."
          : trouble(r, "Could not load the conversation");
    } else {
      showThread(r.body.conversation, r.body.messages);
      // Opening it marked its answers read.
      remember(r.body.conversation);
    }
    $("thread-title").focus();
  }

  $("back").addEventListener("click", (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    showList(true);
  });
  addEventListener("popstate", () => {
    const id = linkedConversation();
    if (id) open(id, false);
    else showList(false);
  });

  compose.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (composeSubmit.disabled) return;
    $("compose-error").textContent = "";
    const problems = [];
    if (!subject.value.trim()) problems.push([subject, "Enter a subject."]);
    if (!message.value.trim()) problems.push([message, "Write your message."]);
    if (report(problems)) return;
    busy(composeSubmit, "Sending…");
    const r = await api("POST", "/v1/conversations", { subject: subject.value, message: message.value }, token);
    idle(composeSubmit);
    if (r.status === 401) return signOut();
    if (r.status === 201 && r.body) {
      subject.value = "";
      message.value = "";
      remember(r.body.conversation);
      showing = r.body.conversation.id;
      history.pushState(null, "", "/messages?id=" + showing);
      listView.hidden = true;
      thread.hidden = false;
      showThread(r.body.conversation, r.body.messages);
      $("reply-error").textContent = "";
      $("reply-status").textContent = "Sent. We'll email you when there's an answer.";
      $("thread-title").focus();
      return;
    }
    if (r.error.code === "email_not_verified") {
      verified = false;
      $("unverified").hidden = false;
      compose.hidden = true;
      return;
    }
    const field = fieldOf(r, [["subject", subject], ["message", message]]);
    if (field) return fail(field, field === subject ? "Use one line of text." : "This message can't be sent as it is: " + r.error.message + ".");
    $("compose-error").textContent = trouble(r, "Could not send the message");
  });

  reply.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (replySubmit.disabled || !showing) return;
    const id = showing;
    $("reply-error").textContent = "";
    $("reply-status").textContent = "";
    if (report(replyMessage.value.trim() ? [] : [[replyMessage, "Write your message."]])) return;
    busy(replySubmit, "Sending…");
    const r = await api("POST", "/v1/conversations/" + id + "/messages", { message: replyMessage.value }, token);
    idle(replySubmit);
    if (r.status === 401) return signOut();
    if (showing !== id) return;
    if (r.status === 201 && r.body) {
      replyMessage.value = "";
      $("thread-messages").append(note(r.body.message, who));
      remember(r.body.conversation);
      if (r.body.conversation.messages >= ${CONVERSATION_MAX_MESSAGES}) {
        reply.hidden = true;
        $("thread-full").hidden = false;
      }
      $("reply-status").textContent = "Sent. We'll email you when there's an answer.";
      return;
    }
    if (r.error.code === "conversation_full") {
      reply.hidden = true;
      $("thread-full").hidden = false;
      return;
    }
    if (r.status === 404) return void ($("reply-error").textContent = "This conversation no longer exists.");
    if (fieldOf(r, [["message", replyMessage]])) return fail(replyMessage, "This message can't be sent as it is: " + r.error.message + ".");
    $("reply-error").textContent = trouble(r, "Could not send the message");
  });

  load();
`;

const INBOX = `
  const token = session.get();
  if (!token) {
    location.replace("/login?next=" + encodeURIComponent(location.pathname + location.search));
    return;
  }
  function signOut() {
    session.clear();
    location.replace("/login");
  }
  $("logout").addEventListener("click", signOut);

  const search = $("search");
  const filter = $("filter");
  const listStatus = $("list-status");
  const detail = $("detail");
  const answer = $("answer");
  const answerMessage = $("answer-message");
  const answerSubmit = $("answer-submit");
  clearOnInput([answerMessage]);

  /** Every conversation, latest message first. */
  let conversations = [];
  let loadedAt = 0;
  let loading = null;
  /** The conversation whose messages show, if any. */
  let shownId = null;

  const FILTERS = {
    "": () => true,
    waiting: (c) => c.lastFrom === "user",
    answered: (c) => c.lastFrom === "admin",
  };
  /** The account as the page names it. */
  const sender = (c) => c.account.name || c.account.email || "A deleted account";
  const withHaystack = (c) => ({ ...c, haystack: [c.subject, c.account.email || "", c.account.name || "", c.account.id, c.id].join(" ").toLowerCase() });

  function denied() {
    session.admin(false);
    $("loading").hidden = true;
    $("main").hidden = true;
    $("denied").hidden = false;
  }

  /** Fetches every conversation and shows them; one fetch at a time. */
  function load() {
    loading ??= (async () => {
      const r = await api("GET", "/v1/admin/conversations", undefined, token);
      loading = null;
      if (r.status === 401) return signOut();
      if (r.status === 403) return denied();
      $("loading").hidden = true;
      if (!r.ok || !r.body) {
        // A failed refresh keeps showing what was loaded before.
        if (loadedAt) return void (listStatus.textContent = trouble(r, "Could not refresh"));
        $("load-error").textContent = trouble(r, "Could not load the messages");
        return;
      }
      session.admin(true);
      conversations = r.body.data.map(withHaystack);
      $("truncated").hidden = !r.body.truncated;
      loadedAt = Date.now();
      $("load-error").textContent = "";
      $("main").hidden = false;
      renderAll();
      stamp();
    })();
    return loading;
  }

  function renderAll() {
    tiles();
    counts();
    render();
  }

  function tiles() {
    const latest = conversations[0];
    $("t-waiting").textContent = count(conversations.filter(FILTERS.waiting).length);
    $("t-total").textContent = count(conversations.length);
    $("t-accounts").textContent = "From " + plural(new Set(conversations.map((c) => c.account.id)).size, "account", "accounts");
    $("t-latest").textContent = latest ? ago(latest.lastMessageAt) : "\\u2014";
    $("t-latest-sub").textContent = latest ? (latest.lastFrom === "user" ? "From " + sender(latest) : "Your answer to " + sender(latest)) : "None yet";
  }

  /** Each choice of the filter says how many it has. */
  function counts() {
    for (const option of filter.options) {
      option.dataset.label ??= option.textContent;
      option.textContent = option.dataset.label + " (" + count(conversations.filter(FILTERS[option.value]).length) + ")";
    }
  }

  function render() {
    const query = search.value.trim().toLowerCase();
    const keep = FILTERS[filter.value] || FILTERS[""];
    const kept = conversations.filter(keep);
    const list = kept.filter((c) => !query || c.haystack.includes(query));
    $("rows").replaceChildren(...list.map(row));
    const none = $("none");
    none.hidden = list.length > 0;
    none.textContent = conversations.length === 0 ? "No messages yet." : kept.length === 0 && filter.value === "waiting" ? "Nothing is waiting for an answer." : "No conversation matches.";
    $("shown").textContent = list.length === kept.length ? plural(kept.length, "conversation", "conversations") : count(list.length) + " of " + count(kept.length) + " shown";
  }

  function when(iso) {
    const cell = make("td", "when");
    cell.append(time(iso, day(iso)), make("span", "cell-sub", ago(iso)));
    return cell;
  }

  function row(c) {
    const tr = make("tr", c.lastFrom === "user" ? "waiting" : "");
    const th = make("th", "subject");
    th.scope = "row";
    const a = opener("/inbox?id=" + c.id, c.subject, () => details(c.id, true));
    a.className = "cell-main";
    th.append(a);
    const from = make("td", "owner");
    from.append(make("span", "cell-main address", sender(c)));
    if (c.account.email && c.account.name) from.append(make("span", "cell-sub address", c.account.email));
    from.append(make("code", "cell-sub", c.account.id));
    const status = make("td");
    if (c.lastFrom === "user") status.append(state("Waiting", "wait"));
    else {
      status.append(state("Answered", "ok"));
      const read = c.readByUserAt && c.readByUserAt >= c.lastMessageAt;
      status.append(make("span", "cell-sub", read ? "Read" : "Not read yet"));
    }
    tr.append(th, from, status, make("td", "num", count(c.messages)), when(c.lastMessageAt));
    return tr;
  }

  /** Puts a conversation, as the server returned it, in the list. */
  function remember(c) {
    conversations = [withHaystack(c), ...conversations.filter((x) => x.id !== c.id)].sort((x, y) => y.lastMessageAt.localeCompare(x.lastMessageAt));
    renderAll();
  }

  function full(c) {
    const isFull = c.messages >= ${CONVERSATION_MAX_MESSAGES};
    answer.hidden = isFull;
    $("detail-full").hidden = !isFull;
  }

  async function details(id, focus) {
    shownId = id;
    history.replaceState(null, "", "/inbox?id=" + id);
    detail.hidden = false;
    $("detail-title").textContent = "Loading…";
    $("detail-meta").textContent = "";
    $("detail-error").textContent = "";
    $("answer-error").textContent = "";
    $("answer-status").textContent = "";
    $("detail-messages").replaceChildren();
    answer.hidden = true;
    $("detail-full").hidden = true;
    if (focus) $("detail-title").focus();
    const r = await api("GET", "/v1/admin/conversations/" + id, undefined, token);
    if (r.status === 401) return signOut();
    if (r.status === 403) return denied();
    // Another conversation was opened, or this one closed, meanwhile.
    if (shownId !== id) return;
    if (!r.ok || !r.body) {
      $("detail-title").textContent = "Conversation";
      $("detail-error").textContent = r.status === 404 ? "This conversation no longer exists: its account may have been deleted." : trouble(r, "Could not load the conversation");
    } else {
      const c = r.body.conversation;
      $("detail-title").textContent = c.subject;
      const meta = [c.account.email ? (c.account.name ? c.account.name + " <" + c.account.email + ">" : c.account.email) : "A deleted account", c.account.id, "started " + day(c.createdAt)];
      $("detail-meta").textContent = meta.join(" · ");
      const name = (m) => (m.from === "admin" ? m.author || "An administrator" : sender(c));
      $("detail-messages").replaceChildren(...r.body.messages.map((m) => note(m, name)));
      full(c);
      remember(c);
    }
    if (focus) $("detail-title").focus();
  }

  $("detail-close").addEventListener("click", () => {
    shownId = null;
    detail.hidden = true;
    history.replaceState(null, "", "/inbox");
    $("list-title").focus();
  });

  answer.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (answerSubmit.disabled || !shownId) return;
    const id = shownId;
    $("answer-error").textContent = "";
    $("answer-status").textContent = "";
    if (report(answerMessage.value.trim() ? [] : [[answerMessage, "Write your answer."]])) return;
    busy(answerSubmit, "Sending…");
    const r = await api("POST", "/v1/admin/conversations/" + id + "/messages", { message: answerMessage.value }, token);
    idle(answerSubmit);
    if (r.status === 401) return signOut();
    if (r.status === 403) return denied();
    if (shownId !== id) return;
    if (r.status === 201 && r.body) {
      const c = r.body.conversation;
      answerMessage.value = "";
      $("detail-messages").append(note(r.body.message, (m) => m.author || "An administrator"));
      remember(c);
      full(c);
      $("answer-status").textContent = c.account.email ? "Sent. " + c.account.email + " is emailed a link to it." : "Sent.";
      return;
    }
    if (r.error.code === "conversation_full") return full({ messages: ${CONVERSATION_MAX_MESSAGES} });
    if (r.status === 404) return void ($("answer-error").textContent = "This conversation no longer exists: its account may have been deleted.");
    if (fieldOf(r, [["message", answerMessage]])) return fail(answerMessage, "This answer can't be sent as it is: " + r.error.message + ".");
    $("answer-error").textContent = trouble(r, "Could not send the answer");
  });

  /** How long ago the list was loaded, kept current while the page is open. */
  function stamp() {
    if (loadedAt) $("updated").textContent = "Updated " + ago(new Date(loadedAt).toISOString());
  }
  setInterval(stamp, 30_000);

  search.addEventListener("input", render);
  filter.addEventListener("change", render);
  $("refresh").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    if (button.disabled) return;
    busy(button, "Refreshing…");
    listStatus.textContent = "";
    await load();
    idle(button);
    if (!listStatus.textContent) listStatus.textContent = "Refreshed: " + plural(conversations.length, "conversation", "conversations") + ".";
  });

  load().then(() => {
    const linked = linkedConversation();
    if (linked && !$("main").hidden) details(linked, true);
  });
`;

const EMAILS = `
  const token = session.get();
  if (!token) {
    location.replace("/login?next=/emails");
    return;
  }
  function signOut() {
    session.clear();
    location.replace("/login");
  }
  $("logout").addEventListener("click", signOut);

  const days = $("days");
  const signupSearch = $("signup-search");
  const signupFilter = $("signup-filter");
  const emailSearch = $("email-search");
  const emailKind = $("email-kind");
  const emailStatus = $("email-status");
  const listStatus = $("list-status");
  /** The kinds of email, named as the filter names them. */
  const KINDS = {};
  for (const option of emailKind.options) if (option.value) KINDS[option.value] = option.textContent;

  /** The accounts that signed up in the period, newest first, each with its verification emails. */
  let signups = [];
  /** The emails sent in the period, newest first. */
  let emails = [];
  let since = "";
  let loadedAt = 0;
  let loading = null;

  const SIGNUP_FILTERS = {
    "": () => true,
    confirmed: (u) => Boolean(u.emailVerifiedAt),
    waiting: (u) => !u.emailVerifiedAt,
  };
  const KIND_FILTERS = { "": () => true };
  for (const kind of Object.keys(KINDS)) KIND_FILTERS[kind] = (e) => e.kind === kind;
  const STATUS_FILTERS = {
    "": () => true,
    sent: (e) => e.status === "sent",
    failed: (e) => e.status === "failed",
  };
  const plural = (n, one, many) => count(n) + " " + (n === 1 ? one : many);
  const state = (label, kind) => make("span", "state " + kind, label);
  const sent = (list) => list.filter((e) => e.status === "sent");

  /** Fetches the emails of the period and the accounts, and shows them; one fetch at a time. */
  function load() {
    loading ??= (async () => {
      const period = days.value;
      const [e, u] = await Promise.all([
        api("GET", "/v1/admin/emails?days=" + encodeURIComponent(period), undefined, token),
        api("GET", "/v1/admin/users", undefined, token),
      ]);
      loading = null;
      if (e.status === 401 || u.status === 401) return signOut();
      $("loading").hidden = true;
      if (e.status === 403 || u.status === 403) {
        session.admin(false);
        $("main").hidden = true;
        $("denied").hidden = false;
        return;
      }
      const failed = !e.ok || !e.body ? e : !u.ok || !u.body ? u : null;
      if (failed) {
        // A failed refresh keeps showing what was loaded before.
        if (loadedAt) return void (listStatus.textContent = trouble(failed, "Could not refresh"));
        $("load-error").textContent = trouble(failed, "Could not load the emails");
        return;
      }
      session.admin(true);
      since = e.body.since;
      emails = e.body.data.map((m) => ({ ...m, haystack: (m.to + " " + (m.accountId || "")).toLowerCase() }));
      const verifications = new Map();
      for (const m of emails) {
        if (m.kind !== "verify_email" || !m.accountId) continue;
        if (!verifications.has(m.accountId)) verifications.set(m.accountId, []);
        verifications.get(m.accountId).push(m);
      }
      const start = Date.parse(since);
      signups = u.body.data
        .filter((a) => Date.parse(a.createdAt) >= start)
        .map((a) => ({ ...a, verifications: verifications.get(a.id) || [], haystack: (a.email + " " + a.id).toLowerCase() }));
      $("truncated").hidden = !e.body.truncated;
      loadedAt = Date.now();
      $("load-error").textContent = "";
      $("main").hidden = false;
      tiles();
      counts();
      renderSignups();
      renderEmails();
      stamp();
      await loadWelcome();
      // The period changed while this was loading: load that one.
      if (days.value !== period) await load();
    })();
    return loading;
  }

  function tiles() {
    const confirmed = signups.filter(SIGNUP_FILTERS.confirmed).length;
    const verify = sent(emails.filter(KIND_FILTERS.verify_email));
    const failures = emails.length - sent(emails).length;
    $("t-signups").textContent = count(signups.length);
    $("t-since").textContent = "Since " + day(since);
    $("t-confirmed").textContent = signups.length ? Math.round((confirmed / signups.length) * 100) + "%" : "\\u2014";
    $("t-confirmed-of").textContent = count(confirmed) + " of " + plural(signups.length, "sign-up", "sign-ups");
    $("t-sent").textContent = count(sent(emails).length);
    $("t-failed").textContent = failures ? count(failures) + " failed" : "None failed";
    $("t-verify").textContent = count(verify.length);
    $("t-verify-to").textContent = "To " + plural(new Set(verify.map((e) => e.accountId)).size, "account", "accounts");
  }

  /** Each choice of a filter says how many it has. */
  function counts() {
    const label = (select, list, filters) => {
      for (const option of select.options) {
        option.dataset.label ??= option.textContent;
        option.textContent = option.dataset.label + " (" + count(list.filter(filters[option.value]).length) + ")";
      }
    };
    label(signupFilter, signups, SIGNUP_FILTERS);
    label(emailKind, emails, KIND_FILTERS);
    label(emailStatus, emails, STATUS_FILTERS);
  }

  /** "3 accounts", or "2 of 3 shown" while searching. */
  const shown = (n, total, one, many) => (n === total ? plural(total, one, many) : count(n) + " of " + count(total) + " shown");

  function renderSignups() {
    const query = signupSearch.value.trim().toLowerCase();
    const keep = SIGNUP_FILTERS[signupFilter.value] || SIGNUP_FILTERS[""];
    const list = signups.filter((u) => keep(u) && (!query || u.haystack.includes(query)));
    $("signup-rows").replaceChildren(...list.map(signupRow));
    const none = $("signups-none");
    none.hidden = list.length > 0;
    none.textContent = signups.length === 0 ? "Nobody signed up in these days." : "No sign-up matches.";
    $("signups-shown").textContent = shown(list.length, signups.filter(keep).length, "sign-up", "sign-ups");
  }

  function renderEmails() {
    const query = emailSearch.value.trim().toLowerCase();
    const keepKind = KIND_FILTERS[emailKind.value] || KIND_FILTERS[""];
    const keepStatus = STATUS_FILTERS[emailStatus.value] || STATUS_FILTERS[""];
    const kept = emails.filter((e) => keepKind(e) && keepStatus(e));
    const list = kept.filter((e) => !query || e.haystack.includes(query));
    $("email-rows").replaceChildren(...list.map(emailRow));
    const none = $("emails-none");
    none.hidden = list.length > 0;
    none.textContent = emails.length === 0 ? "No email was sent in these days." : "No email matches.";
    $("emails-shown").textContent = shown(list.length, kept.length, "email", "emails");
  }

  function when(iso) {
    const cell = make("td", "when");
    cell.append(time(iso, day(iso)), make("span", "cell-sub", ago(iso)));
    return cell;
  }

  function signupRow(u) {
    const tr = make("tr");
    const who = make("th", "owner");
    who.scope = "row";
    who.append(make("span", "cell-main address", u.email), make("code", "cell-sub", u.id));

    const address = make("td");
    if (u.emailVerifiedAt) {
      const on = make("span", "cell-sub");
      on.append(time(u.emailVerifiedAt, day(u.emailVerifiedAt)));
      address.append(state("Confirmed", "ok"), on);
    } else address.append(state("Not confirmed", "wait"));

    const mails = make("td");
    const delivered = sent(u.verifications);
    const failures = u.verifications.length - delivered.length;
    if (!u.verifications.length) {
      mails.className = "quiet";
      mails.textContent = "None recorded";
    } else {
      mails.append(make("span", "cell-main", count(delivered.length) + " sent"));
      // Newest first, so the first is the latest.
      if (delivered.length) mails.append(make("span", "cell-sub", "Last " + ago(delivered[0].sentAt)));
      if (failures) mails.append(state(count(failures) + " failed", "bad"));
    }

    tr.append(who, address, mails, when(u.createdAt));
    return tr;
  }

  function emailRow(e) {
    const tr = make("tr");
    const to = make("th", "owner");
    to.scope = "row";
    to.append(make("span", "cell-main address", e.to));
    if (e.accountId) to.append(make("code", "cell-sub", e.accountId));
    const kind = make("td", "", KINDS[e.kind] || e.kind);
    const status = make("td");
    status.append(e.status === "sent" ? state("Sent", "ok") : state("Failed", "bad"));
    if (e.error) status.append(make("span", "cell-sub", e.error));
    tr.append(to, kind, status, when(e.sentAt));
    return tr;
  }

  /** How long ago the lists were loaded, kept current while the page is open. */
  function stamp() {
    if (loadedAt) $("updated").textContent = "Updated " + ago(new Date(loadedAt).toISOString());
  }
  setInterval(stamp, 30_000);

  // The welcome email: how many confirmed accounts have had it, sending it to
  // the others, and sending it to yourself to see it.
  const welcomeSend = $("welcome-send");
  const welcomeTest = $("welcome-test");
  const welcomeStatus = $("welcome-status");
  /** The counts, as the API last gave them. */
  let welcome = null;
  let watching = 0;
  const ask = confirmer(
    $("confirm-dialog"),
    { text: $("confirm-text"), error: $("confirm-error"), cancel: $("confirm-cancel"), confirm: $("confirm-ok"), busyLabel: "Starting…" },
    welcomeTest,
  );
  // Once a run starts, its button is busy and can't take focus back: the status that follows the run does.
  $("confirm-dialog").addEventListener("close", () => {
    if (welcomeSend.disabled) welcomeStatus.focus();
  });

  /** Fetches the counts and shows them; resolves to them, or null when they could not be had. */
  async function loadWelcome() {
    const r = await api("GET", "/v1/admin/welcome-email", undefined, token);
    if (r.status === 401) return void signOut();
    if (!r.ok || !r.body) {
      welcomeStatus.textContent = trouble(r, "Could not count the accounts that had it");
      return null;
    }
    welcome = r.body;
    $("welcome-counts").textContent =
      count(welcome.welcomed) + " of " + plural(welcome.confirmed, "confirmed account", "confirmed accounts") + " had it" +
      (welcome.unsubscribed ? "; " + count(welcome.unsubscribed) + " unsubscribed" : "");
    if (!welcomeSend.disabled) {
      welcomeSend.hidden = welcome.waiting === 0;
      delete welcomeSend.dataset.label;
      welcomeSend.textContent = "Send it to " + plural(welcome.waiting, "account", "accounts");
    }
    return welcome;
  }

  /**
   * Follows a run until nobody waits for it, or it stops getting through:
   * every 2 seconds while the server that answers says it is sending or the
   * count moves, and 3 times more after that (another server may be sending).
   */
  function follow(queued) {
    clearTimeout(watching);
    busy(welcomeSend, "Sending…");
    welcomeSend.hidden = false;
    let last = welcome.waiting;
    let still = 0;
    const tick = async () => {
      const w = await loadWelcome();
      if (w && w.waiting > 0 && (w.sending || w.waiting < last || still < 3)) {
        still = w.waiting < last ? 0 : still + 1;
        last = w.waiting;
        welcomeStatus.textContent = "Sending… " + count(Math.max(0, queued - w.waiting)) + " of " + count(queued) + " sent.";
        watching = setTimeout(tick, 2000);
        return;
      }
      idle(welcomeSend);
      if (!w) return;
      const sentNow = Math.max(0, queued - w.waiting);
      welcomeStatus.textContent =
        "Sent to " + plural(sentNow, "account", "accounts") + "." +
        (w.waiting ? " " + plural(w.waiting, "email", "emails") + " didn't go out: they show as failed below, and sending it again tries them again." : "");
      await load();
    };
    watching = setTimeout(tick, 2000);
  }

  welcomeSend.addEventListener("click", (event) => {
    if (!welcome || !welcome.waiting || welcomeSend.disabled) return;
    ask(
      plural(welcome.waiting, "account", "accounts") + " with a confirmed address get “" + welcome.subject + "” now, a few each second. " +
        "Nobody gets it twice, and it can't be called back.",
      async () => {
        const r = await api("POST", "/v1/admin/welcome-email/send", undefined, token);
        if (r.status === 401) {
          signOut();
          return "";
        }
        if (!r.ok || !r.body) return trouble(r, "Could not send it");
        welcome = r.body;
        if (r.body.queued) {
          welcomeStatus.textContent = "Sending it to " + plural(r.body.queued, "account", "accounts") + "…";
          follow(r.body.queued);
        } else {
          welcomeStatus.textContent = r.body.waiting ? "It is being sent already." : "Every confirmed account has had it.";
          await loadWelcome();
        }
        return "";
      },
      event.currentTarget,
    );
  });

  welcomeTest.addEventListener("click", async () => {
    if (welcomeTest.disabled) return;
    busy(welcomeTest, "Sending…");
    welcomeStatus.textContent = "";
    const r = await api("POST", "/v1/admin/welcome-email/test", undefined, token);
    idle(welcomeTest);
    if (r.status === 401) return signOut();
    if (!r.ok || !r.body) return void (welcomeStatus.textContent = trouble(r, "Could not send it"));
    welcomeStatus.textContent = "Sent to " + r.body.to + ". It doesn't count as your welcome.";
    await load();
  });

  signupSearch.addEventListener("input", renderSignups);
  signupFilter.addEventListener("change", renderSignups);
  emailSearch.addEventListener("input", renderEmails);
  emailKind.addEventListener("change", renderEmails);
  emailStatus.addEventListener("change", renderEmails);
  days.addEventListener("change", async () => {
    listStatus.textContent = "";
    await load();
    if (!listStatus.textContent) listStatus.textContent = "Showing the last " + days.value + " days.";
  });
  $("refresh").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    if (button.disabled) return;
    busy(button, "Refreshing…");
    listStatus.textContent = "";
    await load();
    idle(button);
    if (!listStatus.textContent) listStatus.textContent = "Refreshed: " + plural(emails.length, "email", "emails") + ".";
  });

  load();
`;

const BODY: Record<PageName, string> = {
  signup: SIGNUP,
  login: LOGIN,
  account: ACCOUNT,
  chat: CHAT,
  machines: MACHINES,
  playground: PLAYGROUND,
  'api-keys': API_KEYS,
  earnings: EARNINGS,
  billing: BILLING,
  messages: MESSAGES,
  admin: ADMIN,
  users: USERS,
  inbox: INBOX,
  emails: EMAILS,
  customers: CUSTOMERS,
  'verify-email': VERIFY_EMAIL,
  'reset-password': RESET_PASSWORD,
  unsubscribe: UNSUBSCRIBE,
};

/**
 * Code some pages need besides the shared code: the account page offers
 * n-dexed for download; the chat, machines, playground, API keys, billing,
 * messages, admin, users, inbox, emails and customers pages build lists; the
 * chat and playground pages hold conversations with models, with files; and
 * the messages and inbox pages show conversations with the administrators.
 */
const EXTRA: Partial<Record<PageName, string>> = {
  account: DOWNLOAD_HELPERS,
  chat: MANAGE_HELPERS + CONVERSATION_HELPERS,
  machines: MANAGE_HELPERS,
  playground: MANAGE_HELPERS + CONVERSATION_HELPERS,
  'api-keys': MANAGE_HELPERS,
  billing: MANAGE_HELPERS,
  messages: MANAGE_HELPERS + THREAD_HELPERS,
  admin: MANAGE_HELPERS,
  users: MANAGE_HELPERS,
  inbox: MANAGE_HELPERS + THREAD_HELPERS,
  emails: MANAGE_HELPERS,
  customers: MANAGE_HELPERS,
};

/** The parts each script is made of, for the tests that check them against the pages. */
export const SCRIPT_PARTS = { common: COMMON, pages: BODY, extra: EXTRA };

export const PAGE_SCRIPTS = Object.fromEntries(
  Object.entries(BODY).map(([page, body]) => [page, `"use strict";\n(() => {${COMMON}${EXTRA[page as PageName] ?? ''}${body}})();\n`]),
) as Record<PageName, string>;
