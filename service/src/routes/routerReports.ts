// Reports from n-dexed routers, which run private AI on a company's own
// network: how many machines are enrolled in each. A router sends one hourly,
// and a few seconds after machines join or leave, with its customer's license
// key (db/customers.ts). Nothing else about the network, its machines or
// their requests is sent.

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { MachineCountReceipt } from '../docs/schemas.js';
import { parse } from '../errors.js';
import type { Services } from '../services.js';

// The request body, as the router sends it. Exported for the API documentation (docs/openapi.ts).
export const RouterReportInput = z.object({
  router_id: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,64}$/, 'use up to 64 letters, digits, "-" and "_"')
    .describe('The id the router made for itself when it was first started. It stays the same for the life of the router.'),
  machines: z.number().int().min(0).max(1_000_000).describe('The machines enrolled in the router.'),
});

export function routerReportRoutes(app: FastifyInstance, s: Services) {
  app.post('/v1/router/report', async (req): Promise<z.infer<typeof MachineCountReceipt>> => {
    const customer = await s.authenticateLicense(req);
    s.limits.routerReports.hit(customer.customerId);
    const input = parse(RouterReportInput, req.body);
    // n-dexed sends "n-dexed/<version>".
    const version = /^n-dexed\/(\d+\.\d+\.\d+)(?:[\s/(]|$)/.exec(req.headers['user-agent'] ?? '')?.[1];
    const total = await s.customers.report(customer, { routerId: input.router_id, machines: input.machines, version });
    return { object: 'router_report', routerId: input.router_id, machines: input.machines, customerMachines: total.machines };
  });
}
