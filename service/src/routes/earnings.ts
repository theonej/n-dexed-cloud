// What an account's machines earned, by month: GET /v1/earnings. Only
// requests they served for other accounts earn (earnings/earnings.ts).

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { MONTH, addMonths, buildEarnings, monthOf } from '../earnings/earnings.js';
import { machineDays } from '../earnings/load.js';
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

  app.get('/v1/earnings', auth, async (req) => {
    const q = parse(EarningsQuery, req.query);
    const to = q.to ?? monthOf(Date.now());
    const from = q.from ?? addMonths(to, -11);
    if (from > to) throw badRequest('from must not be after to');
    if (from < addMonths(to, -(MAX_EARNINGS_MONTHS - 1))) throw badRequest(`the range can span at most ${MAX_EARNINGS_MONTHS} months`);

    // Day periods are YYYY-MM-DD, so this range takes in every day of both months.
    const usage = await machineDays(s, req.principal!.accountId, `${from}-01`, `${to}-31`);
    return buildEarnings(from, to, usage);
  });
}
