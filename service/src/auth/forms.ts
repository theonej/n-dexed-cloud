// Form tokens, for the forms that send email or create accounts: sign-up,
// password reset, and the message to sales. Bots send those straight to the
// API, as fast as they can; people open the page first, and take a few
// seconds to fill it in. So the page gets a token when it opens
// (GET /v1/forms/token) and sends it with the form, and the server refuses a
// form without one, or sent sooner than a person could have filled it in. A
// token is the time it was issued and an HMAC of that time, so the server
// stores nothing. It works more than once until it runs out: the rate limits
// still apply.
//
// The forms also have a field that people never see (web/shared.ts), which
// bots that fill in every field fill in. The page sends it as "trap", and the
// server then answers as if the form went through, and sends nothing.

import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { badRequest } from '../errors.js';

/** Milliseconds since the epoch in base 36, a dot, and 16 bytes of HMAC in base64url. */
const TOKEN = /^([0-9a-z]{1,11})\.([A-Za-z0-9_-]{22})$/;

/** The forms that need a token. */
export type FormName = 'signup' | 'password-reset' | 'contact';

export interface FormToken {
  token: string;
  /** Seconds to wait after getting it before the form can be sent. */
  waitSeconds: number;
  /** Seconds after getting it that it stops working. */
  expiresInSeconds: number;
}

export type FormTokenCheck = 'ok' | 'missing' | 'invalid' | 'early' | 'expired';

/** The field each form's request documents (docs/openapi.ts). */
export const FormTokenField = {
  formToken: z
    .string()
    .max(64)
    .describe('The token from `GET /v1/forms/token`, sent no sooner than its `waitSeconds` after getting it.'),
};

/** The answer to a token that is missing, made up, or has run out; and to a sign-up with the trap filled in. */
export const invalidFormToken = (message = 'formToken is invalid or has expired: get a new one from GET /v1/forms/token') =>
  badRequest(message, 'invalid_form_token');

export class FormTokens {
  private readonly key: Buffer;

  constructor(
    secret: string,
    readonly opts: {
      /** The least time, in seconds, between getting a token and sending the form. */
      waitSeconds: number;
      /** How long a token works. */
      ttlSeconds: number;
      /** Whether forms need one. Off only in tests. */
      required: boolean;
    },
  ) {
    // A key of its own, so that nothing else signed with the secret can pass for a token.
    this.key = createHmac('sha256', secret).update('n-dexed form tokens').digest();
  }

  issue(now = Date.now()): FormToken {
    const stamp = now.toString(36);
    return { token: `${stamp}.${this.sign(stamp)}`, waitSeconds: this.opts.waitSeconds, expiresInSeconds: this.opts.ttlSeconds };
  }

  check(token: unknown, now = Date.now()): FormTokenCheck {
    if (token === undefined || token === null || token === '') return 'missing';
    const m = typeof token === 'string' ? TOKEN.exec(token) : null;
    if (!m) return 'invalid';
    const [, stamp, mac] = m as unknown as [string, string, string];
    // Both are 22 characters, as the pattern makes sure.
    if (!timingSafeEqual(Buffer.from(this.sign(stamp)), Buffer.from(mac))) return 'invalid';
    const age = now - parseInt(stamp, 36);
    if (age >= this.opts.ttlSeconds * 1000) return 'expired';
    if (age < this.opts.waitSeconds * 1000) return 'early';
    return 'ok';
  }

  /**
   * Checks a form's token and trap (the body's formToken and trap fields)
   * before the form itself is read. Throws a 400 for a token that is missing,
   * invalid, too new or too old; returns whether the trap was filled in. Each
   * refusal is logged.
   */
  screen(req: FastifyRequest, form: FormName): { trapped: boolean } {
    const body = typeof req.body === 'object' && req.body !== null ? (req.body as Record<string, unknown>) : {};
    if (this.opts.required) {
      const result = this.check(body.formToken);
      if (result !== 'ok') {
        req.log.info({ form, reason: result }, 'form refused');
        if (result === 'missing') throw invalidFormToken('formToken is required: get one from GET /v1/forms/token when the form is shown');
        if (result === 'early') {
          throw badRequest(`formToken is too new: send the form at least ${this.opts.waitSeconds} seconds after getting it`, 'form_too_soon');
        }
        throw invalidFormToken();
      }
    }
    const trapped = typeof body.trap === 'string' && body.trap.trim() !== '';
    if (trapped) req.log.info({ form, reason: 'trap' }, 'form refused');
    return { trapped };
  }

  private sign(stamp: string): string {
    return createHmac('sha256', this.key).update(stamp).digest().subarray(0, 16).toString('base64url');
  }
}
