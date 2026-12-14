// POST /v1/contact, which the form on the page for companies sends: each
// message is emailed to the sales address with Reply-To set to the sender,
// only once SES has taken it does the sender hear it went, and one IP address
// can send only so many.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { CONTACTS_PER_HOUR_PER_IP } from '../src/routes/contact.js';
import { type Harness, startHarness } from './support/harness.js';

const ADA = {
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  company: 'Analytical Engines Ltd',
  machines: 40,
  message: 'We want our engineers to use AI\nwithout code leaving the company.\n\nCan we start with ten?',
};

let h: Harness;
beforeAll(async () => {
  h = await startHarness({ publicUrl: 'https://n-dexed.example' });
});
afterAll(async () => {
  await h.close();
});

describe('POST /v1/contact', () => {
  it('emails the message to the sales address, with replies going to the sender', async () => {
    expect(h.config.salesEmailTo).toBe('sales@n-dexed.com');
    const res = await h.call('POST', '/v1/contact', { body: ADA });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'sent' });
    const [email, ...more] = await h.inbox('sales@n-dexed.com');
    expect(more).toEqual([]);
    expect(email!.replyTo).toBe('ada@example.com');
    expect(email!.subject).toBe('Private AI: Analytical Engines Ltd, 40 computers');
    expect(email!.text).toContain('Ada Lovelace at Analytical Engines Ltd wants to talk about Private AI');
    for (const line of [
      'Name: Ada Lovelace',
      'Email: ada@example.com',
      'Company: Analytical Engines Ltd',
      'Computers: 40 computers',
      'Message:',
      'We want our engineers to use AI',
      'without code leaving the company.',
      'Can we start with ten?',
      'Reply to this email to answer Ada Lovelace at ada@example.com.',
      'Sent from the form on https://n-dexed.example/private-ai.',
    ]) {
      expect(email!.text).toContain(line);
    }
    expect(email!.html).toContain('<p style="margin:0 0 16px">Can we start with ten?</p>');
  });

  it('needs only a name, an address and a company, and escapes what it is sent', async () => {
    const res = await h.call('POST', '/v1/contact', {
      body: { name: '  Grace <b>Hopper</b> ', email: 'grace@example.com', company: 'Navy & Co', machines: 1, extra: 'ignored' },
    });
    expect(res.status).toBe(200);
    const [email] = await h.inbox('sales@n-dexed.com').then((sent) => sent.filter((m) => m.replyTo === 'grace@example.com'));
    expect(email!.subject).toBe('Private AI: Navy & Co, 1 computer');
    expect(email!.text).toContain('Name: Grace <b>Hopper</b>\n');
    expect(email!.text).toContain('No message.');
    expect(email!.html).toContain('Grace &lt;b&gt;Hopper&lt;/b&gt;');
    expect(email!.html).toContain('Navy &amp; Co');
    expect(email!.html).not.toContain('<b>');
  });

  it('refuses a message with a missing, invalid or overlong field, and sends nothing', async () => {
    const before = (await h.inbox('sales@n-dexed.com')).length;
    const refused: [Record<string, unknown>, string][] = [
      [{ ...ADA, name: '  ' }, 'name: is required'],
      [{ ...ADA, email: 'not an address' }, 'email: '],
      [{ ...ADA, company: undefined }, 'company: '],
      [{ ...ADA, company: 'Evil\r\nBcc: everyone@example.com' }, 'company: must be one line of text'],
      [{ ...ADA, machines: 0 }, 'machines: '],
      [{ ...ADA, machines: 2.5 }, 'machines: '],
      [{ ...ADA, message: 'x'.repeat(5_001) }, 'message: '],
    ];
    for (const [body, message] of refused) {
      const res = await h.call('POST', '/v1/contact', { body });
      expect(res.status, message).toBe(400);
      expect(res.body.error.message, message).toContain(message);
    }
    expect((await h.inbox('sales@n-dexed.com')).length).toBe(before);
  });

  it('says so when the email could not be sent, so the form can ask to try again', async () => {
    h.mailer.failing = true;
    try {
      const res = await h.call('POST', '/v1/contact', { body: ADA });
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('email_unavailable');
      expect(res.headers.get('retry-after')).toBe('60');
    } finally {
      h.mailer.failing = false;
    }
  });

  it(`takes ${CONTACTS_PER_HOUR_PER_IP} messages an hour from one IP address`, async () => {
    const task = await startHarness({}, { dynamo: h.dynamo, config: h.config });
    try {
      for (let i = 0; i < CONTACTS_PER_HOUR_PER_IP; i++) expect((await task.call('POST', '/v1/contact', { body: ADA })).status).toBe(200);
      const res = await task.call('POST', '/v1/contact', { body: ADA });
      expect(res.status).toBe(429);
      expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(3_000);
    } finally {
      await task.close();
    }
  });
});

describe('the sales address', () => {
  const base = { JWT_SECRET: 'x'.repeat(32), LOCAL_SECRETS_KEY: Buffer.alloc(32).toString('base64'), TABLE_NAME: 't' };
  it('can be set with SALES_EMAIL_TO, to one address', () => {
    expect(loadConfig({ ...base, SALES_EMAIL_TO: ' team@example.org ' }).salesEmailTo).toBe('team@example.org');
    expect(() => loadConfig({ ...base, SALES_EMAIL_TO: 'not an address' })).toThrow(/SALES_EMAIL_TO/);
    expect(() => loadConfig({ ...base, SALES_EMAIL_TO: 'a@example.com,b@example.com' })).toThrow(/one email address/);
  });
});
