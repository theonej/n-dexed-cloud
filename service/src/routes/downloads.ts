// Downloads of the n-dexed program (releases/store.ts), for people who are
// signed in, for programs with an API key, and for the routers of private AI
// customers, with their license key: the versions there are, and a
// short-lived link that downloads one file. Signed-in pages also get the
// command that runs the install script (/install.sh) with a download code,
// which lets the script download the file without credentials.

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { hasLicenseKey } from '../auth/authenticator.js';
import { badRequest, parse, unauthorized, unavailable } from '../errors.js';
import { PLATFORM, type ReleaseStore } from '../releases/store.js';
import type { Services } from '../services.js';
import { installCommand } from '../web/downloads/install.js';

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

// A file's query string: a link's, and a download code in place of credentials.
export const DownloadFileQuery = DownloadLinkQuery.extend({
  code: z.string().max(64).optional(),
});

/** Names one file, by platform (with or without a version) or by path. */
function checkFile(q: z.output<typeof DownloadLinkQuery>) {
  if ((q.platform === undefined) === (q.path === undefined)) {
    throw badRequest('give either platform (with version, or for the latest one) or path');
  }
  if (q.path !== undefined && q.version !== undefined) throw badRequest('version goes with platform: a path names its version');
}

export function downloadRoutes(app: FastifyInstance, s: Services) {
  /** A session token, an API key, or a license key. */
  const signedIn = async (req: FastifyRequest) => {
    if (hasLicenseKey(req)) await s.authenticateLicense(req);
    else await s.authenticate(req, true);
  };
  const auth = { onRequest: signedIn };
  const siteUrl = s.config.publicUrl ?? `http://localhost:${s.config.port}`;

  const store = (): ReleaseStore => {
    if (!s.releases) throw unavailable('downloads are not set up on this server', 'downloads_unavailable');
    return s.releases;
  };

  app.get('/v1/downloads', auth, async () => store().catalog());

  app.get('/v1/downloads/link', auth, async (req, reply) => {
    const q = parse(DownloadLinkQuery, req.query);
    checkFile(q);
    const link = await store().link(q);
    // The link works for a few minutes: nothing should keep it.
    reply.header('cache-control', 'no-store');
    return link;
  });

  app.post('/v1/downloads/code', auth, async (_req, reply) => {
    store();
    const issued = s.downloadCodes.issue();
    reply.header('cache-control', 'no-store');
    return { ...issued, command: installCommand(siteUrl, issued.code) };
  });

  // What the install script downloads: a redirect to the file's link, with
  // the file's name, version and checksum in headers.
  app.get('/v1/downloads/file', async (req, reply) => {
    const q = parse(DownloadFileQuery, req.query);
    if (q.code === undefined) await signedIn(req);
    else if (!s.downloadCodes.verify(q.code)) {
      throw unauthorized('the download code is not right or has run out: copy the install command again from /downloads');
    }
    checkFile(q);
    const link = await store().link(q);
    reply.header('cache-control', 'no-store');
    reply.header('x-n-dexed-file', link.name);
    reply.header('x-n-dexed-version', link.version);
    if (link.sha256) reply.header('x-n-dexed-sha256', link.sha256);
    return reply.redirect(link.url, 302);
  });
}
