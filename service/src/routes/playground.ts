// The playground's endpoint (playground/playground.ts): for the /playground
// page, with a session token only. Its requests are counted as usage, marked
// non-billable.

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { type PlaygroundDeps, playgroundChat } from '../playground/playground.js';
import type { Services } from '../services.js';

export function playgroundRoutes(app: FastifyInstance, s: Services) {
  const auth = { onRequest: async (req: FastifyRequest) => void (await s.authenticate(req, false)) };
  const deps: PlaygroundDeps = {
    config: s.config,
    scheduler: s.scheduler,
    upstream: s.upstream,
    health: s.health,
    recorder: s.recorder,
    accounts: s.accounts,
    network: s.networkPool,
    log: s.log,
    machines: s.machines,
    limit: s.limits.playground,
  };

  app.post('/v1/playground/chat/completions', auth, (req, reply) => playgroundChat(deps, req, reply));
}
