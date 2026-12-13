// The n-dexed program, as people download it: the versions in the S3 bucket
// that the n-dexed repository's release workflow publishes to
// (BINARIES_BUCKET), laid out as its scripts/publish.sh writes them:
//
//   <version>/n-dexed-<version>-<os>-<arch>.<ext>   the downloads: .zip (macOS) and
//                                                  .tar.gz (Linux) archives, .exe (Windows)
//   <version>/SHA256SUMS                           their checksums
//   <version>/build.json                           uploaded last: the version is complete
//   latest.json                                    build.json of the newest version
//
// Versions published before the archives hold bare programs instead:
// n-dexed-<version>-<os>-<arch>, with .exe on Windows.
//
// The bucket stays private. The catalog is built from a listing of it, kept
// for a minute, and each download is a presigned GET of one object that works
// for a few minutes.

import { GetObjectCommand, S3Client, paginateListObjectsV2 } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { notFound, unavailable } from '../errors.js';

export interface StoredObject {
  key: string;
  size: number;
  modified: Date;
}

/** Where the files are: the S3 bucket, or a fake in tests. */
export interface ReleaseSource {
  /** Every object. */
  list(): Promise<StoredObject[]>;
  /** An object's text, or null when there is no such object. */
  read(key: string): Promise<string | null>;
  /** A URL that downloads the object as a file with this name, and works for ttlSeconds. */
  link(key: string, filename: string, contentType: string, ttlSeconds: number): Promise<string>;
  close?(): void;
}

export class S3ReleaseSource implements ReleaseSource {
  private readonly s3: S3Client;

  constructor(
    private readonly bucket: string,
    region?: string,
  ) {
    this.s3 = new S3Client({ ...(region ? { region } : {}), maxAttempts: 3 });
  }

  async list(): Promise<StoredObject[]> {
    const out: StoredObject[] = [];
    for await (const page of paginateListObjectsV2({ client: this.s3 }, { Bucket: this.bucket })) {
      for (const o of page.Contents ?? []) {
        if (o.Key !== undefined && o.Size !== undefined) out.push({ key: o.Key, size: o.Size, modified: o.LastModified ?? new Date(0) });
      }
    }
    return out;
  }

  async read(key: string): Promise<string | null> {
    try {
      const res = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      return (await res.Body?.transformToString()) ?? '';
    } catch (err) {
      if ((err as { name?: string }).name === 'NoSuchKey') return null;
      throw err;
    }
  }

  link(key: string, filename: string, contentType: string, ttlSeconds: number): Promise<string> {
    const get = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      // Saved as a file under its own name, whatever the browser would make of it.
      ResponseContentDisposition: `attachment; filename="${filename}"`,
      ResponseContentType: contentType,
    });
    return getSignedUrl(this.s3, get, { expiresIn: ttlSeconds });
  }

  close() {
    this.s3.destroy();
  }
}

// ---- the catalog ----

export interface ReleaseFile {
  /** The file name, such as n-dexed-0.1.1-darwin-arm64.zip. */
  name: string;
  /** Its place in the bucket, such as 0.1.1/n-dexed-0.1.1-darwin-arm64.zip. */
  path: string;
  kind: 'binary' | 'checksums';
  /** os-arch, such as darwin-arm64, for a binary. */
  platform: string | null;
  /** For people: "macOS (Apple Silicon)", or "Checksums (SHA-256)". */
  label: string;
  size: number;
  /** Known for the latest version, from latest.json. */
  sha256: string | null;
}

export interface Release {
  version: string;
  /** When the version was complete: the time its build.json was uploaded. */
  published: string;
  /** Binaries in platform order, then the checksums. */
  files: ReleaseFile[];
}

export interface Catalog {
  /** The newest version, or null before the first one is published. */
  latest: string | null;
  /** Newest first. */
  releases: Release[];
}

const VERSION = /^\d+\.\d+\.\d+$/;
const BINARY = /^n-dexed-(\d+\.\d+\.\d+)-([a-z0-9]+)-([a-z0-9]+)(\.exe|\.zip|\.tar\.gz)?$/;
export const PLATFORM = /^[a-z0-9]+-[a-z0-9]+$/;

const OS_NAMES: Record<string, string> = { darwin: 'macOS', linux: 'Linux', windows: 'Windows' };
const ARCH_NAMES: Record<string, string> = { amd64: 'x86-64', arm64: 'ARM64' };
const MAC_ARCH_NAMES: Record<string, string> = { arm64: 'Apple Silicon', amd64: 'Intel' };
/** The order platforms are offered in; others follow, by name. */
const PLATFORM_ORDER = ['darwin-arm64', 'darwin-amd64', 'linux-amd64', 'linux-arm64', 'windows-amd64', 'windows-arm64'];

/** The type a file is served as, so that browsers know an archive when they see one. */
export function contentType(file: ReleaseFile): string {
  if (file.kind === 'checksums') return 'text/plain; charset=utf-8';
  if (file.name.endsWith('.zip')) return 'application/zip';
  if (file.name.endsWith('.tar.gz')) return 'application/gzip';
  return 'application/octet-stream';
}

/** "macOS (Apple Silicon)", "Linux (x86-64)". */
export function platformLabel(os: string, arch: string): string {
  const archName = (os === 'darwin' ? MAC_ARCH_NAMES[arch] : undefined) ?? ARCH_NAMES[arch] ?? arch;
  return `${OS_NAMES[os] ?? os} (${archName})`;
}

/** Compares versions such as 0.1.10 and 0.1.9 by their numbers. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i]! - pb[i]!;
  return 0;
}

function platformRank(platform: string): number {
  const i = PLATFORM_ORDER.indexOf(platform);
  return i === -1 ? PLATFORM_ORDER.length : i;
}

interface LatestJson {
  version?: unknown;
  files?: Record<string, { path?: unknown; sha256?: unknown }>;
}

/**
 * Builds the catalog from a listing of the bucket and the text of latest.json.
 * Only complete versions (those with a build.json) are offered, and only the
 * files publish.sh writes; anything else in the bucket is left out.
 */
export function buildCatalog(objects: StoredObject[], latestJson: string | null): Catalog {
  const byVersion = new Map<string, { published?: Date; files: ReleaseFile[] }>();
  for (const o of objects) {
    const parts = o.key.split('/');
    if (parts.length !== 2) continue;
    const [version, name] = parts as [string, string];
    if (!VERSION.test(version)) continue;
    const entry = byVersion.get(version) ?? { files: [] };
    byVersion.set(version, entry);
    if (name === 'build.json') {
      entry.published = o.modified;
      continue;
    }
    if (name === 'SHA256SUMS') {
      entry.files.push({ name, path: o.key, kind: 'checksums', platform: null, label: 'Checksums (SHA-256)', size: o.size, sha256: null });
      continue;
    }
    const m = BINARY.exec(name);
    if (!m || m[1] !== version) continue;
    const [, , os, arch] = m as unknown as [string, string, string, string];
    entry.files.push({ name, path: o.key, kind: 'binary', platform: `${os}-${arch}`, label: platformLabel(os, arch), size: o.size, sha256: null });
  }

  const releases: Release[] = [];
  for (const [version, entry] of byVersion) {
    if (!entry.published || !entry.files.some((f) => f.kind === 'binary')) continue;
    entry.files.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'binary' ? -1 : 1;
      return platformRank(a.platform ?? '') - platformRank(b.platform ?? '') || a.name.localeCompare(b.name);
    });
    releases.push({ version, published: entry.published.toISOString(), files: entry.files });
  }
  releases.sort((a, b) => compareVersions(b.version, a.version));

  // latest.json names the newest version; it only moves forward, so it wins
  // over the listing unless the version it names is incomplete or gone.
  let latest = releases[0]?.version ?? null;
  let info: LatestJson | null = null;
  try {
    info = latestJson ? (JSON.parse(latestJson) as LatestJson) : null;
  } catch {
    info = null;
  }
  const named = info && typeof info.version === 'string' ? releases.find((r) => r.version === info.version) : undefined;
  if (named) {
    latest = named.version;
    for (const file of named.files) {
      const sum = Object.values(info?.files ?? {}).find((f) => f?.path === file.path)?.sha256;
      if (typeof sum === 'string' && /^[0-9a-f]{64}$/.test(sum)) file.sha256 = sum;
    }
  }
  return { latest, releases };
}

// ---- the store ----

export interface DownloadLink {
  url: string;
  expiresAt: string;
  version: string;
  name: string;
  path: string;
  platform: string | null;
  size: number;
  sha256: string | null;
}

export interface ReleaseStoreOptions {
  /** How long a catalog is used before the bucket is listed again. */
  cacheMs?: number;
  /** How long a download link works. */
  linkTtlSeconds?: number;
  /** Told when the bucket could not be read. */
  onError?: (err: unknown) => void;
}

export class ReleaseStore {
  private cached: { at: number; catalog: Catalog } | undefined;
  private loading: Promise<Catalog> | undefined;
  private readonly cacheMs: number;
  readonly linkTtlSeconds: number;

  constructor(
    private readonly source: ReleaseSource,
    private readonly opts: ReleaseStoreOptions = {},
  ) {
    this.cacheMs = opts.cacheMs ?? 60_000;
    this.linkTtlSeconds = opts.linkTtlSeconds ?? 300;
  }

  /** The versions there are. While the bucket cannot be read, the last catalog read is used. */
  async catalog(): Promise<Catalog> {
    if (this.cached && Date.now() - this.cached.at < this.cacheMs) return this.cached.catalog;
    this.loading ??= (async () => {
      const [objects, latest] = await Promise.all([this.source.list(), this.source.read('latest.json')]);
      const catalog = buildCatalog(objects, latest);
      this.cached = { at: Date.now(), catalog };
      return catalog;
    })().finally(() => {
      this.loading = undefined;
    });
    try {
      return await this.loading;
    } catch (err) {
      this.opts.onError?.(err);
      if (this.cached) return this.cached.catalog;
      throw unavailable('downloads are unavailable right now; try again in a minute', 'downloads_unavailable', 60);
    }
  }

  /**
   * A link to one file: the binary for a platform, of a version or the latest
   * one, or any file of the catalog by its path.
   */
  async link(q: { platform?: string | undefined; version?: string | undefined; path?: string | undefined }): Promise<DownloadLink> {
    const catalog = await this.catalog();
    let release: Release | undefined;
    let file: ReleaseFile | undefined;
    if (q.path !== undefined) {
      release = catalog.releases.find((r) => q.path!.startsWith(`${r.version}/`));
      file = release?.files.find((f) => f.path === q.path);
      if (!file) throw notFound(`no download at ${q.path}`, 'file_not_found');
    } else {
      const version = q.version ?? catalog.latest;
      if (!version) throw notFound('no version has been published yet', 'release_not_found');
      release = catalog.releases.find((r) => r.version === version);
      if (!release) throw notFound(`no version ${version}`, 'release_not_found');
      file = release.files.find((f) => f.platform === q.platform);
      if (!file) throw notFound(`version ${version} has no build for ${q.platform}`, 'file_not_found');
    }
    let url: string;
    try {
      url = await this.source.link(file.path, file.name, contentType(file), this.linkTtlSeconds);
    } catch (err) {
      this.opts.onError?.(err);
      throw unavailable('downloads are unavailable right now; try again in a minute', 'downloads_unavailable', 60);
    }
    return {
      url,
      expiresAt: new Date(Date.now() + this.linkTtlSeconds * 1000).toISOString(),
      version: release!.version,
      name: file.name,
      path: file.path,
      platform: file.platform,
      size: file.size,
      sha256: file.sha256,
    };
  }

  close() {
    this.source.close?.();
  }
}
