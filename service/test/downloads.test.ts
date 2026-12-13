// Downloads of n-dexed: the catalog built from the bucket's listing, the API
// that lists versions and hands out short-lived links, and the download page,
// which uses the website's styles and the account pages' session.

import vm from 'node:vm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ReleaseStore, buildCatalog, compareVersions, platformLabel } from '../src/releases/store.js';
import { SCRIPT_PARTS } from '../src/web/account/scripts.js';
import { DOWNLOAD_HELPERS } from '../src/web/downloads/helpers.js';
import { DOWNLOADS_JS, DOWNLOADS_PAGE_SCRIPT } from '../src/web/downloads/scripts.js';
import { MemoryReleaseSource, PLATFORMS, latestJson, sha, version } from './support/releases.js';
import { type Harness, startHarness } from './support/harness.js';

const BROWSER = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

describe('the catalog', () => {
  const sample = MemoryReleaseSource.sample();

  it('offers each complete version, newest first, with its binaries in platform order and then its checksums', () => {
    const catalog = buildCatalog(sample.objects, sample.files.get('latest.json')!);
    expect(catalog.latest).toBe('0.1.1');
    expect(catalog.releases.map((r) => r.version)).toEqual(['0.1.1', '0.1.0']);
    const [latest] = catalog.releases;
    expect(latest!.published).toBe('2026-12-12T23:49:17.000Z');
    expect(latest!.files.map((f) => f.platform)).toEqual(['darwin-arm64', 'darwin-amd64', 'linux-amd64', 'linux-arm64', 'windows-amd64', 'windows-arm64', null]);
    expect(latest!.files[0]).toEqual({
      name: 'n-dexed-0.1.1-darwin-arm64',
      path: '0.1.1/n-dexed-0.1.1-darwin-arm64',
      kind: 'binary',
      platform: 'darwin-arm64',
      label: 'macOS (Apple Silicon)',
      size: 8_000_001,
      sha256: sha(String(PLATFORMS.indexOf('darwin-arm64'))),
    });
    expect(latest!.files.at(-1)).toMatchObject({ name: 'SHA256SUMS', kind: 'checksums', label: 'Checksums (SHA-256)', sha256: null });
    expect(latest!.files.find((f) => f.platform === 'windows-arm64')!.name).toBe('n-dexed-0.1.1-windows-arm64.exe');
    // Checksums are known for the version latest.json describes.
    expect(catalog.releases[1]!.files.every((f) => f.sha256 === null)).toBe(true);
  });

  it('leaves out incomplete versions and anything publish.sh does not write', () => {
    const objects = [
      ...version('0.1.0', '2026-12-01T00:00:00Z'),
      ...version('0.1.2', '2026-12-03T00:00:00Z').filter((o) => !o.key.endsWith('build.json')), // still uploading
      { key: '0.1.0/notes.txt', size: 1, modified: new Date() },
      { key: '0.1.0/n-dexed-0.0.9-linux-amd64', size: 1, modified: new Date() }, // another version's file
      { key: '0.1.0/extra/n-dexed-0.1.0-linux-amd64', size: 1, modified: new Date() },
      { key: '0.1.0/n-dexed-0.1.0-linux-amd64.tar.gz.part', size: 1, modified: new Date() },
      { key: 'v2/build.json', size: 1, modified: new Date() },
      { key: 'README', size: 1, modified: new Date() },
    ];
    const catalog = buildCatalog(objects, latestJson('0.1.2'));
    expect(catalog.releases.map((r) => r.version)).toEqual(['0.1.0']);
    // latest.json names a version that is not complete: the newest complete one is latest.
    expect(catalog.latest).toBe('0.1.0');
    expect(catalog.releases[0]!.files).toHaveLength(PLATFORMS.length + 1);
  });

  it('offers the archives that versions come in now, beside the bare programs of older ones', () => {
    const objects = [...version('0.1.1', '2026-12-12T23:49:17Z'), ...version('0.1.2', '2026-12-13T09:00:00Z', PLATFORMS, true)];
    const catalog = buildCatalog(objects, latestJson('0.1.2', PLATFORMS, true));
    expect(catalog.latest).toBe('0.1.2');
    const [latest, older] = catalog.releases;
    expect(latest!.files.map((f) => [f.platform, f.name])).toEqual([
      ['darwin-arm64', 'n-dexed-0.1.2-darwin-arm64.zip'],
      ['darwin-amd64', 'n-dexed-0.1.2-darwin-amd64.zip'],
      ['linux-amd64', 'n-dexed-0.1.2-linux-amd64.tar.gz'],
      ['linux-arm64', 'n-dexed-0.1.2-linux-arm64.tar.gz'],
      ['windows-amd64', 'n-dexed-0.1.2-windows-amd64.exe'],
      ['windows-arm64', 'n-dexed-0.1.2-windows-arm64.exe'],
      [null, 'SHA256SUMS'],
    ]);
    expect(latest!.files.filter((f) => f.kind === 'binary').every((f) => f.sha256 !== null)).toBe(true);
    expect(latest!.files[0]!.label).toBe('macOS (Apple Silicon)');
    expect(older!.files.map((f) => f.name)).toContain('n-dexed-0.1.1-darwin-arm64');
  });

  it('serves archives as archives', async () => {
    const objects = [...version('0.1.1', '2026-12-12T23:49:17Z'), ...version('0.1.2', '2026-12-13T09:00:00Z', PLATFORMS, true)];
    const source = new MemoryReleaseSource(objects, latestJson('0.1.2', PLATFORMS, true));
    const store = new ReleaseStore(source);
    const types: [string, string][] = [
      ['darwin-arm64', 'application/zip'],
      ['linux-amd64', 'application/gzip'],
      ['windows-amd64', 'application/octet-stream'],
    ];
    for (const [platform, type] of types) {
      const link = await store.link({ platform });
      expect(source.links.at(-1), platform).toEqual({ key: link.path, filename: link.name, contentType: type, ttlSeconds: 300 });
    }
    await store.link({ platform: 'darwin-arm64', version: '0.1.1' });
    expect(source.links.at(-1)).toMatchObject({ filename: 'n-dexed-0.1.1-darwin-arm64', contentType: 'application/octet-stream' });
  });

  it('orders versions by their numbers, and trusts latest.json only for a version that is there', () => {
    const objects = [...version('0.1.9', '2026-12-01T00:00:00Z'), ...version('0.1.10', '2026-12-02T00:00:00Z')];
    expect(buildCatalog(objects, null).latest).toBe('0.1.10');
    expect(buildCatalog(objects, 'not json').latest).toBe('0.1.10');
    // latest.json only moves forward, so it is right even if the listing says otherwise.
    expect(buildCatalog(objects, latestJson('0.1.9')).latest).toBe('0.1.9');
    expect(buildCatalog([], null)).toEqual({ latest: null, releases: [] });
    expect(compareVersions('0.1.10', '0.1.9')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0', '0.99.99')).toBeGreaterThan(0);
  });

  it('names platforms for people', () => {
    expect(platformLabel('darwin', 'arm64')).toBe('macOS (Apple Silicon)');
    expect(platformLabel('darwin', 'amd64')).toBe('macOS (Intel)');
    expect(platformLabel('linux', 'amd64')).toBe('Linux (x86-64)');
    expect(platformLabel('windows', 'arm64')).toBe('Windows (ARM64)');
    expect(platformLabel('freebsd', 'riscv64')).toBe('freebsd (riscv64)');
  });
});

describe('the release store', () => {
  it('lists the bucket at most once a minute, and keeps the last catalog while the bucket cannot be read', async () => {
    const source = MemoryReleaseSource.sample();
    const errors: unknown[] = [];
    const store = new ReleaseStore(source, { cacheMs: 60_000, onError: (err) => errors.push(err) });
    await Promise.all([store.catalog(), store.catalog(), store.catalog()]);
    expect(source.lists).toBe(1);

    const stale = new ReleaseStore(source, { cacheMs: 0, onError: (err) => errors.push(err) });
    const first = await stale.catalog();
    source.failing = true;
    expect(await stale.catalog()).toEqual(first);
    expect(errors).toHaveLength(1);

    const cold = new ReleaseStore(source, { onError: (err) => errors.push(err) });
    await expect(cold.catalog()).rejects.toMatchObject({ status: 503, code: 'downloads_unavailable' });
  });

  it('links to a binary by platform, of the latest version or another, and to any file by its path', async () => {
    const source = MemoryReleaseSource.sample();
    const store = new ReleaseStore(source, { linkTtlSeconds: 120 });
    const before = Date.now();
    const latest = await store.link({ platform: 'linux-arm64' });
    expect(latest).toMatchObject({
      url: 'https://binaries.example.test/0.1.1/n-dexed-0.1.1-linux-arm64?signature=test',
      version: '0.1.1',
      name: 'n-dexed-0.1.1-linux-arm64',
      platform: 'linux-arm64',
      sha256: sha(String(PLATFORMS.indexOf('linux-arm64'))),
    });
    const expires = Date.parse(latest.expiresAt) - before;
    expect(expires).toBeGreaterThanOrEqual(120_000);
    expect(expires).toBeLessThan(125_000);
    expect(source.links.at(-1)).toEqual({
      key: '0.1.1/n-dexed-0.1.1-linux-arm64',
      filename: 'n-dexed-0.1.1-linux-arm64',
      contentType: 'application/octet-stream',
      ttlSeconds: 120,
    });

    expect(await store.link({ platform: 'windows-amd64', version: '0.1.0' })).toMatchObject({ name: 'n-dexed-0.1.0-windows-amd64.exe', sha256: null });
    expect(await store.link({ path: '0.1.0/SHA256SUMS' })).toMatchObject({ version: '0.1.0', name: 'SHA256SUMS', platform: null });
    expect(source.links.at(-1)!.contentType).toBe('text/plain; charset=utf-8');

    await expect(store.link({ platform: 'linux-amd64', version: '9.9.9' })).rejects.toMatchObject({ status: 404, code: 'release_not_found' });
    await expect(store.link({ platform: 'plan9-mips' })).rejects.toMatchObject({ status: 404, code: 'file_not_found' });
    // Only files of the catalog: build.json and latest.json are not offered.
    for (const path of ['0.1.1/build.json', 'latest.json', '../0.1.1/SHA256SUMS', '0.1.1/']) {
      await expect(store.link({ path }), path).rejects.toMatchObject({ status: 404, code: 'file_not_found' });
    }
    const empty = new ReleaseStore(new MemoryReleaseSource());
    await expect(empty.link({ platform: 'linux-amd64' })).rejects.toMatchObject({ status: 404, code: 'release_not_found' });
  });
});

describe('the downloads API', () => {
  let h: Harness;
  let token: string;
  let apiKey: string;

  beforeAll(async () => {
    h = await startHarness();
    ({ token } = await h.signup());
    apiKey = (await h.call('POST', '/v1/account/api-keys', { token, body: { name: 'ci' } })).body.key;
  });
  afterAll(async () => {
    await h.close();
  });

  it('needs a session or an API key', async () => {
    for (const path of ['/v1/downloads', '/v1/downloads/link?platform=linux-amd64']) {
      expect((await h.call('GET', path)).status, path).toBe(401);
    }
    expect((await h.call('GET', '/v1/downloads', { token })).status).toBe(200);
    expect((await h.call('GET', '/v1/downloads', { token: apiKey })).status).toBe(200);
  });

  it("lists the versions, with what the pages read: latest, and each file's kind, platform, label and size", async () => {
    const res = await h.call('GET', '/v1/downloads', { token });
    expect(res.body.latest).toBe('0.1.1');
    const latest = res.body.releases.find((r: { version: string }) => r.version === res.body.latest);
    for (const file of latest.files) {
      expect(['binary', 'checksums']).toContain(file.kind);
      expect(typeof file.label).toBe('string');
      expect(typeof file.size).toBe('number');
      if (file.kind === 'binary') expect(file.platform).toMatch(/^[a-z0-9]+-[a-z0-9]+$/);
    }
  });

  it('hands out a link that nothing should keep', async () => {
    const res = await h.call('GET', '/v1/downloads/link?platform=darwin-arm64', { token });
    expect(res.status).toBe(200);
    expect(res.body.url).toBe('https://binaries.example.test/0.1.1/n-dexed-0.1.1-darwin-arm64?signature=test');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect((await h.call('GET', '/v1/downloads/link?platform=linux-amd64&version=0.1.0', { token: apiKey })).body.name).toBe(
      'n-dexed-0.1.0-linux-amd64',
    );
    expect((await h.call('GET', `/v1/downloads/link?path=${encodeURIComponent('0.1.1/SHA256SUMS')}`, { token })).body.name).toBe('SHA256SUMS');
  });

  it('says what is wrong with a request', async () => {
    const bad = async (query: string) => (await h.call('GET', `/v1/downloads/link${query}`, { token })).status;
    expect(await bad('')).toBe(400);
    expect(await bad('?platform=linux-amd64&path=0.1.1/SHA256SUMS')).toBe(400);
    expect(await bad('?path=0.1.1/SHA256SUMS&version=0.1.1')).toBe(400);
    expect(await bad('?platform=Linux%20x64')).toBe(400);
    expect(await bad('?platform=linux-amd64&version=latest')).toBe(400);
    const missing = await h.call('GET', '/v1/downloads/link?platform=linux-amd64&version=0.9.0', { token });
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('release_not_found');
    expect((await h.call('GET', '/v1/downloads/link?platform=plan9-mips', { token })).body.error.code).toBe('file_not_found');
  });

  it('answers 503 when downloads are not set up', async () => {
    const off = await startHarness({}, undefined, { releases: null });
    try {
      const { token } = await off.signup();
      for (const path of ['/v1/downloads', '/v1/downloads/link?platform=linux-amd64']) {
        const res = await off.call('GET', path, { token });
        expect(res.status, path).toBe(503);
        expect(res.body.error.code).toBe('downloads_unavailable');
      }
    } finally {
      await off.close();
    }
  });
});

describe('the download page', () => {
  let h: Harness;
  let page: Response;
  let html: string;

  beforeAll(async () => {
    h = await startHarness();
    page = await fetch(`${h.base}/downloads`);
    html = await page.text();
  });
  afterAll(async () => {
    await h.close();
  });

  it('is served without credentials, in the website style, under a strict content security policy', async () => {
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toMatch(/^text\/html/);
    const csp = page.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(html).toContain('<title>Download n-dexed</title>');
    expect(html).not.toMatch(/<script>|<style|style="| on[a-z]+="/);

    const assets = [...html.matchAll(/(?:href|src)="(\/static\/[\w-]+\.(?:css|js)\?v=\w+)"/g)].map((m) => m[1]!);
    expect(assets).toEqual([
      expect.stringMatching(/^\/static\/site\.css\?/),
      expect.stringMatching(/^\/static\/downloads\.css\?/),
      expect.stringMatching(/^\/static\/downloads\.js\?/),
    ]);
    for (const asset of assets) {
      const res = await fetch(h.base + asset);
      expect(res.status, asset).toBe(200);
      expect(res.headers.get('cache-control')).toContain('max-age');
      if (asset.includes('.js')) {
        const code = await res.text();
        expect(code).toBe(DOWNLOADS_JS);
        new vm.Script(code); // throws on a syntax error
      }
    }
    // The same header and footer as the home page.
    const home = await (await fetch(`${h.base}/`, { headers: { accept: BROWSER } })).text();
    const header = (doc: string) => doc.slice(doc.indexOf('<header class="nav">'), doc.indexOf('</header>'));
    expect(header(html)).toBe(header(home).replaceAll('href="#', 'href="/#'));
    expect(home).toContain('<a href="/downloads">Download</a>');
  });

  it('has every element its script looks up', () => {
    const ids = new Set([...html.matchAll(/\sid="([\w-]+)"/g)].map((m) => m[1]));
    const lookups = [...DOWNLOADS_PAGE_SCRIPT.matchAll(/\$\("([\w-]+)"\)/g)].map((m) => m[1]!);
    expect(lookups.length).toBeGreaterThan(8);
    for (const id of lookups) expect(ids, id).toContain(id);
    for (const os of ['darwin', 'linux', 'windows']) expect(html).toContain(`<article class="install" data-os="${os}">`);
    expect(html).toContain('<span class="file-name" data-os="windows">');
    // The shared helpers find nothing themselves, so they work on any page that passes its elements in.
    expect([...DOWNLOAD_HELPERS.matchAll(/\$\(/g)]).toEqual([]);
    expect(SCRIPT_PARTS.extra.account).toBe(DOWNLOAD_HELPERS);
  });

  it('shows the install steps of the chosen platform, with the name of the Windows file', () => {
    // The install steps as the page has them, as far as showInstall looks.
    interface El {
      os: string;
      hidden: boolean;
      textContent: string;
      dataset: Record<string, string>;
    }
    const articles: El[] = [...html.matchAll(/<article class="install" data-os="(\w+)">/g)].map(([, os]) => ({
      os: os!,
      hidden: false,
      textContent: '',
      dataset: { os: os! },
    }));
    const spans: El[] = [...html.matchAll(/<span class="file-name" data-os="(\w+)">/g)].map(([, os]) => ({
      os: os!,
      hidden: false,
      textContent: 'n-dexed-…',
      dataset: {},
    }));
    const document = {
      querySelectorAll(selector: string): El[] {
        if (selector === '.install') return articles;
        const m = /^\.file-name\[data-os="(\w+)"\]$/.exec(selector);
        if (!m) throw new Error(`unexpected selector ${selector}`);
        return spans.filter((e) => e.os === m[1]);
      },
    };
    const code = /function showInstall\(os, name\) \{[\s\S]*?\n  \}\n/.exec(DOWNLOADS_PAGE_SCRIPT)![0];
    const showInstall = new Function('document', `${code}; return showInstall;`)(document) as (os: string, name?: string) => void;
    const shown = () => articles.filter((a) => !a.hidden).map((a) => a.os);

    showInstall('darwin', 'n-dexed-0.1.5-darwin-arm64.zip');
    expect(shown()).toEqual(['darwin']);
    expect(spans.map((e) => e.textContent)).toEqual(['n-dexed-…', 'n-dexed-…']);
    showInstall('windows', 'n-dexed-0.1.5-windows-amd64.exe');
    expect(shown()).toEqual(['windows']);
    expect(spans.map((e) => e.textContent)).toEqual(['n-dexed-0.1.5-windows-amd64.exe', 'n-dexed-0.1.5-windows-amd64.exe']);
    showInstall('');
    expect(shown()).toEqual(['darwin', 'linux', 'windows']);
  });

  it('offers the install command on macOS and Linux, and the Download button on Windows', () => {
    const code = /const installsByCommand = [^\n]*\n/.exec(DOWNLOAD_HELPERS)![0];
    const installsByCommand = new Function(`${code}; return installsByCommand;`)() as (platform: string) => boolean;
    expect(PLATFORMS.filter(installsByCommand)).toEqual(['darwin-amd64', 'darwin-arm64', 'linux-amd64', 'linux-arm64']);
    expect(html).toContain('<code id="command">');
    expect(html).toContain('<button type="button" class="btn btn-primary" id="download">Download</button>');
    expect(html).toContain('<a href="/install.sh">Read the script</a>');
  });

  it("keeps the command's download code fresh, asking for a new one only as it is about to run out", async () => {
    const code = /function keepInstallCommand\(element, token, answered\) \{[\s\S]*?\n  \}\n/.exec(DOWNLOAD_HELPERS)![0];
    let now = Date.parse('2026-12-13T12:00:00Z');
    let refuse = false;
    const asked: string[] = [];
    const answers: number[] = [];
    const timers: number[] = [];
    const api = async (method: string, path: string, _body: unknown, token: string) => {
      asked.push(`${method} ${path} ${token}`);
      if (refuse) return { ok: false, status: 401, body: { error: { code: 'invalid_credentials' } } };
      const n = asked.length;
      return { ok: true, status: 200, body: { code: `c${n}`, expiresAt: new Date(now + 3_600_000).toISOString(), command: `curl … c${n}` } };
    };
    const clock = { now: () => now, parse: Date.parse };
    const document = { createElement: () => ({ className: '', textContent: '' }) };
    const keep = new Function('api', 'setTimeout', 'clearTimeout', 'Date', 'document', `${code}; return keepInstallCommand;`)(
      api,
      (_fn: () => void, ms: number) => timers.push(ms),
      () => {},
      clock,
      document,
    );
    type Node = string | { className: string; textContent: string };
    const element = {
      nodes: ['Getting the command…'] as Node[],
      replaceChildren(...nodes: Node[]) {
        this.nodes = nodes;
      },
      get textContent() {
        return this.nodes.map((n) => (typeof n === 'string' ? n : n.textContent)).join('');
      },
    };
    const command = keep(element, 'tok', (r: { status: number }) => answers.push(r.status));

    expect((await command.get()).code).toBe('c1');
    expect(element.textContent).toBe('curl … c1');
    // A span to each word, and spaces between them, so that lines break only between words.
    expect(element.nodes).toEqual([{ className: 'word', textContent: 'curl' }, ' ', { className: 'word', textContent: '…' }, ' ', { className: 'word', textContent: 'c1' }]);
    // Renewed five minutes before the code runs out.
    expect(timers).toEqual([3_300_000]);
    // Copying again soon after takes the same code.
    now += 30 * 60_000;
    expect((await command.get()).code).toBe('c1');
    // Within five minutes of the end: a new code first.
    now += 26 * 60_000;
    expect((await command.get()).code).toBe('c2');
    expect(asked).toEqual(['POST /v1/downloads/code tok', 'POST /v1/downloads/code tok']);
    // A refusal goes to the page, and the command stays as it was.
    refuse = true;
    now += 60 * 60_000;
    expect(await command.get()).toBeNull();
    expect(answers).toEqual([200, 200, 401]);
    expect(element.textContent).toBe('curl … c2');
  });

  it('links only to places that exist', async () => {
    const paths = new Set([...html.matchAll(/href="(\/[\w-]*)(?:[?#][^"]*)?"/g)].map((m) => m[1]!));
    expect([...paths]).toEqual(expect.arrayContaining(['/', '/signup', '/login', '/account', '/docs', '/downloads']));
    for (const path of paths) {
      const res = await fetch(h.base + path, { headers: { accept: BROWSER } });
      expect(res.status, path).toBe(200);
      expect(res.headers.get('content-type'), path).toMatch(/^text\/html/);
    }
  });

  it('is offered on the account page, where sign-up leads', async () => {
    const account = await (await fetch(`${h.base}/account`)).text();
    expect(account).toContain('<li id="step-download">');
    expect(account).toContain('<select id="platform"></select>');
    expect(account).toContain('<code id="command">');
    expect(account).toContain('<a href="/install.sh">Read the script</a>');
    expect(account).toContain('<a href="/downloads">');
  });
});
