// The download page at /downloads, in the website's style: the latest build
// for this computer, every version for every platform, and how to install.
//
// Downloads need an account, because the binaries are in a private bucket:
// the script (scripts.ts) lists the versions with the tab's session and asks
// the API for a short-lived link to the chosen file. It also shows a terminal
// command that downloads the file with such a link and starts its installer:
// that way no browser download warning comes up, nor macOS's hold on
// downloaded programs. Signed out, the page says so and offers to sign up or
// log in; the install steps show either way.

import { siteFooter, siteHead, siteHeader } from '../site/page.js';

export interface DownloadsPageOptions {
  /** URLs of the website's stylesheet, this page's own, and its script. */
  siteCss: string;
  css: string;
  js: string;
  year: number;
}

const DESCRIPTION = 'Download n-dexed for macOS, Linux or Windows, then run its installer to enroll your machine in the n-dexed network.';

interface Steps {
  intro: string;
  lines: string[];
}

/** Puts in the spans the script fills: FILE stands for the file's name, FOLDER for the folder an archive unpacks to. */
const names = (os: string, text: string) =>
  text
    .replaceAll('FILE', `<span class="file-name" data-os="${os}">n-dexed-…</span>`)
    .replaceAll('FOLDER', `<span class="folder-name" data-os="${os}">n-dexed-…</span>`);

/**
 * One operating system's install steps. macOS and Linux downloads are
 * archives, but versions published before the archives are bare programs, so
 * those systems have a second set of steps; the script shows the one that
 * fits the chosen file.
 */
const install = (os: string, title: string, archive: Steps, bare?: Steps) => {
  const form = (name: string) => (bare ? ` data-form="${name}"${name === 'bare' ? ' hidden' : ''}` : '');
  const intro = (steps: Steps, name: string) => `<p${form(name)}>${names(os, steps.intro)}</p>`;
  const code = (steps: Steps, name: string) => `<pre${form(name)}><code>${steps.lines.map((l) => names(os, l)).join('\n')}</code></pre>`;
  return `<article class="install" data-os="${os}">
<div>
<h3>${title}</h3>
${[intro(archive, 'archive'), ...(bare ? [intro(bare, 'bare')] : [])].join('\n')}
</div>
${[code(archive, 'archive'), ...(bare ? [code(bare, 'bare')] : [])].join('\n')}
</article>`;
};

const NOTARIZED = "macOS holds back downloads that Apple hasn't notarized, as this one isn't yet: the <code>xattr</code> line lets it run.";

export function renderDownloadsPage(o: DownloadsPageOptions): string {
  return `${siteHead({ title: 'Download n-dexed', description: DESCRIPTION, css: [o.siteCss, o.css], js: o.js })}
</head>
<body>
${siteHeader(false)}

<main id="main">
<section class="hero dl-hero">
<div class="wrap narrow">
<p class="kicker">Download</p>
<h1>Get n-dexed</h1>
<p class="lede">The program that runs models on your machine and enrolls it in the network. It is a single program: download it for your platform, then run its installer.</p>

<div class="dl-card">
<p class="dl-loading" id="loading">Looking for the latest version…</p>

<div id="signed-out" hidden>
<h2>Sign in to download</h2>
<p>Downloads come with an n-dexed account: the account your machine is enrolled under.</p>
<div class="cta">
<a class="btn btn-primary" href="/signup">Create an account</a>
<a class="btn btn-ghost" href="/login?next=/downloads">Log in</a>
</div>
</div>

<div id="picker" hidden>
<p class="dl-latest"><span class="dl-tag">Latest</span><strong id="latest-version"></strong><span class="dl-date" id="latest-date"></span></p>
<label class="dl-label" for="platform">Platform</label>
<div class="dl-pick">
<select id="platform"></select>
<button type="button" class="btn btn-primary" id="download">Download</button>
</div>
<p class="dl-meta" id="file-meta"></p>
<p class="dl-sha" id="file-sha" hidden><span>SHA-256</span><code id="file-sha-value"></code></p>
<div class="dl-terminal" id="terminal" hidden>
<p class="dl-label" id="terminal-label">Or download and install it from Terminal</p>
<div class="dl-command">
<pre><code id="command"></code></pre>
<button type="button" class="btn btn-ghost" id="copy-command">Copy</button>
</div>
<p class="dl-hint" id="command-note"></p>
<span class="sr" id="command-status" role="status"></span>
</div>
</div>

<p class="dl-error" id="error" role="alert"></p>
</div>
<noscript><p class="dl-error">Downloading needs JavaScript.</p></noscript>
</div>
</section>

<section class="section alt" id="install">
<div class="wrap">
<div class="section-head">
<p class="kicker">Install</p>
<h2>Then run its installer</h2>
<p>The installer copies n-dexed into your programs folder and adds it to your <code>PATH</code>. Then it walks you through the rest: the model, the certificates, the router, and enrolling the machine with an <a href="/account">API key</a> of your account.</p>
<p>The command beside the download button starts it for you. For a file you downloaded, these are the steps.</p>
</div>
<div class="installs">
${install(
  'darwin',
  'macOS',
  { intro: `Open FILE to unpack it, if your browser hasn't already, then go on in Terminal. ${NOTARIZED}`, lines: ['cd ~/Downloads/FOLDER', 'xattr -d com.apple.quarantine n-dexed', './n-dexed install'] },
  { intro: `In Terminal. ${NOTARIZED}`, lines: ['cd ~/Downloads', 'xattr -d com.apple.quarantine FILE', 'chmod +x FILE', './FILE install'] },
)}
${install(
  'linux',
  'Linux',
  { intro: 'In a terminal:', lines: ['cd ~/Downloads', 'tar -xzf FILE', 'cd FOLDER', './n-dexed install'] },
  { intro: 'In a terminal:', lines: ['cd ~/Downloads', 'chmod +x FILE', './FILE install'] },
)}
${install('windows', 'Windows', {
  intro: 'In PowerShell. <code>Unblock-File</code> takes off the mark Windows puts on downloaded files.',
  lines: ['cd ~\\Downloads', 'Unblock-File .\\FILE', '.\\FILE install'],
})}
</div>
</div>
</section>

<section class="section" id="versions" hidden>
<div class="wrap">
<div class="section-head">
<p class="kicker">All versions</p>
<h2>Every build, for every platform</h2>
<p>A new version is published whenever n-dexed changes. Each comes with a checksums file: check a download with <code>shasum -a 256 -c SHA256SUMS --ignore-missing</code> in the folder that holds both.</p>
</div>
<div class="versions" id="versions-list"></div>
</div>
</section>
</main>

${siteFooter(o.year)}
</body>
</html>
`;
}
