// Downloads of the n-dexed program (releases/store.ts), for people who are
// signed in and for programs with an API key: the versions there are, and a
// short-lived link that downloads one file.

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { badRequest, parse, unavailable } from '../errors.js';
import { PLATFORM, type ReleaseStore } from '../releases/store.js';
import type { Services } from '../services.js';

// The query string. Exported for the API documentation (docs/openapi.ts).
export const DownloadLinkQuery = z.object({
  platform: z.string().max(40).regex(PLATFORM, 'use os-arch, such as darwin-arm64').optional(),
  version: z
    .string()
    .max(40)
    .regex(/^\d+\.\d+\.\d+$/, 'use a version such as 0.1.1')
    .optional(),
  path: z.string().max(200).optional(),
});

export function downloadRoutes(app: FastifyInstance, s: Services) {
  const auth = { onRequest: async (req: FastifyRequest) => void (await s.authenticate(req, true)) };

  const store = (): ReleaseStore => {
    if (!s.releases) throw unavailable('downloads are not set up on this server', 'downloads_unavailable');
    return s.releases;
  };

  app.get('/v1/downloads', auth, async () => store().catalog());

  app.get('/v1/downloads/link', auth, async (req, reply) => {
    const q = parse(DownloadLinkQuery, req.query);
    if ((q.platform === undefined) === (q.path === undefined)) {
      throw badRequest('give either platform (with version, or for the latest one) or path');
    }
    if (q.path !== undefined && q.version !== undefined) throw badRequest('version goes with platform: a path names its version');
    const link = await store().link(q);
    // The link works for a few minutes: nothing should keep it.
    reply.header('cache-control', 'no-store');
    return link;
  });
}
