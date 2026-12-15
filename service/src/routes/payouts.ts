// Payouts of what an account's machines earned (payouts/service.ts): where
// they stand, and links to Stripe's pages to set them up and to see them.
// The links need a session token, a person: Stripe's pages are for people.

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { unauthorized } from '../errors.js';
import type { Services } from '../services.js';
import { requireVerified } from './account.js';

export function payoutRoutes(app: FastifyInstance, s: Services) {
  const any = { onRequest: async (req: FastifyRequest) => void (await s.authenticate(req, true)) };
  const session = { onRequest: async (req: FastifyRequest) => void (await s.authenticate(req, false)) };

  app.get('/v1/payouts', any, async (req) => {
    const account = await s.accounts.get(req.principal!.accountId);
    if (!account) throw unauthorized();
    return s.payoutService.view(account);
  });

  // Fresh from the database, so a Stripe account made a moment ago is used again.
  const person = async (req: FastifyRequest) => {
    const p = req.principal;
    if (p?.kind !== 'session') throw unauthorized();
    const account = await s.accounts.get(p.accountId);
    if (!account) throw unauthorized();
    return account;
  };

  app.post('/v1/payouts/onboarding', session, async (req) => {
    const account = await person(req);
    requireVerified(account);
    s.limits.payoutLinks.hit(account.accountId);
    const link = await s.payoutService.onboardingLink(account);
    return { object: 'payout_link' as const, url: link.url, expiresAt: link.expiresAt };
  });

  app.post('/v1/payouts/dashboard', session, async (req) => {
    const account = await person(req);
    s.limits.payoutLinks.hit(account.accountId);
    const link = await s.payoutService.dashboardLink(account);
    return { object: 'payout_link' as const, url: link.url, expiresAt: link.expiresAt };
  });
}
