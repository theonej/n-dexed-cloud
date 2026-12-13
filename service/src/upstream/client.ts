// HTTP(S) client for machines' n-dexed servers. One keep-alive agent per
// machine carries its TLS settings: the machine's own certificate authority
// (n-dexed install creates a private one) and, for mutual TLS, the client
// certificate and key the owner registered.

import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import type { Machine, MachineSecret } from '../db/machines.js';
import type { SecretCipher } from '../crypto/cipher.js';
import { blockedReason, guardedLookup } from './netguard.js';

export class UpstreamError extends Error {
  readonly code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = 'UpstreamError';
    this.code = code;
  }
}

export interface Target {
  machine: Machine;
  url: URL;
  agent: http.Agent;
  headers: Record<string, string>;
}

interface CachedTarget {
  credentialVersion: number;
  endpoint: string;
  url: URL;
  agent: http.Agent;
  headers: Record<string, string>;
}

const MAX_CACHED = 1_000;

export function machineEncryptionContext(m: Pick<Machine, 'machineId' | 'accountId'>) {
  return { purpose: 'machine-credentials', machineId: m.machineId, accountId: m.accountId };
}

export class UpstreamClient {
  private readonly cache = new Map<string, CachedTarget>();
  private readonly building = new Map<string, Promise<CachedTarget>>();
  private readonly lookup: ReturnType<typeof guardedLookup>;

  constructor(
    private readonly cipher: SecretCipher,
    private readonly opts: { allowPrivate: boolean; connectTimeoutMs: number },
  ) {
    this.lookup = guardedLookup(opts.allowPrivate);
  }

  /** Connection settings for a machine, decrypting its credentials on first use. */
  async target(machine: Machine): Promise<Target> {
    let t = this.cache.get(machine.machineId);
    if (!t || t.credentialVersion !== machine.credentialVersion || t.endpoint !== machine.endpoint) {
      // Concurrent requests for the same machine share one build (and one agent).
      const buildKey = `${machine.machineId}@${machine.credentialVersion}@${machine.endpoint}`;
      let pending = this.building.get(buildKey);
      if (!pending) {
        pending = this.build(machine).finally(() => this.building.delete(buildKey));
        this.building.set(buildKey, pending);
      }
      const built = await pending;
      const current = this.cache.get(machine.machineId);
      if (current === built) return { machine, url: built.url, agent: built.agent, headers: built.headers };
      current?.agent.destroy();
      this.cache.delete(machine.machineId);
      t = built;
      if (this.cache.size >= MAX_CACHED) {
        const [oldestId, oldest] = this.cache.entries().next().value!;
        oldest.agent.destroy();
        this.cache.delete(oldestId);
      }
    } else {
      this.cache.delete(machine.machineId); // re-insert below: most recently used last
    }
    this.cache.set(machine.machineId, t);
    return { machine, url: t.url, agent: t.agent, headers: t.headers };
  }

  forget(machineId: string) {
    this.cache.get(machineId)?.agent.destroy();
    this.cache.delete(machineId);
  }

  close() {
    for (const t of this.cache.values()) t.agent.destroy();
    this.cache.clear();
  }

  private async build(m: Machine): Promise<CachedTarget> {
    const secret: MachineSecret = m.encryptedSecret
      ? JSON.parse(await this.cipher.decrypt(m.encryptedSecret, machineEncryptionContext(m)))
      : {};
    const url = new URL(m.endpoint);
    const headers: Record<string, string> = {};
    if (secret.apiKey) headers.authorization = `Bearer ${secret.apiKey}`;
    const common = { keepAlive: true, maxSockets: 8, maxFreeSockets: 2, scheduling: 'lifo' as const };
    const agent =
      url.protocol === 'https:'
        ? new https.Agent({
            ...common,
            minVersion: 'TLSv1.2',
            ...(m.auth.caCert ? { ca: m.auth.caCert } : {}),
            ...(m.auth.type === 'mtls' ? { cert: m.auth.clientCert, key: secret.clientKey } : {}),
          })
        : new http.Agent(common);
    return { credentialVersion: m.credentialVersion, endpoint: m.endpoint, url, agent, headers };
  }

  /**
   * Sends a request and resolves when the response headers arrive. Rejects with
   * UpstreamError when the machine cannot be reached or the connection fails
   * before it answers; the caller may then try another machine. Aborting the
   * signal destroys the request (and any response being read).
   */
  request(
    t: Target,
    req: { method: 'GET' | 'POST'; path: string; body?: Buffer; signal?: AbortSignal; headers?: Record<string, string> },
  ): Promise<http.IncomingMessage> {
    return new Promise((resolve, reject) => {
      const hostname = t.url.hostname.replace(/^\[|\]$/g, '');
      // Node skips the lookup function for IP literals, so check them here.
      if (isIP(hostname)) {
        const reason = blockedReason(hostname, this.opts.allowPrivate);
        if (reason) return reject(new UpstreamError(`${hostname} is a ${reason}`, 'EADDRBLOCKED'));
      }
      const headers: Record<string, string | number> = {
        ...req.headers,
        ...t.headers,
        accept: 'application/json, text/event-stream',
      };
      if (req.body) {
        headers['content-type'] = 'application/json';
        headers['content-length'] = req.body.length;
      }
      const mod = t.url.protocol === 'https:' ? https : http;
      const r = mod.request({
        protocol: t.url.protocol,
        hostname,
        port: t.url.port || (t.url.protocol === 'https:' ? 443 : 80),
        path: req.path,
        method: req.method,
        headers,
        agent: t.agent,
        lookup: this.lookup,
        ...(req.signal ? { signal: req.signal } : {}),
      });

      let connectTimer: NodeJS.Timeout | undefined;
      r.on('socket', (socket) => {
        if (r.reusedSocket) return;
        connectTimer = setTimeout(
          () => r.destroy(new UpstreamError(`no connection within ${this.opts.connectTimeoutMs} ms`, 'ECONNTIMEOUT')),
          this.opts.connectTimeoutMs,
        );
        socket.once(t.url.protocol === 'https:' ? 'secureConnect' : 'connect', () => clearTimeout(connectTimer));
      });
      r.on('response', (res) => {
        clearTimeout(connectTimer);
        resolve(res);
      });
      r.on('error', (err: NodeJS.ErrnoException) => {
        clearTimeout(connectTimer);
        if (err instanceof UpstreamError || err.name === 'AbortError') return reject(err);
        reject(new UpstreamError(describe(err), err.code ?? 'EUPSTREAM'));
      });
      r.end(req.body);
    });
  }
}

/** Reads a whole response body, up to maxBytes. */
export async function readBody(res: http.IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res) {
    size += (chunk as Buffer).length;
    if (size > maxBytes) {
      res.destroy();
      throw new UpstreamError(`response larger than ${maxBytes} bytes`, 'ETOOLARGE');
    }
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

// Errors that mean no connection could be made at all: refused, or nothing
// answered. For a machine on a home network, the usual cause is that no port
// forwarding leads to it. A name that does not resolve, a TLS failure or an
// HTTP error mean something else, and connections that broke after they
// were made are not counted.
const NO_CONNECTION = new Set(['ECONNTIMEOUT', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EHOSTDOWN', 'ETIMEDOUT']);

/** Whether err means the machine could not be connected to at all. */
export function isNoConnection(err: unknown): boolean {
  return err instanceof UpstreamError && NO_CONNECTION.has(err.code);
}

function describe(err: NodeJS.ErrnoException): string {
  switch (err.code) {
    case 'ECONNREFUSED':
      return 'connection refused: is n-dexed serving on that port?';
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return `host name not found (${err.code})`;
    case 'ERR_TLS_CERT_ALTNAME_INVALID':
      return "the machine's certificate does not cover this host name; re-run n-dexed install with -hosts <name>";
    case 'SELF_SIGNED_CERT_IN_CHAIN':
    case 'DEPTH_ZERO_SELF_SIGNED_CERT':
    case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
    case 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY':
    case 'CERT_SIGNATURE_FAILURE': // signed by another authority with the same name
      return `the machine's certificate is not trusted (${err.code}); register the machine's ca.crt as auth.caCert`;
    case 'CERT_HAS_EXPIRED':
      return "the machine's certificate has expired";
    default:
      if (/ALERT_(CERTIFICATE_REQUIRED|BAD_CERTIFICATE|UNKNOWN_CA|CERTIFICATE_REVOKED)/.test(err.code ?? '')) {
        return `the machine refused the client certificate (${err.code}); was it revoked, or issued by another authority?`;
      }
      return err.code ? `${err.code}: ${err.message}` : err.message;
  }
}
