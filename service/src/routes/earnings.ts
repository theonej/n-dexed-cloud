// What an account's machines earned, by month: GET /v1/earnings.

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { MONTH, TokenPrice, addMonths, buildEarnings, monthOf } from '../earnings/earnings.js';
import type { UsageBucket } from '../db/usage.js';
import { badRequest, parse } from '../errors.js';
import type { Services } from '../services.js';

/** Months a request can span. */
export const MAX_EARNINGS_MONTHS = 24;

const Month = z.string().regex(MONTH, 'use YYYY-MM');

// Query string. Exported for the API documentation (docs/openapi.ts).
export const EarningsQuery = z.object({
  from: Month.optional(),
  to: Month.optional(),
});

export function earningsRoutes(app: FastifyInstance, s: Services) {
  const auth = { onRequest: async (req: FastifyRequest) => void (await s.authenticate(req, true)) };
  const price = TokenPrice.parse(s.config.pricePerTokenUsd);

  app.get('/v1/earnings', auth, async (req) => {
    const q = parse(EarningsQuery, req.query);
    const to = q.to ?? monthOf(Date.now());
    const from = q.from ?? addMonths(to, -11);
    if (from > to) throw badRequest('from must not be after to');
    if (from < addMonths(to, -(MAX_EARNINGS_MONTHS - 1))) throw badRequest(`the range can span at most ${MAX_EARNINGS_MONTHS} months`);

    // Deleted machines count too: what they earned before they were deleted stays earned.
    const machines = await s.machines.listForAccount(req.principal!.accountId, { includeDeleted: true });
    const usage: { machine: (typeof machines)[number]; days: UsageBucket[] }[] = [];
    for (let i = 0; i < machines.length; i += 10) {
      const batch = machines.slice(i, i + 10);
      // Day periods are YYYY-MM-DD, so this range takes in every day of both months.
      const days = await Promise.all(batch.map((m) => s.usage.machineBuckets(m.machineId, 'day', `${from}-01`, `${to}-31`)));
      batch.forEach((machine, j) => usage.push({ machine, days: days[j]! }));
    }
    return buildEarnings(price, from, to, usage);
  });
}
