// The install script for macOS and Linux (/install.sh): the download codes
// that let it download without credentials, the API that hands them out and
// lets the script download with them, and the script itself, run with sh as
// the command runs it, against archives packed as scripts/build.sh packs them.

import { execFile, execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DownloadCodes } from '../src/releases/codes.js';
import { ReleaseStore } from '../src/releases/store.js';
import { installCommand, installScript } from '../src/web/downloads/install.js';
import { type Harness, startHarness } from './support/harness.js';
import { MemoryReleaseSource, fileName, version } from './support/releases.js';

const execFileP = promisify(execFile);
const RAW = readFileSync(new URL('../src/web/downloads/install.sh', import.meta.url), 'utf8');
const has = (program: string) => {
  try {
    execFileSync('/bin/sh', ['-c', `command -v ${program}`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

describe('download codes', () => {
  const codes = new DownloadCodes('a secret of at least thirty-two characters', 3600);
  const now = Date.parse('2026-12-13T12:00:00Z');

  it('work until they run out', () => {
    const { code, expiresAt } = codes.issue(now);
    expect(code).toMatch(/^[0-9a-z]+\.[A-Za-z0-9_-]{22}$/);
    expect(code.length).toBeLessThan(32);
    expect(expiresAt).toBe('2026-12-13T13:00:00.000Z');
    expect(codes.verify(code, now)).toBe(true);
    expect(codes.verify(code, now + 3_599_000)).toBe(true);
    expect(codes.verify(code, now + 3_600_000)).toBe(false);
  });

  it('cannot be made without the secret, or changed', () => {
    const { code } = codes.issue(now);
    const [stamp, mac] = code.split('.') as [string, string];
    expect(new DownloadCodes('another secret of thirty-two characters', 3600).verify(code, now)).toBe(false);
    // A later end, with the same signature.
    expect(codes.verify(`${(parseInt(stamp, 36) + 86_400).toString(36)}.${mac}`, now)).toBe(false);
    expect(codes.verify(`${stamp}.${mac.slice(0, -1)}${mac.endsWith('A') ? 'B' : 'A'}`, now)).toBe(false);
    for (const bad of ['', stamp, `${code}x`, `${stamp}.${mac}.${mac}`, `${stamp.toUpperCase()}.${mac}`]) expect(codes.verify(bad, now), bad).toBe(false);
  });
});

describe('the install script', () => {
  const VERSION = '0.2.0';
  const PLATFORMS = ['darwin-arm64', 'linux-amd64'];
  const canZip = has('zip') && has('unzip');
  const shells = ['/bin/sh', '/bin/dash', '/bin/bash'].filter(existsSync);

  let work: string;
  let h: Harness;
  let token: string;
  let files: Server;
  let filesBase: string;
  let corrupt = false;
  let script: string;
  const archives = new Map<string, Buffer>();

  beforeAll(async () => {
    // Its real path: on macOS the temporary folder is behind a link, which the script's $PWD resolves.
    work = realpathSync(mkdtempSync(join(tmpdir(), 'n-dexed-install-')));
    // Each archive holds a folder of its name with the program in it.
    for (const platform of PLATFORMS) {
      const name = fileName(VERSION, platform, true);
      if (name.endsWith('.zip') && !canZip) continue;
      const folder = name.replace(/\.(zip|tar\.gz)$/, '');
      const stage = join(work, 'stage', platform);
      mkdirSync(join(stage, folder), { recursive: true });
      writeFileSync(join(stage, folder, 'n-dexed'), `#!/bin/sh\necho "n-dexed ${VERSION} for ${platform}: $*"\n`, { mode: 0o755 });
      const out = join(work, name);
      if (name.endsWith('.zip')) execFileSync('zip', ['-q', '-r', '-X', out, folder], { cwd: stage });
      else execFileSync('tar', ['-czf', out, '-C', stage, folder]);
      archives.set(`${VERSION}/${name}`, readFileSync(out));
    }

    // The bucket's links lead here.
    files = createServer((req, res) => {
      const body = archives.get(decodeURIComponent((req.url ?? '/').slice(1).split('?')[0]!));
      if (!body) return res.writeHead(404).end();
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(corrupt ? Buffer.concat([body, Buffer.from('x')]) : body);
    });
    await new Promise<void>((resolve) => files.listen(0, '127.0.0.1', resolve));
    filesBase = `http://127.0.0.1:${(files.address() as AddressInfo).port}`;

    const sums = [...archives].map(([path, body]) => ({ path, sha256: createHash('sha256').update(body).digest('hex') }));
    const source = new MemoryReleaseSource(
      version(VERSION, '2026-12-13T09:00:00Z', PLATFORMS, true),
      JSON.stringify({ version: VERSION, files: Object.fromEntries(sums.map((f) => [f.path, f])) }),
    );
    source.link = async (key: string) => `${filesBase}/${key}`;
    h = await startHarness({}, undefined, { releases: new ReleaseStore(source) });
    ({ token } = await h.signup());

    script = (await (await fetch(`${h.base}/install.sh`)).text()).toString();
    // uname, as the platform under test has it.
    mkdirSync(join(work, 'bin'));
    writeFileSync(join(work, 'bin', 'uname'), '#!/bin/sh\ncase $1 in -s) echo "$FAKE_UNAME_S" ;; -m) echo "$FAKE_UNAME_M" ;; esac\n', { mode: 0o755 });
  });
  afterAll(async () => {
    await h?.close();
    await new Promise((resolve) => files?.close(resolve));
    if (work) rmSync(work, { recursive: true, force: true });
  });

  const newCode = async () => (await h.call('POST', '/v1/downloads/code', { token })).body.code as string;
  /**
   * The code with the end of its signature changed, so it is no longer valid.
   * Not always to "AA": one code in 256 already ends that way, and codes made
   * in the same second are the same, so a test would sometimes get the valid
   * code back.
   */
  const tamper = (code: string) => code.slice(0, -2) + (code.endsWith('AA') ? 'BA' : 'AA');

  interface Run {
    status: number;
    stdout: string;
    stderr: string;
    home: string;
  }

  /** Runs the script as the command does (curl … | sh -s -- <code>), in a home of its own unless one is given. */
  function run(
    code: string | undefined,
    opts: { os?: string; arch?: string; shell?: string; sh?: string; home?: string; path?: string; env?: Record<string, string> } = {},
  ): Promise<Run> {
    const home = opts.home ?? mkdtempSync(join(work, 'home-'));
    const env: Record<string, string> = {
      PATH: `${join(work, 'bin')}:${opts.path ? `${opts.path}:` : ''}/usr/bin:/bin`,
      HOME: home,
      SHELL: opts.shell ?? '/bin/zsh',
      N_DEXED_URL: h.base,
      FAKE_UNAME_S: opts.os ?? 'Linux',
      FAKE_UNAME_M: opts.arch ?? 'x86_64',
      ...opts.env,
    };
    return new Promise((resolve, reject) => {
      const child = spawn(opts.sh ?? '/bin/sh', ['-s', '--', ...(code === undefined ? [] : [code])], { env, cwd: home });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => (stdout += d));
      child.stderr.on('data', (d) => (stderr += d));
      child.on('error', reject);
      child.on('close', (status) => resolve({ status: status ?? -1, stdout, stderr, home }));
      child.stdin.end(script);
    });
  }

  const rc = (home: string, file: string) => readFileSync(join(home, file), 'utf8');
  const LINE = '\nexport PATH="$HOME/.local/bin:$PATH"  # added by n-dexed install\n';

  it('is served as plain text, downloading from this service', async () => {
    const res = await fetch(`${h.base}/install.sh`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(res.headers.get('cache-control')).toContain('max-age');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    const body = await res.text();
    const served = `http://localhost:${h.services.config.port}`;
    expect(body).toBe(RAW.replace("default_url='@N_DEXED_URL@'", `default_url='${served}'`));
    expect(body.startsWith('#!/bin/sh\n')).toBe(true);
    expect(body.trimEnd().endsWith('main "$@"')).toBe(true);
    for (const sh of shells) execFileSync(sh, ['-n', '-c', body]); // throws on a syntax error

    expect(installScript('https://example.com/')).toContain("default_url='https://example.com'\n");
    for (const bad of ["https://example.com/'; rm -rf ~; '", 'https://example.com/$(id)', 'ftp://example.com', 'example.com']) {
      expect(() => installScript(bad), bad).toThrow();
    }
  });

  it('gets a code for the command from a signed-in page, and downloads with it without credentials', async () => {
    expect((await h.call('POST', '/v1/downloads/code')).status).toBe(401);
    const issued = await h.call('POST', '/v1/downloads/code', { token });
    expect(issued.status).toBe(200);
    expect(issued.headers.get('cache-control')).toBe('no-store');
    expect(issued.body.command).toBe(installCommand(`http://localhost:${h.services.config.port}`, issued.body.code));
    expect(issued.body.command).toBe(`curl -fsSL http://localhost:${h.services.config.port}/install.sh | sh -s -- ${issued.body.code}`);
    expect(Date.parse(issued.body.expiresAt) - Date.now()).toBeGreaterThan(3_500_000);

    const file = (query: string, token?: string) => h.call('GET', `/v1/downloads/file?${query}`, { redirect: 'manual', ...(token ? { token } : {}) });
    const name = fileName(VERSION, 'linux-amd64', true);
    const res = await file(`platform=linux-amd64&code=${issued.body.code}`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${filesBase}/${VERSION}/${name}`);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-n-dexed-file')).toBe(name);
    expect(res.headers.get('x-n-dexed-version')).toBe(VERSION);
    expect(res.headers.get('x-n-dexed-sha256')).toBe(createHash('sha256').update(archives.get(`${VERSION}/${name}`)!).digest('hex'));
    // A session or an API key works too; nothing, or a code that is not right, does not.
    expect((await file('platform=linux-amd64', token)).status).toBe(302);
    expect((await file('platform=linux-amd64')).status).toBe(401);
    const tampered = await file(`platform=linux-amd64&code=${tamper(issued.body.code)}`);
    expect(tampered.status).toBe(401);
    expect(tampered.body.error.code).toBe('invalid_credentials');
    expect((await file(`platform=linux-arm64&code=${issued.body.code}`)).status).toBe(404);
  });

  it('installs the latest version for Linux in ~/.local/bin, and puts that folder on the PATH of new terminals', async () => {
    const code = await newCode();
    for (const sh of shells) {
      const first = await run(code, { sh });
      const bin = join(first.home, '.local', 'bin');
      expect(first, sh).toMatchObject({ status: 0, stderr: '' });
      expect(first.stdout).toContain(`Downloading the latest n-dexed for Linux (x86-64)...`);
      expect(first.stdout).toContain(`n-dexed ${VERSION} is installed: ${bin}/n-dexed`);
      expect(first.stdout).toContain(`Added ${bin} to your PATH in ${first.home}/.zshrc.`);
      expect(first.stdout).toContain(`\n  ${bin}/n-dexed install\n`);
      expect(statSync(join(bin, 'n-dexed')).mode & 0o777).toBe(0o755);
      expect((await execFileP(join(bin, 'n-dexed'), ['version'])).stdout).toBe(`n-dexed ${VERSION} for linux-amd64: version\n`);
      expect(rc(first.home, '.zshrc')).toBe(LINE);

      // Again: the program is replaced, and the startup file keeps its one line.
      const again = await run(code, { sh, home: first.home });
      expect(again.status).toBe(0);
      expect(again.stdout).toContain(`${first.home}/.zshrc puts ${bin} on your PATH.`);
      expect(rc(first.home, '.zshrc')).toBe(LINE);

      // From a terminal that already has the folder on its PATH: nothing to add, and the program runs by name.
      const onPath = await run(code, { sh, home: first.home, path: bin, shell: '/bin/bash' });
      expect(onPath.stdout).toContain('\n  n-dexed install\n');
      expect(existsSync(join(first.home, '.bashrc'))).toBe(false);
    }
  });

  it.skipIf(!canZip)('installs for macOS from its zip, adding to the startup file of its shell', async () => {
    const r = await run(await newCode(), { os: 'Darwin', arch: 'arm64', shell: '/bin/bash' });
    expect(r).toMatchObject({ status: 0, stderr: '' });
    expect(r.stdout).toContain('for macOS (Apple Silicon)...');
    expect((await execFileP(join(r.home, '.local', 'bin', 'n-dexed'))).stdout).toBe(`n-dexed ${VERSION} for darwin-arm64: \n`);
    expect(rc(r.home, '.bash_profile')).toBe(LINE);
  });

  it('adds the folder for bash on Linux and for fish, or leaves startup files alone when asked to', async () => {
    const code = await newCode();
    const bash = await run(code, { shell: '/usr/bin/bash' });
    expect(rc(bash.home, '.bashrc')).toBe(LINE);
    const fish = await run(code, { shell: '/opt/homebrew/bin/fish' });
    expect(rc(fish.home, '.config/fish/config.fish')).toBe('\nfish_add_path $HOME/.local/bin  # added by n-dexed install\n');
    // zsh reads .zshrc from ZDOTDIR, when it is set.
    const home = mkdtempSync(join(work, 'home-'));
    expect((await run(code, { home, env: { ZDOTDIR: join(home, 'zsh') } })).status).toBe(0);
    expect(rc(home, 'zsh/.zshrc')).toBe(LINE);
    const alone = await run(code, { env: { N_DEXED_NO_MODIFY_PATH: '1' } });
    expect(alone.status).toBe(0);
    expect(alone.stdout).toContain(`${alone.home}/.local/bin is not on your PATH.`);
    expect(existsSync(join(alone.home, '.zshrc'))).toBe(false);
  });

  it('updates n-dexed where its installer put it, or puts it where N_DEXED_BIN_DIR says', async () => {
    const code = await newCode();
    const home = mkdtempSync(join(work, 'home-'));
    mkdirSync(join(home, '.n-dexed'));
    writeFileSync(join(home, '.n-dexed', 'install.json'), JSON.stringify({ version: '0.1.4', binary: join(home, 'apps', 'n-dexed'), port: 9001 }, null, 2));
    const updated = await run(code, { home });
    expect(updated.status).toBe(0);
    expect(existsSync(join(home, 'apps', 'n-dexed'))).toBe(true);
    expect(existsSync(join(home, '.local'))).toBe(false);
    expect(rc(home, '.zshrc')).toBe('\nexport PATH="$HOME/apps:$PATH"  # added by n-dexed install\n');

    const chosen = await run(code, { env: { N_DEXED_BIN_DIR: 'tools/' } });
    expect(chosen.stdout).toContain(`is installed: ${chosen.home}/tools/n-dexed`);
  });

  it('says what is wrong, and installs nothing', async () => {
    const code = await newCode();
    const failed = async (r: Run, message: string) => {
      expect(r.status, r.stdout).toBe(1);
      expect(r.stderr).toContain(message);
      expect(existsSync(join(r.home, '.local'))).toBe(false);
    };
    await failed(await run(undefined), `n-dexed: this needs the download code that comes with the command. Copy the command from ${h.base}/downloads.`);
    await failed(await run('$(id)'), 'is not a download code');
    await failed(await run(tamper(code)), 'the download code has run out, or was not copied whole');
    await failed(await run(code, { os: 'MINGW64_NT-10.0-26100' }), 'On Windows, download the installer');
    await failed(await run(code, { arch: 'riscv64' }), 'there is no n-dexed for riscv64 processors');
    await failed(await run(code, { arch: 'aarch64' }), 'no n-dexed for Linux (ARM64) has been published yet');
    corrupt = true;
    try {
      await failed(await run(code), 'the download is damaged');
    } finally {
      corrupt = false;
    }
  });
});
