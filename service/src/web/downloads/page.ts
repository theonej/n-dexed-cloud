// The download page at /downloads, in the website's style: the latest build
// for this computer, every version for every platform, and how to install.
//
// Downloads need an account, because the binaries are in a private bucket:
// the script (scripts.ts) lists the versions with the tab's session and asks
// the API for a short-lived link to the chosen file. Signed out, the page says
// so and offers to sign up or log in; the install steps show either way.

import { siteFooter, siteHead, siteHeader } from '../site/page.js';

export interface DownloadsPageOptions {
  /** URLs of the website's stylesheet, this page's own, and its script. */
  siteCss: string;
  css: string;
  js: string;
  year: number;
}

const DESCRIPTION = 'Download n-dexed for macOS, Linux or Windows, then run its installer to enroll your machine in the n-dexed network.';

/** One operating system's install steps; FILE is where the script puts the chosen file's name. */
const install = (os: string, title: string, intro: string, lines: string[]) => `<article class="install" data-os="${os}">
<div>
<h3>${title}</h3>
<p>${intro}</p>
</div>
<pre><code>${lines.map((l) => l.replaceAll('FILE', `<span class="file-name" data-os="${os}">n-dexed-…</span>`)).join('\n')}</code></pre>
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
<p class="lede">The program that runs models on your machine and enrolls it in the network. It is a single file: download it for your platform, then run its installer.</p>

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
</div>
<div class="installs">
${install('darwin', 'macOS', "In Terminal. macOS holds back downloads that Apple hasn't notarized, as this one isn't yet: the first line lets it run.", [
  'cd ~/Downloads',
  'xattr -d com.apple.quarantine FILE',
  'chmod +x FILE',
  './FILE install',
])}
${install('linux', 'Linux', 'In a terminal:', ['cd ~/Downloads', 'chmod +x FILE', './FILE install'])}
${install('windows', 'Windows', 'In PowerShell. <code>Unblock-File</code> takes off the mark Windows puts on downloaded files.', [
  'cd ~\\Downloads',
  'Unblock-File .\\FILE',
  '.\\FILE install',
])}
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
