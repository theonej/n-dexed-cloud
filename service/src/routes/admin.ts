// For the people who run the service: every machine enrolled in the network,
// whoever owns it. Only a session (never an API key) of an account whose
// verified address is one of ADMIN_EMAILS gets in; anyone else gets 403.

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config.js';
import type { Account } from '../db/accounts.js';
import { forbidden, parse, unauthorized } from '../errors.js';
import { machineView } from '../machines/service.js';
import type { Services } from '../services.js';

export const AdminMachinesQuery = z.object({
  includeRemoved: z.enum(['true', 'false']).default('false'),
});

/**
 * Whether the account administers the service. Its address must be verified,
 * so signing up with an administrator's address, unconfirmed, gives nothing.
 */
export function isAdmin(config: Pick<Config, 'adminEmails'>, account: Account): boolean {
  return Boolean(account.emailVerifiedAt) && config.adminEmails.includes(account.email.toLowerCase());
}

export function adminRoutes(app: FastifyInstance, s: Services) {
  const session = { onRequest: async (req: FastifyRequest) => void (await s.authenticate(req, false)) };

  /** The administrator making the request; anyone else is refused. */
  function admin(req: FastifyRequest): Account {
    const p = req.principal;
    if (p?.kind !== 'session') throw unauthorized();
    if (!isAdmin(s.config, p.account)) throw forbidden('only administrators of this service can do this', 'admin_only');
    return p.account;
  }

  // Newest first, each with its owner. It reads the whole fleet, so it is
  // for the admin page, which loads it when opened and on Refresh.
  app.get('/v1/admin/machines', session, async (req) => {
    const account = admin(req);
    const q = parse(AdminMachinesQuery, req.query);
    const all = await s.machines.listAll();
    const machines = q.includeRemoved === 'true' ? all : all.filter((m) => m.status !== 'deleted');
    machines.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.machineId.localeCompare(b.machineId));
    const owners = await s.accounts.getMany([...new Set(machines.map((m) => m.accountId))]);
    req.log.info({ accountId: account.accountId, machines: machines.length }, 'admin listed every machine');
    return {
      object: 'list' as const,
      data: machines.map((m) => {
        const owner = owners.get(m.accountId);
        return { ...machineView(m), owner: { id: m.accountId, email: owner?.email ?? null, name: owner?.name ?? null } };
      }),
    };
  });
}
