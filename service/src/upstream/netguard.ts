// Guards against server-side request forgery. Machine endpoints are supplied
// by users, and the service calls them from inside a VPC, so without checks a
// user could point a "machine" at the task metadata endpoint or at internal
// hosts. Every connection is checked, after DNS resolution, so a name that
// later re-resolves to an internal address (DNS rebinding) is caught too.

import dns from 'node:dns';
import { BlockList, isIP } from 'node:net';
import { badRequest } from '../errors.js';

// Never reachable, whatever the configuration.
const ALWAYS = new BlockList();
ALWAYS.addSubnet('0.0.0.0', 8, 'ipv4');
ALWAYS.addSubnet('169.254.0.0', 16, 'ipv4'); // link-local: EC2 and ECS metadata endpoints
ALWAYS.addSubnet('192.0.0.0', 24, 'ipv4'); // IETF protocol assignments
ALWAYS.addSubnet('224.0.0.0', 4, 'ipv4'); // multicast
ALWAYS.addSubnet('240.0.0.0', 4, 'ipv4'); // reserved, broadcast
ALWAYS.addSubnet('fe80::', 10, 'ipv6'); // link-local
ALWAYS.addSubnet('ff00::', 8, 'ipv6'); // multicast
ALWAYS.addSubnet('fd00:ec2::', 64, 'ipv6'); // EC2 IPv6 metadata endpoint
ALWAYS.addSubnet('::', 96, 'ipv6'); // unspecified and IPv4-compatible (::1 is handled separately)
ALWAYS.addSubnet('100::', 64, 'ipv6'); // discard

// Reachable only with ALLOW_PRIVATE_UPSTREAMS.
const PRIVATE = new BlockList();
PRIVATE.addSubnet('10.0.0.0', 8, 'ipv4');
PRIVATE.addSubnet('100.64.0.0', 10, 'ipv4'); // carrier-grade NAT
PRIVATE.addSubnet('127.0.0.0', 8, 'ipv4');
PRIVATE.addSubnet('172.16.0.0', 12, 'ipv4');
PRIVATE.addSubnet('192.168.0.0', 16, 'ipv4');
PRIVATE.addSubnet('198.18.0.0', 15, 'ipv4');
PRIVATE.addSubnet('fc00::', 7, 'ipv6'); // unique local
PRIVATE.addSubnet('64:ff9b::', 96, 'ipv6'); // NAT64, which can reach private IPv4

/** Why an address may not be contacted, or null if it may. */
export function blockedReason(address: string, allowPrivate: boolean): string | null {
  const family = isIP(address);
  if (family === 0) return 'not an IP address';
  let addr = address;
  let type: 'ipv4' | 'ipv6' = family === 4 ? 'ipv4' : 'ipv6';
  if (type === 'ipv6') {
    const canonical = new URL(`http://[${addr}]/`).hostname.slice(1, -1);
    const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
    if (mapped) {
      const hi = parseInt(mapped[1]!, 16);
      const lo = parseInt(mapped[2]!, 16);
      addr = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
      type = 'ipv4';
    } else if (canonical === '::1') {
      return allowPrivate ? null : 'loopback address';
    }
  }
  if (ALWAYS.check(addr, type)) return 'link-local, metadata, multicast or reserved address';
  if (!allowPrivate && PRIVATE.check(addr, type)) return 'private or loopback address';
  return null;
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;

/** A dns.lookup replacement for http.request that refuses blocked addresses. */
export function guardedLookup(allowPrivate: boolean) {
  return (hostname: string, options: dns.LookupOptions, callback: LookupCallback): void => {
    dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err, '');
      // Refuse the name if any of its addresses is blocked, rather than
      // picking an allowed one: mixed answers are a rebinding tell.
      for (const a of addresses) {
        const reason = blockedReason(a.address, allowPrivate);
        if (reason) {
          const e: NodeJS.ErrnoException = new Error(`${hostname} resolves to ${a.address}, a ${reason}`);
          e.code = 'EADDRBLOCKED';
          return callback(e, '');
        }
      }
      const first = addresses[0];
      if (!first) return callback(Object.assign(new Error(`${hostname} has no addresses`), { code: 'ENOTFOUND' }), '');
      if (options.all) callback(null, addresses);
      else callback(null, first.address, first.family);
    });
  };
}

/**
 * Validates a machine endpoint given at registration and returns its origin.
 * Names are checked again at every connection, by guardedLookup.
 */
export function parseEndpoint(raw: string, opts: { allowPlaintext: boolean; allowPrivate: boolean }): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw badRequest('endpoint: not a valid URL', 'invalid_endpoint');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && opts.allowPlaintext)) {
    throw badRequest(
      opts.allowPlaintext ? 'endpoint: must be an http:// or https:// URL' : 'endpoint: must be an https:// URL',
      'invalid_endpoint',
    );
  }
  if (url.username || url.password) throw badRequest('endpoint: must not contain credentials', 'invalid_endpoint');
  if ((url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) {
    throw badRequest('endpoint: give only scheme, host and port, such as https://host.example.com:9001', 'invalid_endpoint');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) {
    const reason = blockedReason(host, opts.allowPrivate);
    if (reason) throw badRequest(`endpoint: ${host} is a ${reason}`, 'invalid_endpoint');
  } else if (!opts.allowPrivate && (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal'))) {
    throw badRequest(`endpoint: ${host} is not a public host name`, 'invalid_endpoint');
  }
  return url.origin;
}
