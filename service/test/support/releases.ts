// A bucket of n-dexed binaries in memory, laid out as the release workflow
// writes it, for tests that download without S3.

import type { ReleaseSource, StoredObject } from '../../src/releases/store.js';

export const PLATFORMS = ['darwin-amd64', 'darwin-arm64', 'linux-amd64', 'linux-arm64', 'windows-amd64', 'windows-arm64'];

export const sha = (seed: string) => seed.repeat(64).slice(0, 64);

/**
 * A platform's download as scripts/build.sh names it: a .zip (macOS) or
 * .tar.gz (Linux) archive, or with archives false the bare program of the
 * versions published before them. Windows gets the .exe either way.
 */
export function fileName(v: string, platform: string, archives = false): string {
  const base = `n-dexed-${v}-${platform}`;
  if (platform.startsWith('windows')) return `${base}.exe`;
  if (!archives) return base;
  return platform.startsWith('darwin') ? `${base}.zip` : `${base}.tar.gz`;
}

/** The objects of one published version, as scripts/publish.sh uploads them. */
export function version(v: string, published: string, platforms = PLATFORMS, archives = false): StoredObject[] {
  const at = new Date(published);
  return [
    ...platforms.map((p, i) => ({ key: `${v}/${fileName(v, p, archives)}`, size: 8_000_000 + i, modified: at })),
    { key: `${v}/SHA256SUMS`, size: 566, modified: at },
    { key: `${v}/build.json`, size: 1125, modified: at },
  ];
}

/** latest.json for a version: its build.json. */
export function latestJson(v: string, platforms = PLATFORMS, archives = false): string {
  return JSON.stringify({
    version: v,
    commit: 'c2b430c3cdc9284f2d98ebb483952cc185c590a7',
    run: 2,
    built: '2026-12-12T23:49:07Z',
    files: Object.fromEntries(
      platforms.map((p, i) => [p, { path: `${v}/${fileName(v, p, archives)}`, sha256: sha(String(i)) }]),
    ),
  });
}

export class MemoryReleaseSource implements ReleaseSource {
  objects: StoredObject[];
  files = new Map<string, string>();
  /** Set to make every call fail, as when S3 cannot be reached. */
  failing = false;
  lists = 0;
  links: { key: string; filename: string; contentType: string; ttlSeconds: number }[] = [];

  constructor(objects: StoredObject[] = [], latest?: string) {
    this.objects = objects;
    if (latest !== undefined) this.files.set('latest.json', latest);
  }

  /** The bucket the release workflow leaves after publishing 0.1.0 and then 0.1.1. */
  static sample(): MemoryReleaseSource {
    return new MemoryReleaseSource(
      [...version('0.1.0', '2026-12-12T23:45:35Z'), ...version('0.1.1', '2026-12-12T23:49:17Z'), { key: 'latest.json', size: 1125, modified: new Date('2026-12-12T23:49:18Z') }],
      latestJson('0.1.1'),
    );
  }

  async list() {
    if (this.failing) throw new Error('S3 is unreachable');
    this.lists++;
    return this.objects;
  }

  async read(key: string) {
    if (this.failing) throw new Error('S3 is unreachable');
    return this.files.get(key) ?? null;
  }

  async link(key: string, filename: string, contentType: string, ttlSeconds: number) {
    if (this.failing) throw new Error('S3 is unreachable');
    this.links.push({ key, filename, contentType, ttlSeconds });
    return `https://binaries.example.test/${key}?signature=test`;
  }
}
