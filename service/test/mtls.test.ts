// Machines set up with "n-dexed install" use HTTPS with a private authority
// and accept only clients whose certificate that authority signed.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeNode } from './support/fakeNode.js';
import { type Harness, readEvents, startHarness } from './support/harness.js';
import { type Pki, createPki, opensslAvailable } from './support/pki.js';

describe.skipIf(!opensslAvailable())('mutual TLS machines', () => {
  let h: Harness;
  let pki: Pki;
  let other: Pki;
  let node: FakeNode;

  beforeAll(async () => {
    h = await startHarness({ allowPlaintextUpstreams: false });
    pki = createPki();
    other = createPki();
    node = await FakeNode.start({ tls: { key: pki.serverKey, cert: pki.serverCert, ca: pki.caCert } });
  });
  afterAll(async () => {
    await node.close();
    await h.close();
    pki.cleanup();
    other.cleanup();
  });

  it('registers with a client keypair and proxies over mutual TLS', async () => {
    const u = await h.signup();
    const client = pki.issueClient('n-dexed-cloud');
    const res = await h.call('POST', '/v1/machines', {
      token: u.token,
      body: {
        name: 'studio',
        endpoint: node.url,
        auth: { type: 'mtls', caCert: pki.caCert, clientCert: client.cert, clientKey: client.key },
      },
    });
    expect(res.status).toBe(201);
    expect(res.body.machine.status).toBe('online');
    expect(res.body.machine.auth.type).toBe('mtls');
    expect(res.body.machine.auth.clientCert.subject).toContain('n-dexed-cloud');
    expect(JSON.stringify(res.body)).not.toContain('PRIVATE KEY');

    const chat = await fetch(`${h.base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${u.token}` },
      body: JSON.stringify({ model: 'qwen2.5-0.5b', messages: [{ role: 'user', content: 'hi' }], stream: true }),
    });
    expect(chat.status).toBe(200);
    expect((await readEvents(chat)).at(-1)).toBe('[DONE]');
  });

  it('refuses plaintext endpoints when they are not allowed', async () => {
    const u = await h.signup();
    const res = await h.call('POST', '/v1/machines', {
      token: u.token,
      body: { name: 'x', endpoint: 'http://127.0.0.1:9001', auth: { type: 'bearer', apiKey: 'abcdefghijklmnopq' } },
    });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain('https://');
  });

  it("reports a machine whose certificate we don't trust", async () => {
    const u = await h.signup();
    const client = pki.issueClient('cloud-2');
    const res = await h.call('POST', '/v1/machines', {
      token: u.token,
      body: { name: 'x', endpoint: node.url, auth: { type: 'mtls', caCert: other.caCert, clientCert: client.cert, clientKey: client.key } },
    });
    expect(res.body.machine.status).toBe('offline');
    expect(res.body.machine.health.lastError).toContain('not trusted');
  });

  it('reports a client certificate the machine does not accept', async () => {
    const u = await h.signup();
    const stranger = other.issueClient('stranger');
    const res = await h.call('POST', '/v1/machines', {
      token: u.token,
      body: { name: 'x', endpoint: node.url, auth: { type: 'mtls', caCert: pki.caCert, clientCert: stranger.cert, clientKey: stranger.key } },
    });
    expect(res.body.machine.status).toBe('offline');
    expect(res.body.machine.health.lastError).toBeTruthy();
  });

  it('rejects a key that does not match the certificate', async () => {
    const u = await h.signup();
    const one = pki.issueClient('one');
    const two = pki.issueClient('two');
    const res = await h.call('POST', '/v1/machines', {
      token: u.token,
      body: { name: 'x', endpoint: node.url, auth: { type: 'mtls', caCert: pki.caCert, clientCert: one.cert, clientKey: two.key } },
    });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain('does not belong');
  });
});
