// Machine registry and per-machine usage statistics.

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requestView, sumBuckets } from '../db/usage.js';
import { badRequest, conflict, notFound, parse } from '../errors.js';
import { PublishModelsInput, RegisterInput, UpdateInput, machineView } from '../machines/service.js';
import type { Services } from '../services.js';
import { dayPeriod, decodeCursor, encodeCursor, sleep } from '../util.js';
import { requireVerified } from './account.js';

type IdParams = { Params: { id: string } };
type RequestParams = { Params: { requestId: string } };

/** Request ids are "req_" and 20 hex digits (newId in util.ts). */
const REQUEST_ID = /^req_[0-9a-f]{20}$/;
/** How long a lookup waits for a record that is still being written. */
const REQUEST_WAIT_MS = 1_500;

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD').refine((d) => !Number.isNaN(Date.parse(d)), 'not a date');

// Query strings. Exported for the API documentation (docs/openapi.ts).
export const UsageQuery = z.object({
  granularity: z.enum(['day', 'hour']).default('day'),
  from: Day.optional(),
  to: Day.optional(),
});
export const AccountUsageQuery = UsageQuery.omit({ granularity: true });
export const RequestsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(2048).optional(),
});
export const ReportUsageInput = z.object({
  promptTokens: z.number().int().min(0).max(10_000_000).describe('Tokens in the prompt, as the machine counted them.'),
  completionTokens: z.number().int().min(0).max(10_000_000).describe('Tokens generated.'),
});

const DAY_MS = 86_400_000;

/** Resolves a from/to day range, with defaults and a cap on its length. */
function dayRange(q: { from?: string | undefined; to?: string | undefined }, defaultDays: number, maxDays: number) {
  const to = q.to ?? dayPeriod(Date.now());
  const from = q.from ?? dayPeriod(Date.parse(to) - (defaultDays - 1) * DAY_MS);
  const days = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
  if (days < 1) throw badRequest('from must not be after to');
  if (days > maxDays) throw badRequest(`the range can span at most ${maxDays} days`);
  return { from, to };
}

export function machineRoutes(app: FastifyInstance, s: Services) {
  const auth = { onRequest: async (req: FastifyRequest) => void (await s.authenticate(req, true)) };
  const accountId = (req: FastifyRequest) => req.principal!.accountId;

  app.post('/v1/machines', auth, async (req, reply) => {
    if (req.principal?.kind === 'session') requireVerified(req.principal.account);
    const input = parse(RegisterInput, req.body);
    const { machine, generatedApiKey } = await s.machineService.register(accountId(req), input);
    return reply.code(201).send({
      machine: machineView(machine),
      ...(generatedApiKey
        ? {
            machineApiKey: generatedApiKey,
            note: 'Start n-dexed on the machine with NDEXED_API_KEY set to machineApiKey. It is shown only now.',
          }
        : {}),
    });
  });

  app.get('/v1/machines', auth, async (req) => {
    const machines = await s.machines.listForAccount(accountId(req));
    machines.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return { object: 'list', data: machines.map(machineView) };
  });

  app.get<IdParams>('/v1/machines/:id', auth, async (req) => {
    const m = await s.machines.getOwned(accountId(req), req.params.id);
    if (!m) throw notFound('machine not found');
    return machineView(m);
  });

  app.patch<IdParams>('/v1/machines/:id', auth, async (req) => {
    const input = parse(UpdateInput, req.body);
    const { machine, generatedApiKey } = await s.machineService.update(accountId(req), req.params.id, input);
    return { machine: machineView(machine), ...(generatedApiKey ? { machineApiKey: generatedApiKey } : {}) };
  });

  app.delete<IdParams>('/v1/machines/:id', auth, async (req, reply) => {
    await s.machineService.remove(accountId(req), req.params.id);
    return reply.code(204).send();
  });

  app.post<IdParams>('/v1/machines/:id/check', auth, async (req) => {
    return machineView(await s.machineService.checkNow(accountId(req), req.params.id));
  });

  // The machine itself says which models it runs, with an API key of its
  // account: when n-dexed starts, and whenever its models change.
  app.put<IdParams>('/v1/machines/:id/models', auth, async (req) => {
    const input = parse(PublishModelsInput, req.body);
    const machine = await s.machineService.publishModels(accountId(req), req.params.id, input);
    req.log.info({ machineId: machine.machineId, published: input.models.map((m) => m.id), served: machine.models }, 'models published');
    return machineView(machine);
  });

  // Usage stays readable after a machine is deleted.
  const ownedIncludingDeleted = async (req: FastifyRequest<IdParams>) => {
    const m = await s.machines.get(req.params.id);
    if (!m || m.accountId !== accountId(req)) throw notFound('machine not found');
    return m;
  };

  app.get<IdParams>('/v1/machines/:id/usage', auth, async (req) => {
    const q = parse(UsageQuery, req.query);
    const m = await ownedIncludingDeleted(req);
    const { from, to } = q.granularity === 'day' ? dayRange(q, 30, 400) : dayRange(q, 2, 31);
    const buckets =
      q.granularity === 'day'
        ? await s.usage.machineBuckets(m.machineId, 'day', from, to)
        : await s.usage.machineBuckets(m.machineId, 'hour', `${from}T00`, `${to}T23`);
    return {
      object: 'usage',
      machineId: m.machineId,
      granularity: q.granularity,
      from,
      to,
      totals: sumBuckets(buckets),
      buckets,
    };
  });

  app.get<IdParams>('/v1/machines/:id/requests', auth, async (req) => {
    const q = parse(RequestsQuery, req.query);
    const m = await ownedIncludingDeleted(req);
    const page = await s.usage.machineRequests(m.machineId, q.limit, decodeCursor(q.cursor));
    return { object: 'list', data: page.records, nextCursor: encodeCursor(page.next) };
  });

  // One request, by the id in its x-request-id header. Its record is written
  // just after the request ends, so a lookup made at once can get there
  // first: flush this task's pending writes, then wait a little for others'.
  const findRequest = async (req: FastifyRequest<RequestParams>) => {
    const id = req.params.requestId;
    const missing = () =>
      notFound(`no request ${id} in your account. Records are kept for ${s.config.usageRecordTtlDays} days.`);
    if (!REQUEST_ID.test(id)) throw missing();
    const get = () => s.usage.getRequest(accountId(req), id);
    const deadline = Date.now() + REQUEST_WAIT_MS;
    let found = await get();
    if (!found) {
      await s.recorder.drain();
      found = await get();
    }
    for (let wait = 100; !found && Date.now() + wait <= deadline; wait *= 2) {
      await sleep(wait);
      found = await get();
    }
    if (!found) throw missing();
    return found;
  };

  app.get<RequestParams>('/v1/requests/:requestId', auth, async (req) => requestView((await findRequest(req)).item));

  // Token counts for a request whose usage the machine did not report, such as
  // a stream the client left early. Reporting again replaces the last report.
  app.post<RequestParams>('/v1/requests/:requestId/usage', auth, async (req) => {
    const input = parse(ReportUsageInput, req.body);
    await findRequest(req);
    const result = await s.usage.reportUsage(accountId(req), req.params.requestId, input);
    req.log.info({ requestId: req.params.requestId, ...input, result: result.status }, 'usage reported');
    switch (result.status) {
      case 'not_found':
        throw notFound(`no request ${req.params.requestId} in your account`);
      case 'machine_reported':
        throw conflict(
          `the machine reported this request's usage itself (${String(result.record.promptTokens)} prompt and ` +
            `${String(result.record.completionTokens)} completion tokens), and those figures stand`,
          'usage_already_reported',
        );
      case 'contended':
        throw conflict('other reports kept changing this request\'s usage; try again', 'concurrent_update');
      case 'network':
        throw conflict(
          'another account\'s machine served this request over the network: its token counts are the machine\'s, and set what it cost',
          'network_request',
        );
      default:
        return requestView(result.record);
    }
  });

  // Account-wide: daily totals, and each machine's share of the range.
  app.get('/v1/usage', auth, async (req) => {
    const q = parse(AccountUsageQuery, req.query);
    const { from, to } = dayRange(q, 30, 400);
    const id = accountId(req);
    const [daily, machines] = await Promise.all([
      s.usage.accountBuckets(id, from, to),
      s.machines.listForAccount(id, { includeDeleted: true }),
    ]);
    const perMachine: object[] = [];
    for (let i = 0; i < machines.length; i += 10) {
      const batch = machines.slice(i, i + 10);
      const totals = await Promise.all(batch.map((m) => s.usage.machineBuckets(m.machineId, 'day', from, to)));
      batch.forEach((m, j) => {
        const t = sumBuckets(totals[j]!);
        if (t.requests > 0 || m.status !== 'deleted') {
          perMachine.push({ machineId: m.machineId, name: m.name, status: m.status, ...t });
        }
      });
    }
    return { object: 'usage', from, to, totals: sumBuckets(daily), daily, machines: perMachine };
  });
}
