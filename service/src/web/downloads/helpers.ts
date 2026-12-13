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

  /** Whether a platform installs with the command (macOS and Linux) rather than a downloaded file (Windows). */
  const installsByCommand = (platform) => /^(darwin|linux)-/.test(platform);

  /**
   * The command that installs n-dexed on macOS and Linux, in a code element:
   * the API gives it with a download code that works for an hour, and a new
   * one is asked for before that runs out. Each answer of the API goes to
   * answered(r), so the page can see a 401 or an error.
   */
  function keepInstallCommand(element, token, answered) {
    const margin = 300000; // five minutes
    let current = null;
    let timer = 0;
    async function renew() {
      clearTimeout(timer);
      const r = await api("POST", "/v1/downloads/code", undefined, token);
      answered(r);
      if (!r.ok || !r.body || !r.body.command) return (current = null);
      current = r.body;
      // A word to a span, so that lines break only between words: never after a hyphen of "--" or of the code.
      element.replaceChildren(
        ...current.command.split(" ").flatMap((word, i) => {
          const span = document.createElement("span");
          span.className = "word";
          span.textContent = word;
          return i ? [" ", span] : [span];
        }),
      );
      timer = setTimeout(renew, Math.max(30000, Date.parse(current.expiresAt) - Date.now() - margin));
      return current;
    }
    return {
      /** The command, with a new code first if there is none yet or it runs out within five minutes; null if the API said no. */
      get: () => (current && Date.parse(current.expiresAt) - Date.now() > margin ? Promise.resolve(current) : renew()),
      stop: () => clearTimeout(timer),
    };
  }

  /** Copies an element's text, or selects it where the clipboard is out of reach, and says which on the button and in a status. */
  async function copyText(element, button, status, what) {
    try {
      await navigator.clipboard.writeText(element.textContent);
      button.textContent = "Copied";
      status.textContent = what + " copied.";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(element);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      button.textContent = "Selected";
      status.textContent = what + " selected. Copy it with your keyboard.";
    }
    setTimeout(() => (button.textContent = "Copy"), 2000);
  }

  /** What went wrong with a download, in a sentence. */
  function downloadTrouble(r) {
    if (r.error.code === "downloads_unavailable") return "Downloads aren't available right now. Try again in a minute.";
    if (r.status === 404) return "That file isn't available anymore. Reload the page to see the versions there are now.";
    return trouble(r, "The download could not start");
  }
`;
