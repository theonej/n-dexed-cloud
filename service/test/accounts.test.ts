import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Harness, startHarness } from './support/harness.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.close();
});

describe('sign-up and login', () => {
  it('creates an account and returns a working session', async () => {
    const res = await h.call('POST', '/v1/auth/signup', {
      body: { email: 'Ada@Example.com', password: 'a long enough password', name: 'Ada' },
    });
    expect(res.status).toBe(201);
    expect(res.body.account).toMatchObject({ email: 'ada@example.com', name: 'Ada' });
    expect(res.body.account.passwordHash).toBeUndefined();
    const me = await h.call('GET', '/v1/account', { token: res.body.session.token });
    expect(me.status).toBe(200);
    expect(me.body.email).toBe('ada@example.com');
  });

  it('refuses a second account with the same email, in any case', async () => {
    const res = await h.call('POST', '/v1/auth/signup', { body: { email: 'ADA@example.com', password: 'another password!' } });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('email_taken');
  });

  it('validates input', async () => {
    const short = await h.call('POST', '/v1/auth/signup', { body: { email: 'x@example.com', password: 'short' } });
    expect(short.status).toBe(400);
    expect(short.body.error.message).toContain('password');
    const bad = await h.call('POST', '/v1/auth/signup', { body: { email: 'nope', password: 'long enough password' } });
    expect(bad.status).toBe(400);
  });

  it('logs in with the right password only', async () => {
    const ok = await h.call('POST', '/v1/auth/login', { body: { email: 'ada@example.com', password: 'a long enough password' } });
    expect(ok.status).toBe(200);
    expect(ok.body.session.token).toBeTruthy();
    const wrong = await h.call('POST', '/v1/auth/login', { body: { email: 'ada@example.com', password: 'wrong password!!' } });
    expect(wrong.status).toBe(401);
    const unknown = await h.call('POST', '/v1/auth/login', { body: { email: 'nobody@example.com', password: 'whatever pass' } });
    expect(unknown.status).toBe(401);
    expect(unknown.body.error.message).toBe(wrong.body.error.message);
  });

  it('requires a valid token', async () => {
    expect((await h.call('GET', '/v1/account')).status).toBe(401);
    expect((await h.call('GET', '/v1/account', { token: 'garbage' })).status).toBe(401);
  });
});

describe('account management', () => {
  it('updates the name, and the email only with the current password and once the new address is confirmed', async () => {
    const u = await h.signup();
    const named = await h.call('PATCH', '/v1/account', { token: u.token, body: { name: 'Grace' } });
    expect(named.status).toBe(200);
    expect(named.body.name).toBe('Grace');

    const noPw = await h.call('PATCH', '/v1/account', { token: u.token, body: { email: 'grace@example.org' } });
    expect(noPw.status).toBe(401);
    const moved = await h.call('PATCH', '/v1/account', {
      token: u.token,
      body: { email: 'grace@example.org', currentPassword: u.password },
    });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ email: u.email, pendingEmail: 'grace@example.org', emailVerified: true });
    // Until the link sent to the new address is opened, the account keeps the old one.
    expect((await h.call('POST', '/v1/auth/login', { body: { email: u.email, password: u.password } })).status).toBe(200);
    expect((await h.call('POST', '/v1/auth/login', { body: { email: 'grace@example.org', password: u.password } })).status).toBe(401);
    const confirmed = await h.call('POST', '/v1/auth/verify-email', { body: { token: await h.linkToken('grace@example.org', 'verify-email') } });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.account).toMatchObject({ email: 'grace@example.org', pendingEmail: null, emailVerified: true });

    // The old address is free again; the new one is taken.
    expect((await h.call('POST', '/v1/auth/login', { body: { email: u.email, password: u.password } })).status).toBe(401);
    expect((await h.call('POST', '/v1/auth/login', { body: { email: 'grace@example.org', password: u.password } })).status).toBe(200);
    const other = await h.signup();
    const clash = await h.call('PATCH', '/v1/account', {
      token: other.token,
      body: { email: 'grace@example.org', currentPassword: other.password },
    });
    expect(clash.status).toBe(409);
    expect((await h.call('POST', '/v1/auth/signup', { body: { email: u.email, password: 'reuse the old one' } })).status).toBe(201);
  });

  it('changing the password ends older sessions', async () => {
    const u = await h.signup();
    const changed = await h.call('POST', '/v1/account/password', {
      token: u.token,
      body: { currentPassword: u.password, newPassword: 'a brand new password' },
    });
    expect(changed.status).toBe(200);
    expect((await h.call('GET', '/v1/account', { token: u.token })).status).toBe(401);
    expect((await h.call('GET', '/v1/account', { token: changed.body.session.token })).status).toBe(200);
    const login = await h.call('POST', '/v1/auth/login', { body: { email: u.email, password: 'a brand new password' } });
    expect(login.status).toBe(200);
  });

  it('deletes the account and everything in it', async () => {
    const u = await h.signup();
    const key = await h.call('POST', '/v1/account/api-keys', { token: u.token, body: { name: 'ci' } });
    expect(key.status).toBe(201);
    expect((await h.call('DELETE', '/v1/account', { token: u.token, body: { password: 'wrong password' } })).status).toBe(401);
    expect((await h.call('DELETE', '/v1/account', { token: u.token, body: { password: u.password } })).status).toBe(204);
    expect((await h.call('GET', '/v1/account', { token: u.token })).status).toBe(401);
    expect((await h.call('GET', '/v1/machines', { token: key.body.key })).status).toBe(401);
    expect((await h.call('POST', '/v1/auth/login', { body: { email: u.email, password: u.password } })).status).toBe(401);
    // The email can be used again.
    expect((await h.call('POST', '/v1/auth/signup', { body: { email: u.email, password: u.password } })).status).toBe(201);
  });
});

describe('API keys', () => {
  it('creates, lists, uses and revokes keys', async () => {
    const u = await h.signup();
    const created = await h.call('POST', '/v1/account/api-keys', { token: u.token, body: { name: 'laptop' } });
    expect(created.status).toBe(201);
    const secret: string = created.body.key;
    expect(secret).toMatch(/^ndx_[A-Za-z0-9_-]{43}$/);
    expect(created.body.apiKey.prefix).toBe(secret.slice(0, 12));

    const list = await h.call('GET', '/v1/account/api-keys', { token: u.token });
    expect(list.body.data).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toContain(secret);

    // Keys work for machines and inference, not for account settings.
    expect((await h.call('GET', '/v1/machines', { token: secret })).status).toBe(200);
    expect((await h.call('GET', '/v1/models', { token: secret })).status).toBe(200);
    const denied = await h.call('GET', '/v1/account/api-keys', { token: secret });
    expect(denied.status).toBe(403);

    // Another account cannot delete it.
    const other = await h.signup();
    expect((await h.call('DELETE', `/v1/account/api-keys/${created.body.apiKey.id}`, { token: other.token })).status).toBe(404);

    expect((await h.call('DELETE', `/v1/account/api-keys/${created.body.apiKey.id}`, { token: u.token })).status).toBe(204);
    expect((await h.call('GET', '/v1/machines', { token: secret })).status).toBe(401);
    expect((await h.call('GET', '/v1/machines', { token: 'ndx_' + 'x'.repeat(43) })).status).toBe(401);
  });
});

describe('rate limits', () => {
  it('limits sign-ups and logins per client address', async () => {
    const limited = await startHarness({ signupsPerHourPerIp: 2, loginsPerMinutePerIp: 3 });
    try {
      const statuses = [];
      for (let i = 0; i < 3; i++) {
        statuses.push((await limited.call('POST', '/v1/auth/signup', { body: { email: `r${i}@example.com`, password: 'long password here' } })).status);
      }
      expect(statuses).toEqual([201, 201, 429]);
      const logins = [];
      for (let i = 0; i < 4; i++) {
        logins.push((await limited.call('POST', '/v1/auth/login', { body: { email: 'r0@example.com', password: 'wrong password!' } })).status);
      }
      expect(logins).toEqual([401, 401, 401, 429]);
      const res = await limited.call('POST', '/v1/auth/login', { body: { email: 'r0@example.com', password: 'long password here' } });
      expect(res.status).toBe(429);
      expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    } finally {
      await limited.close();
    }
  });
});

describe('errors', () => {
  it('answers unknown routes in the OpenAI error shape', async () => {
    const res = await h.call('GET', '/v1/nope');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({ type: 'not_found_error', code: 'route_not_found' });
  });

  it('serves the load balancer health check', async () => {
    const res = await h.call('GET', '/healthz');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });
});
