// Script shared by the pages that offer n-dexed for download: the download
// page (scripts.ts) and the account page, which offers the latest version
// right after sign-up. It runs after the account pages' shared code
// (web/account/scripts.ts), whose api() and trouble() it uses, and looks up
// no elements itself: the pages pass theirs in.

export const DOWNLOAD_HELPERS = `
  /** This computer's platform as os-arch, as well as the browser can tell, or "". */
  async function detectPlatform() {
    const ua = navigator.userAgent || "";
    let os = /Windows/.test(ua) ? "windows" : /Macintosh|Mac OS X/.test(ua) ? "darwin" : /Linux|X11|CrOS/.test(ua) && !/Android/.test(ua) ? "linux" : "";
    // Browsers on Apple Silicon Macs still say "Intel"; most Macs now are Apple Silicon.
    let arch = os === "darwin" || /aarch64|arm64|armv8/i.test(ua) ? "arm64" : "amd64";
    // Chromium browsers tell the processor when asked.
    try {
      const data = navigator.userAgentData;
      if (data && data.getHighEntropyValues) {
        const v = await data.getHighEntropyValues(["architecture", "platform"]);
        if (v.architecture === "arm") arch = "arm64";
        else if (v.architecture === "x86") arch = "amd64";
        os = { macOS: "darwin", Windows: "windows", Linux: "linux", "Chrome OS": "linux" }[v.platform] || os;
      }
    } catch {
      // Not allowed: keep what the user agent string said.
    }
    return os ? os + "-" + arch : "";
  }

  /** A release's binaries. */
  const binaries = (release) => release.files.filter((f) => f.kind === "binary");

  /** Offers a release's binaries in a select, choosing the preferred platform when it is there. */
  function fillPlatforms(select, release, preferred) {
    select.textContent = "";
    for (const f of binaries(release)) {
      const option = document.createElement("option");
      option.value = f.platform;
      option.textContent = f.label;
      select.append(option);
    }
    if (binaries(release).some((f) => f.platform === preferred)) select.value = preferred;
  }

  function formatSize(bytes) {
    if (bytes < 1048576) return Math.max(1, Math.round(bytes / 1024)) + " KB";
    const mb = bytes / 1048576;
    return (mb < 10 ? mb.toFixed(1) : Math.round(mb)) + " MB";
  }

  function formatDate(iso) {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  }

  /** Asks for a link to one file and, when there is one, starts the download. Resolves to the API's answer. */
  async function download(token, query) {
    const r = await api("GET", "/v1/downloads/link?" + new URLSearchParams(query), undefined, token);
    // The link answers with the file as an attachment, so the page stays.
    if (r.ok && r.body && r.body.url) location.assign(r.body.url);
    return r;
  }

  /** What went wrong with a download, in a sentence. */
  function downloadTrouble(r) {
    if (r.error.code === "downloads_unavailable") return "Downloads aren't available right now. Try again in a minute.";
    if (r.status === 404) return "That file isn't available anymore. Reload the page to see the versions there are now.";
    return trouble(r, "The download could not start");
  }
`;
