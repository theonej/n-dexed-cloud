// The script of the page for companies (page.ts): it sends the contact form
// to POST /v1/contact, with a form token (shared.ts), and shows that the
// message went, or why it didn't.
// The browser checks the fields first, against the limits the page sets on
// them (routes/contact.ts), so the server rarely has to refuse one.

import { FORM_CHECK_JS } from '../shared.js';

export const PRIVATE_AI_JS = `"use strict";
(() => {
  const form = document.getElementById("contact-form");
  if (!form) return;${FORM_CHECK_JS}
  const send = document.getElementById("contact-send");
  const error = document.getElementById("contact-error");
  const done = document.getElementById("contact-done");
  const LABELS = { name: "Your name", email: "Work email", company: "Company", machines: "Number of computers", message: "The message" };
  const value = (name) => form.elements[name].value.trim();

  // The server names the field first, as in "email: Invalid email address".
  function refused(message) {
    const at = message.indexOf(": ");
    const field = at > 0 ? LABELS[message.slice(0, at)] : undefined;
    return "Check the form. " + (field ? field + ": " + message.slice(at + 2) : message) + ".";
  }

  function trouble(status, body) {
    const problem = (body && body.error) || {};
    if (problem.code === "invalid_form_token") return "This page has expired. Reload it and try again.";
    if (problem.code === "form_too_soon") return "Wait a few seconds, then try again.";
    if (status === 400 && problem.message) return refused(problem.message);
    if (status === 429) return "Too many messages were sent from here. Try again in an hour.";
    return "Your message couldn't be sent just now. Try again in a minute.";
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (send.disabled) return;
    error.textContent = "";
    const body = { name: value("name"), email: value("email"), company: value("company") };
    if (value("machines")) body.machines = Number(value("machines"));
    if (value("message")) body.message = value("message");
    send.disabled = true;
    send.textContent = "Sending…";
    try {
      const res = await fetch("/v1/contact", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...body, ...(await formCheck(form)) }),
      });
      if (res.ok) {
        document.getElementById("contact-done-email").textContent = body.email;
        form.hidden = true;
        done.hidden = false;
        document.getElementById("contact-done-title").focus();
        return;
      }
      error.textContent = trouble(res.status, await res.json().catch(() => null));
    } catch {
      error.textContent = "Your message couldn't be sent. Check your connection and try again.";
    } finally {
      send.disabled = false;
      send.textContent = "Send message";
    }
  });
})();
`;
