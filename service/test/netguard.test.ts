import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/errors.js';
import { blockedReason, guardedLookup, parseEndpoint } from '../src/upstream/netguard.js';

describe('blockedReason', () => {
  it.each([
    '169.254.169.254', // EC2 metadata
    '169.254.170.2', // ECS task metadata
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    'fe80::1',
    'fd00:ec2::254',
    '::',
    '::ffff:169.254.169.254',
    '::ffff:a9fe:a9fe',
  ])('always refuses %s', (addr) => {
    expect(blockedReason(addr, true)).not.toBeNull();
    expect(blockedReason(addr, false)).not.toBeNull();
  });

  it.each(['10.1.2.3', '172.16.0.1', '192.168.1.10', '127.0.0.1', '100.64.0.1', '::1', 'fd12:3456::1', '::ffff:10.0.0.1'])(
    'refuses private address %s unless private upstreams are allowed',
    (addr) => {
      expect(blockedReason(addr, false)).not.toBeNull();
      expect(blockedReason(addr, true)).toBeNull();
    },
  );

  it.each(['8.8.8.8', '203.0.114.7', '2606:4700:4700::1111'])('allows public address %s', (addr) => {
    expect(blockedReason(addr, false)).toBeNull();
  });
});

describe('parseEndpoint', () => {
  const strict = { allowPlaintext: false, allowPrivate: false };

  it('returns the origin of a valid https endpoint', () => {
    expect(parseEndpoint('https://gpu.example.com:9001', strict)).toBe('https://gpu.example.com:9001');
    expect(parseEndpoint('https://gpu.example.com:9001/', strict)).toBe('https://gpu.example.com:9001');
  });

  it.each([
    ['http://gpu.example.com:9001', 'https://'],
    ['https://gpu.example.com:9001/v1', 'only scheme, host and port'],
    ['https://user:pw@gpu.example.com', 'credentials'],
    ['https://169.254.169.254', 'link-local'],
    ['https://10.0.0.5:9001', 'private'],
    ['https://localhost:9001', 'not a public host name'],
    ['not a url', 'not a valid URL'],
  ])('rejects %s', (url, message) => {
    expect(() => parseEndpoint(url, strict)).toThrow(ApiError);
    expect(() => parseEndpoint(url, strict)).toThrow(message);
  });

  it('allows plaintext and private endpoints when configured', () => {
    expect(parseEndpoint('http://127.0.0.1:8080', { allowPlaintext: true, allowPrivate: true })).toBe('http://127.0.0.1:8080');
  });
});

describe('guardedLookup', () => {
  const lookup = (allowPrivate: boolean, host: string, all = false) =>
    new Promise<{ err: NodeJS.ErrnoException | null; address: unknown }>((resolve) =>
      guardedLookup(allowPrivate)(host, { all }, (err, address) => resolve({ err, address })),
    );

  it('refuses names that resolve to loopback unless private upstreams are allowed', async () => {
    const refused = await lookup(false, 'localhost');
    expect(refused.err?.code).toBe('EADDRBLOCKED');
    const allowed = await lookup(true, 'localhost');
    expect(allowed.err).toBeNull();
  });

  it('answers in the shape the caller asked for', async () => {
    const all = await lookup(true, 'localhost', true);
    expect(Array.isArray(all.address)).toBe(true);
    const one = await lookup(true, 'localhost', false);
    expect(typeof one.address).toBe('string');
  });
});
