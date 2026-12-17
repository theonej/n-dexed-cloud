// OpenAI-compatible endpoints: point an OpenAI client's base URL at
// https://<control plane>/v1 and use an API key as its key.

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { listModels, proxyCompletion } from '../proxy/proxy.js';
import type { Services } from '../services.js';

export function inferenceRoutes(app: FastifyInstance, s: Services) {
  const auth = { onRequest: async (req: FastifyRequest) => void (await s.authenticate(req, true)) };
  const deps = {
    config: s.config,
    scheduler: s.scheduler,
    upstream: s.upstream,
    health: s.health,
    recorder: s.recorder,
    accounts: s.accounts,
    network: s.networkPool,
    log: s.log,
    memories: s.memories,
  };

  app.post('/v1/chat/completions', auth, (req, reply) => proxyCompletion(deps, 'chat.completions', req, reply));
  app.post('/v1/completions', auth, (req, reply) => proxyCompletion(deps, 'completions', req, reply));
  app.get('/v1/models', auth, (req) => listModels(deps, req.principal!.accountId));
}
