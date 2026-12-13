// The script of the download page (page.ts): the account pages' shared code,
// the download helpers, then the page's own code below. It lists the
// versions with the tab's session. For macOS and Linux it shows the command
// that runs the install script with a download code; for Windows it starts a
// download from a short-lived link. Signed out, it offers to sign up or log in.

import { SCRIPT_PARTS } from '../account/scripts.js';
import { DOWNLOAD_HELPERS } from './helpers.js';

const PAGE = `
  const token = session.get();
  const select = $("platform");
  const error = $("error");
  let latest = null;

  const command = keepInstallCommand($("command"), token, (r) => {
    if (r.status === 401) {
      session.clear();
      return signedOut();
    }
    error.textContent = r.ok ? "" : downloadTrouble(r);
  });

  function signedOut() {
    command.stop();
    $("loading").hidden = true;
    $("picker").hidden = true;
    $("versions").hidden = true;
    $("signed-out").hidden = false;
    showInstall("");
  }

  /** Shows the install steps of one operating system, or all of them; the Windows steps name the file. */
  function showInstall(os, name) {
    for (const article of document.querySelectorAll(".install")) article.hidden = Boolean(os) && article.dataset.os !== os;
    if (name) for (const span of document.querySelectorAll('.file-name[data-os="' + os + '"]')) span.textContent = name;
  }

  function chosen() {
    return binaries(latest).find((f) => f.platform === select.value);
  }

  /** Shows the chosen file, and how to get it: the command on macOS and Linux, the Download button on Windows. */
  function update() {
    const file = chosen();
    if (!file) return;
    $("file-meta").textContent = file.name + " · " + formatSize(file.size);
    $("file-sha").hidden = !file.sha256;
    $("file-sha-value").textContent = file.sha256 || "";
    const os = file.platform.split("-")[0];
    showInstall(os, file.name);
    const byCommand = installsByCommand(file.platform);
    $("download").hidden = byCommand;
    $("terminal").hidden = !byCommand;
    error.textContent = "";
    if (!byCommand) return;
    $("terminal-label").textContent = os === "darwin" ? "Paste this in Terminal" : "Paste this in a terminal";
    command.get();
  }

  /** Starts a download from a button, and says what went wrong if it could not. */
  async function start(button, query) {
    if (button.disabled) return;
    error.textContent = "";
    button.disabled = true;
    const r = await download(token, query);
    if (r.status === 401) {
      session.clear();
      return signedOut();
    }
    if (!r.ok) error.textContent = downloadTrouble(r);
    // The download starts in the background; keep the button still a moment.
    setTimeout(() => (button.disabled = false), r.ok ? 1500 : 0);
    if (!r.ok && button !== $("download")) error.scrollIntoView({ block: "center" });
  }

  function element(tag, className, text) {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  /** Every version, newest first; the latest open. */
  function renderVersions(catalog) {
    const list = $("versions-list");
    list.textContent = "";
    for (const release of catalog.releases) {
      const details = element("details", "version");
      details.open = release.version === catalog.latest;
      const summary = element("summary");
      summary.append(element("strong", "", release.version));
      if (release.version === catalog.latest) summary.append(element("span", "dl-tag", "Latest"));
      const time = element("time", "", formatDate(release.published));
      time.dateTime = release.published;
      summary.append(time);
      details.append(summary);
      const files = element("ul", "files");
      for (const file of release.files) {
        const button = element("button", file.kind === "checksums" ? "file sums" : "file");
        button.type = "button";
        button.append(element("span", "", file.label), element("small", "", formatSize(file.size)));
        button.setAttribute("aria-label", "Download " + file.name + ", " + formatSize(file.size));
        button.addEventListener("click", () => start(button, { path: file.path }));
        const item = element("li");
        item.append(button);
        files.append(item);
      }
      details.append(files);
      list.append(details);
    }
    $("versions").hidden = false;
  }

  async function load() {
    if (!token) return signedOut();
    const [r, preferred] = await Promise.all([api("GET", "/v1/downloads", undefined, token), detectPlatform()]);
    $("loading").hidden = true;
    if (r.status === 401) {
      session.clear();
      return signedOut();
    }
    if (!r.ok || !r.body) {
      error.textContent = downloadTrouble(r);
      return;
    }
    const catalog = r.body;
    latest = catalog.releases.find((x) => x.version === catalog.latest) || null;
    if (!latest) {
      error.textContent = "No version has been published yet. Check back soon.";
      return;
    }
    $("latest-version").textContent = latest.version;
    $("latest-date").textContent = formatDate(latest.published);
    fillPlatforms(select, latest, preferred);
    select.addEventListener("change", update);
    update();
    $("picker").hidden = false;
    $("download").addEventListener("click", (event) => start(event.currentTarget, { platform: select.value, version: latest.version }));
    $("copy-command").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      if (await command.get()) copyText($("command"), button, $("command-status"), "Command");
    });
    renderVersions(catalog);
  }

  load();
`;

/** The page's own code, for the test that checks its lookups against the page. */
export const DOWNLOADS_PAGE_SCRIPT = PAGE;

export const DOWNLOADS_JS = `"use strict";\n(() => {${SCRIPT_PARTS.common}${DOWNLOAD_HELPERS}${PAGE}})();\n`;
