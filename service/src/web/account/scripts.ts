// The scripts of the account pages (pages.ts), one per page. Each is the
// shared code below followed by the page's own, inside one function, so
// nothing leaks between them and no page looks up another page's elements.
//
// The session token is kept in sessionStorage under SESSION_KEY: for this
// browser tab only, and read by the docs page's Try it as well. Logging out
// forgets it; sessions are signed tokens that expire on their own, and changing
// the password ends all of them.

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
      } catch {
        // Nothing was stored.
      }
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
  /** A link pasted into a tab already on its page changes only the hash, which loads nothing: start over. */
  function restartOnNewLink() {
    window.addEventListener("hashchange", () => location.reload());
  }
`;

const SIGNUP = `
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
    const r = await api("POST", "/v1/auth/signup", { email: email.value, password: password.value });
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
      location.assign("/account");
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
      error.textContent = trouble(r, "Could not create a key") + (r.status === 400 ? " You can manage keys from the API reference." : "");
      return;
    }
    $("key-value").textContent = r.body.key;
    $("key").hidden = false;
    button.hidden = true;
    $("step-key").classList.add("done");
    $("copy-key").focus();
  });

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

const RESET_PASSWORD = `
  const token = linkToken();
  restartOnNewLink();

  function only(section) {
    for (const id of ["request", "sent", "choose", "invalid"]) $(id).hidden = id !== section;
  }

  if (!token) {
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
      const r = await api("POST", "/v1/auth/password-reset", { email: email.value });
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

const BODY: Record<PageName, string> = {
  signup: SIGNUP,
  login: LOGIN,
  account: ACCOUNT,
  'verify-email': VERIFY_EMAIL,
  'reset-password': RESET_PASSWORD,
};

/** The parts each script is made of, for the tests that check them against the pages. */
export const SCRIPT_PARTS = { common: COMMON, pages: BODY };

export const PAGE_SCRIPTS = Object.fromEntries(
  Object.entries(BODY).map(([page, body]) => [page, `"use strict";\n(() => {${COMMON}${body}})();\n`]),
) as Record<PageName, string>;
