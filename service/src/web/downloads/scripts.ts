// The script of the download page (page.ts): the account pages' shared code,
// the download helpers, then the page's own code below. It lists the
// versions with the tab's session and starts a download from a short-lived
// link, or shows a terminal command that downloads with such a link and runs
// the installer; signed out, it offers to sign up or log in.

import { SCRIPT_PARTS } from '../account/scripts.js';
import { DOWNLOAD_HELPERS } from './helpers.js';

const PAGE = `
  const token = session.get();
  const select = $("platform");
  const error = $("error");
  let latest = null;

  function signedOut() {
    // No more links for the command.
    clearTimeout(renewal);
    commandAsked++;
    $("loading").hidden = true;
    $("picker").hidden = true;
    $("versions").hidden = true;
    $("signed-out").hidden = false;
    showInstall("");
  }

  /** Shows the install steps of one operating system with the file's name in them, or all of them. */
  function showInstall(os, name) {
    for (const article of document.querySelectorAll(".install")) article.hidden = Boolean(os) && article.dataset.os !== os;
    if (!name) return;
    // macOS and Linux downloads are archives that unpack to a folder of their
    // name; older versions are bare programs, with steps of their own.
    const archive = [".zip", ".tar.gz"].find((ext) => name.endsWith(ext));
    const form = archive || name.endsWith(".exe") ? "archive" : "bare";
    for (const e of document.querySelectorAll('.install[data-os="' + os + '"] [data-form]')) e.hidden = e.dataset.form !== form;
    for (const span of document.querySelectorAll('.file-name[data-os="' + os + '"]')) span.textContent = name;
    for (const span of document.querySelectorAll('.folder-name[data-os="' + os + '"]')) span.textContent = archive ? name.slice(0, -archive.length) : name;
  }

  function chosen() {
    return binaries(latest).find((f) => f.platform === select.value);
  }

  /**
   * The command that downloads a file from its link and starts the installer,
   * as the text before the link, the link, and the text after it. Files that
   * curl downloads get no browser warning, and macOS does not hold them back.
   */
  function installCommand(name, url) {
    const link = "'" + url.replaceAll("'", "%27") + "'";
    if (name.endsWith(".exe")) return ["cd $env:TEMP; curl.exe -fL -o " + name + " ", link, "; if ($?) { ./" + name + " install }"];
    const archive = [".zip", ".tar.gz"].find((ext) => name.endsWith(ext));
    const start = 'cd "$(mktemp -d)" && curl -fL -o ' + (archive ? name : "n-dexed") + " ";
    if (!archive) return [start, link, " && chmod +x n-dexed && ./n-dexed install"];
    const unpack = archive === ".zip" ? "unzip -q " : "tar -xzf ";
    return [start, link, " && " + unpack + name + " && ./" + name.slice(0, -archive.length) + "/n-dexed install"];
  }

  const command = $("command");
  let commandLink = null; // the link the command holds
  let commandAsked = 0; // counts the links asked for, so that only the newest is shown
  let renewal = 0;

  /** Shows the command for the chosen file with a new link, and renews it before the link runs out. */
  async function renewCommand() {
    const file = chosen();
    clearTimeout(renewal);
    const asked = ++commandAsked;
    const r = await api("GET", "/v1/downloads/link?" + new URLSearchParams({ platform: file.platform, version: latest.version }), undefined, token);
    if (asked !== commandAsked) return;
    if (r.status === 401) {
      session.clear();
      return signedOut();
    }
    if (!r.ok || !r.body || !r.body.url) {
      commandLink = null;
      $("terminal").hidden = true;
      return;
    }
    commandLink = r.body;
    const [before, link, after] = installCommand(commandLink.name, commandLink.url);
    const shown = element("span", "dl-url", link);
    shown.title = "The download link, shortened here; Copy takes it whole.";
    command.replaceChildren(before, shown, after);
    const os = file.platform.split("-")[0];
    $("terminal-label").textContent = "Or download and install it from " + (os === "windows" ? "PowerShell" : os === "darwin" ? "Terminal" : "a terminal");
    const left = Date.parse(commandLink.expiresAt) - Date.now();
    const minutes = Math.max(1, Math.round(left / 60000));
    $("command-note").textContent =
      "It skips the browser's download warning" + (os === "darwin" ? " and macOS's hold on downloaded programs" : "") +
      ". Its link works for " + minutes + (minutes === 1 ? " minute" : " minutes") + ", and this page renews it while it's open.";
    $("terminal").hidden = false;
    renewal = setTimeout(renewCommand, Math.max(30000, left - 60000));
  }

  function update() {
    const file = chosen();
    if (!file) return;
    $("file-meta").textContent = file.name + " · " + formatSize(file.size);
    $("file-sha").hidden = !file.sha256;
    $("file-sha-value").textContent = file.sha256 || "";
    showInstall(file.platform.split("-")[0], file.name);
    renewCommand();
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

  /** Copies the command, with a fresh link if its link is about to run out. */
  async function copyCommand(event) {
    const button = event.currentTarget;
    if (!commandLink || Date.parse(commandLink.expiresAt) - Date.now() < 60000) await renewCommand();
    if (!commandLink) return;
    try {
      await navigator.clipboard.writeText(command.textContent);
      button.textContent = "Copied";
      $("command-status").textContent = "Command copied. Paste it in a terminal.";
    } catch {
      // No clipboard access: select the command so it can be copied by hand.
      const range = document.createRange();
      range.selectNodeContents(command);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      button.textContent = "Selected";
      $("command-status").textContent = "Command selected. Copy it with your keyboard.";
    }
    setTimeout(() => (button.textContent = "Copy"), 2000);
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
    $("copy-command").addEventListener("click", copyCommand);
    renderVersions(catalog);
  }

  load();
`;

/** The page's own code, for the test that checks its lookups against the page. */
export const DOWNLOADS_PAGE_SCRIPT = PAGE;

export const DOWNLOADS_JS = `"use strict";\n(() => {${SCRIPT_PARTS.common}${DOWNLOAD_HELPERS}${PAGE}})();\n`;
