// The download page at /downloads, in the website's style: the latest build
// for this computer, every version for every platform, and how to install.
//
// Downloads need an account, because the binaries are in a private bucket:
// the script (scripts.ts) lists the versions with the tab's session. On
// macOS and Linux it shows the command that runs the install script
// (/install.sh) with a download code from the API: the script downloads the
// program and puts it on the PATH, and files that curl downloads get neither
// a browser's warning nor macOS's hold on downloaded programs. On Windows it
// asks the API for a short-lived link to the installer and starts the
// download. Signed out, the page says so and offers to sign up or log in;
// the install steps show either way.

import { siteFooter, siteHead, siteHeader } from '../site/page.js';

export interface DownloadsPageOptions {
  /** URLs of the website's stylesheet, this page's own, and its script. */
  siteCss: string;
  css: string;
  js: string;
  year: number;
}

const DESCRIPTION = 'Install n-dexed on macOS or Linux with one command, or download it for Windows, then run its installer to enroll your machine in the n-dexed network.';

/** One operating system's install steps. FILE stands for the downloaded file's name, which the script puts in. */
const install = (os: string, title: string, intro: string, lines: string[]) => `<article class="install" data-os="${os}">
<div>
<h3>${title}</h3>
<p>${intro}</p>
</div>
<pre><code>${lines.join('\n').replaceAll('FILE', `<span class="file-name" data-os="${os}">n-dexed-…</span>`)}</code></pre>
</article>`;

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
<p class="lede">The program that runs models on your machine and enrolls it in the network. It is a single program: one command installs it on macOS and Linux, and Windows has an installer to download.</p>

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
<div class="dl-terminal" id="terminal" hidden>
<p class="dl-label" id="terminal-label">Paste this in a terminal</p>
<div class="dl-command">
<pre><code id="command">Getting the command…</code></pre>
<button type="button" class="btn btn-ghost" id="copy-command">Copy</button>
</div>
<p class="dl-hint">It downloads n-dexed for the computer it runs on, puts it in <code>~/.local/bin</code> and adds that folder to your <code>PATH</code>. The code at its end works for an hour. <a href="/install.sh">Read the script</a></p>
<span class="sr" id="command-status" role="status"></span>
</div>
<p class="dl-meta" id="file-meta"></p>
<p class="dl-sha" id="file-sha" hidden><span>SHA-256</span><code id="file-sha-value"></code></p>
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
<p>It walks you through the rest: the model, the certificates, the router, and enrolling the machine with an <a href="/account">API key</a> of your account.</p>
</div>
<div class="installs">
${install('darwin', 'macOS', 'After the command, in a new Terminal window:', ['n-dexed install'])}
${install('linux', 'Linux', 'After the command, in a new terminal:', ['n-dexed install'])}
${install(
  'windows',
  'Windows',
  'In PowerShell. <code>Unblock-File</code> takes off the mark Windows puts on downloaded files. The installer copies n-dexed into your programs folder and adds it to your <code>PATH</code>.',
  ['cd ~\\Downloads', 'Unblock-File .\\FILE', '.\\FILE install'],
)}
</div>
<p class="install-note">A macOS or Linux file from the versions below installs by hand: unpack it, then run <code>./n-dexed install</code> in the folder it unpacks to. On macOS, run <code>xattr -d com.apple.quarantine n-dexed</code> there first: macOS holds back downloads that Apple hasn't notarized, as n-dexed isn't yet.</p>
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
