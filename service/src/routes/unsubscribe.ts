// Unsubscribing from the emails an account can do without, such as the
// welcome email, with the token from the email's link and no login
// (email/unsubscribe.ts). A mail program's Unsubscribe button posts to
// /v1/email/unsubscribe?token=… with the form body RFC 8058 sets; the
// /unsubscribe page sends the token in a JSON body.
//
// There is no rate limit: a token cannot be guessed, and the mail programs'
// servers post from addresses many people share.

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Account } from '../db/accounts.js';
import type { EmailSubscriptionView } from '../docs/schemas.js';
import { badRequest, parse } from '../errors.js';
import type { Services } from '../services.js';

const Token = z.string().min(1).max(200).describe('The token from the link in the email.');
export const UnsubscribeQuery = z.object({ token: Token.optional() });
export const UnsubscribeInput = z.object({ token: Token });

/** The answer to a token that is not one of ours, or names an account that is gone. */
const invalidLink = () => badRequest('this link is invalid', 'invalid_token');

export function unsubscribeRoutes(app: FastifyInstance, s: Services) {
  const view = (a: Account): EmailSubscriptionView => ({ object: 'email_subscription', email: a.email, subscribed: !a.unsubscribedAt });

  /** The account the request's token names: from the address, or from a JSON body. */
  function accountId(query: unknown, body: unknown): string {
    const fromQuery = parse(UnsubscribeQuery, query).token;
    const json = body !== null && typeof body === 'object' ? body : {};
    const { token } = parse(UnsubscribeInput, fromQuery ? { token: fromQuery } : json);
    const id = s.unsubscribes.verify(token);
    if (!id) throw invalidLink();
    return id;
  }

  app.register(async (r) => {
    // The mail programs' form body (List-Unsubscribe=One-Click) says only
    // that it is the one-click request, as urlencoded or multipart: it is read
    // and set aside. JSON is still parsed as JSON.
    r.addContentTypeParser('*', { parseAs: 'string', bodyLimit: 4096 }, (_req, _body, done) => done(null, undefined));

    r.post('/v1/email/unsubscribe', async (req) => {
      const id = accountId(req.query, req.body);
      const account = await s.accounts.setUnsubscribed(id, true);
      if (!account) throw invalidLink();
      req.log.info({ accountId: id }, 'unsubscribed from emails');
      return view(account);
    });

    r.post('/v1/email/resubscribe', async (req) => {
      const { token } = parse(UnsubscribeInput, req.body);
      const id = s.unsubscribes.verify(token);
      const account = id && (await s.accounts.setUnsubscribed(id, false));
      if (!account) throw invalidLink();
      req.log.info({ accountId: id }, 'subscribed to emails again');
      return view(account);
    });
  });
}
