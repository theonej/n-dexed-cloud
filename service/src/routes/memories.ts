// What the models remember about the people the account's apps talk to
// (db/memories.ts, proxy/memory.ts): list the facts, and delete them. With
// a session token or an API key, so apps can show their users what is
// remembered about them.

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Memory } from '../db/memories.js';
import type { MemoryView } from '../docs/schemas.js';
import { notFound, parse } from '../errors.js';
import { userOf } from '../proxy/memory.js';
import type { Services } from '../services.js';

// Exported for the API documentation (docs/openapi.ts).
export const MemoriesQuery = z.object({
  user: z.string().optional().describe("Whose facts: a request's `user`. Without it, those of requests without a user."),
  all: z.enum(['true', 'false']).optional().describe('`true`: every fact of the account, whoever it is about.'),
});

function memoryView(m: Memory): MemoryView {
  return { id: m.memoryId, object: 'memory', fact: m.fact, user: m.user ?? null, createdAt: m.createdAt };
}

export function memoryRoutes(app: FastifyInstance, s: Services) {
  const auth = { onRequest: async (req: FastifyRequest) => void (await s.authenticate(req, true)) };
  const scope = (req: FastifyRequest) => {
    const q = parse(MemoriesQuery, req.query);
    return { user: userOf(q.user), all: q.all === 'true' };
  };

  app.get('/v1/memories', auth, async (req) => {
    const accountId = req.principal!.accountId;
    const { user, all } = scope(req);
    const [account, memories] = await Promise.all([s.accounts.get(accountId), s.memories.list(accountId, user, all)]);
    return { object: 'list', enabled: account?.memory !== false, data: memories.map(memoryView) };
  });

  app.delete<{ Params: { memoryId: string } }>('/v1/memories/:memoryId', auth, async (req) => {
    const { memoryId } = req.params;
    if (!(await s.memories.forget(req.principal!.accountId, memoryId))) throw notFound('no fact with this id in your account');
    return { id: memoryId, object: 'memory', deleted: true };
  });

  app.delete('/v1/memories', auth, async (req) => {
    const { user, all } = scope(req);
    return { object: 'list', deleted: await s.memories.forgetAll(req.principal!.accountId, user, all) };
  });
}
