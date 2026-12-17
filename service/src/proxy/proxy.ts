// The OpenAI-compatible inference endpoints. Each request is handed to an
// idle machine, streamed back as it is generated, and its token usage
// recorded against that machine.
//
//   1. Lease an idle machine serving the requested model or size
//      (scheduler.ts): one of the caller's own, free of charge; or, when
//      none of theirs can answer, another account's machine that serves the
//      network, paid from the caller's prepaid credit.
//   2. Forward the request. For streams, ask the machine for usage figures.
//   3. If the machine cannot be reached, or is busy with requests from
//      elsewhere, release it and try another; nothing has reached the client
//      yet, so this is safe.
//   4. Relay the response, release the machine, record usage and, for the
//      network, what it cost.
//
// A chat request also gets the account's memory, and what the model learned
// from it is kept (memory.ts).
//
// The playground (playground/playground.ts) sends its requests through
// forwardOnce, to one machine its owner picked: recorded the same way, but
// with source "playground" and billable false.

import type { IncomingMessage } from 'node:http';
import { pipeline } from 'node:stream/promises';
import type { FastifyBaseLogger, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import type { AccountRepo } from '../db/accounts.js';
import type { MemoryRepo } from '../db/memories.js';
import type { UsageEvent, UsageSource } from '../db/usage.js';
import type { ModelListView } from '../docs/schemas.js';
import { ApiError, badGateway, badRequest, unavailable } from '../errors.js';
import type { HealthChecker } from '../health/checker.js';
import type { NetworkPool } from '../network/pool.js';
import { type ModelSelector, describeSelector, parseSelector, servedModel, tierOfParameters } from '../network/routing.js';
import { type Tier, dollars, requestCost } from '../pricing/rates.js';
import { type Target, type UpstreamClient, UpstreamError, isNoConnection, readBody } from '../upstream/client.js';
import { type Recall, learnedIn, withMemory } from './memory.js';
import type { UsageRecorder } from './recorder.js';
import { type Lease, NO_NETWORK_MACHINE, NO_OTHER_MACHINE, type Scheduler } from './scheduler.js';
import { SseUsageTap, type TokenUsage, parseUsage } from './sse.js';

export type Route = 'chat.completions' | 'completions';

const PATHS: Record<Route, string> = {
  'chat.completions': '/v1/chat/completions',
  completions: '/v1/completions',
};

export interface ProxyDeps {
  config: Config;
  scheduler: Scheduler;
  upstream: UpstreamClient;
  health: HealthChecker;
  recorder: UsageRecorder;
  accounts: AccountRepo;
  network: NetworkPool;
  log: FastifyBaseLogger;
  /** For the account's memory, on API chat requests. */
  memories?: MemoryRepo;
}

/** Why none of the caller's own machines could take a request, when the network may. */
const FALLS_TO_NETWORK = new Set(['no_machines', 'model_not_found', 'no_machine_online']);
/**
 * Set to "1" on the requests the cloud sends machines, from every account,
 * so that n-dexed lets the model read the web for them. Older machines
 * ignore it.
 */
export const WEB_HEADER = 'x-n-dexed-web';
/** For a network request the machine sent no usage for: its prompt counted as one token per this many bytes. */
const BYTES_PER_ESTIMATED_TOKEN = 4;

/** 402: the caller has no credit for the network. */
function noCredit(config: Config, balanceMicros: number, s: ModelSelector): ApiError {
  const balance = balanceMicros <= 0 ? '$0.00' : dollars(balanceMicros);
  const where = `${config.publicUrl ?? ''}/billing`;
  return new ApiError(
    402,
    'billing_error',
    `none of your machines serves ${describeSelector(s)}, and machines on the network do, but your credit is ${balance}: add credit at ${where} to use them`,
    'insufficient_credit',
  );
}

export type Attempt = { done: true } | { done: false; error: string; busy: boolean; noConnection?: boolean };

export async function proxyCompletion(deps: ProxyDeps, route: Route, req: FastifyRequest, reply: FastifyReply) {
  const { config, scheduler } = deps;
  const principal = req.principal!;
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('the request body must be a JSON object');

  const payload: Record<string, unknown> = { ...(body as Record<string, unknown>) };
  const recall =
    route === 'chat.completions' && deps.memories
      ? await withMemory({ accounts: deps.accounts, memories: deps.memories }, principal.accountId, payload)
      : undefined;
  const selector = parseSelector(payload.model);
  const stream = payload.stream === true;
  let clientWantsUsage = false;
  if (stream) {
    const so = payload.stream_options;
    const opts = so && typeof so === 'object' && !Array.isArray(so) ? { ...(so as Record<string, unknown>) } : {};
    clientWantsUsage = opts.include_usage === true;
    payload.stream_options = { ...opts, include_usage: true };
  }
  const upstreamBody = Buffer.from(JSON.stringify(payload));

  // If the client disconnects, stop waiting and stop the machine generating.
  const client = new AbortController();
  reply.raw.on('close', () => {
    if (!reply.raw.writableFinished) client.abort(new Error('client closed the connection'));
  });

  const started = Date.now();
  const ctx: RequestContext = {
    deps,
    route,
    req,
    reply,
    stream,
    clientWantsUsage,
    upstreamBody,
    clientSignal: client.signal,
    started,
    reportFailures: true,
    selector,
    recall,
    base: {
      requestId: req.id,
      accountId: principal.accountId,
      ...(principal.kind === 'apiKey' ? { apiKeyId: principal.apiKeyId } : {}),
      route,
      stream,
      source: 'api',
      billable: true,
      startedAt: started,
    },
  };

  const exclude = new Set<string>();
  let last: { error: string; busy: boolean } | undefined;
  // Every machine tried was merely busy: say so (503, retry later) rather than report a failure.
  const exhausted = () =>
    last?.busy
      ? unavailable('every machine that can take this request is busy; try again shortly', 'machines_busy', 5)
      : badGateway(`no machine could complete the request; last error: ${last?.error}`, 'machine_failed');
  // The first lease decides: the caller's own machines, or the network's.
  // Retries stay on the same side.
  let side: 'own' | 'network' | undefined;
  const acquire = async (): Promise<Lease> => {
    const opts = { deadline: started + config.queueTimeoutMs, signal: client.signal, exclude };
    if (side === 'own') return scheduler.acquire(principal.accountId, selector, opts);
    if (side === 'network') return scheduler.acquireNetwork(deps.network, principal.accountId, selector, opts);
    try {
      const lease = await scheduler.acquire(principal.accountId, selector, opts);
      side = 'own';
      return lease;
    } catch (err) {
      if (!(err instanceof ApiError) || !FALLS_TO_NETWORK.has(err.code ?? '') || selector.kind === 'any') throw err;
      const lease = await toNetwork(deps, principal.accountId, selector, err, opts);
      side = 'network';
      return lease;
    }
  };

  for (let attempt = 1; attempt <= config.maxUpstreamAttempts; attempt++) {
    let lease: Lease;
    try {
      lease = await acquire();
    } catch (err) {
      if (client.signal.aborted) return reply.hijack(); // nobody to answer
      if (err instanceof ApiError && (err.code === NO_OTHER_MACHINE || err.code === NO_NETWORK_MACHINE) && last) throw exhausted();
      throw err;
    }
    // A size names no model: the machine is asked for the model it answers with.
    ctx.upstreamBody =
      selector.kind === 'tier' && lease.serving?.id
        ? Buffer.from(JSON.stringify({ ...payload, model: lease.serving.id }))
        : upstreamBody;
    const result = await forward(ctx, lease);
    if (result.done) return reply;
    exclude.add(lease.machine.machineId);
    last = { error: result.error, busy: result.busy };
  }
  throw exhausted();
}

/**
 * When none of the caller's own machines can answer (ownError says why):
 * leases a network machine, if the network has one for the request and the
 * caller has credit. Otherwise throws the error that helps most.
 */
async function toNetwork(
  deps: ProxyDeps,
  accountId: string,
  s: ModelSelector,
  ownError: ApiError,
  opts: Parameters<Scheduler['acquire']>[2],
): Promise<Lease> {
  const candidates = await deps.network.candidates(accountId, s);
  if (candidates.length === 0) {
    // Their own machine serves it but is offline: that is the news.
    if (ownError.code === 'no_machine_online') throw ownError;
    const offer = await deps.network.offer(accountId);
    const network = offer.tiers.length
      ? `nor does any machine on the network, which serves ${offer.tiers.map((t) => t.id).join(', ')} models now (${offer.models.map((m) => m.id).join(', ')})`
      : 'and no machine on the network takes requests now';
    throw new ApiError(ownError.status, ownError.type, `${ownError.message}; ${network}`, ownError.code, ownError.headers);
  }
  const account = await deps.accounts.get(accountId);
  const balance = account?.balanceMicros ?? 0;
  if (balance <= 0) {
    if (ownError.code === 'no_machine_online') throw ownError;
    throw noCredit(deps.config, balance, s);
  }
  return deps.scheduler.acquireNetwork(deps.network, accountId, s, opts);
}

interface RequestContext {
  deps: ProxyDeps;
  route: Route;
  req: FastifyRequest;
  reply: FastifyReply;
  stream: boolean;
  clientWantsUsage: boolean;
  upstreamBody: Buffer;
  clientSignal: AbortSignal;
  started: number;
  /** Whether a machine that fails the request is taken out of rotation (not for the playground's tries). */
  reportFailures: boolean;
  /** What the request's model field asked for. */
  selector: ModelSelector;
  /** Whose memory the request has, to keep what the model learns. */
  recall?: Recall | undefined;
  base: Pick<UsageEvent, 'requestId' | 'accountId' | 'apiKeyId' | 'route' | 'stream' | 'source' | 'billable' | 'startedAt'>;
}

/**
 * Sends one streamed chat completion to one leased machine, without trying
 * another if it fails, and records its usage with the source given: for the
 * playground, not billable. The lease is released on every path.
 */
export async function forwardOnce(
  deps: ProxyDeps,
  lease: Lease,
  req: FastifyRequest,
  reply: FastifyReply,
  r: { payload: Record<string, unknown>; source: Exclude<UsageSource, 'api'>; clientSignal: AbortSignal; started: number },
): Promise<Attempt> {
  const payload = { ...r.payload, stream: true, stream_options: { include_usage: true } };
  return forward(
    {
      deps,
      route: 'chat.completions',
      req,
      reply,
      stream: true,
      clientWantsUsage: true,
      upstreamBody: Buffer.from(JSON.stringify(payload)),
      clientSignal: r.clientSignal,
      started: r.started,
      reportFailures: false,
      selector: parseSelector(r.payload.model),
      base: {
        requestId: req.id,
        accountId: lease.machine.accountId,
        route: 'chat.completions',
        stream: true,
        source: r.source,
        billable: false,
        startedAt: r.started,
      },
    },
    lease,
  );
}

/** Sends the request to one leased machine and relays the answer. */
async function forward(ctx: RequestContext, lease: Lease): Promise<Attempt> {
  const { deps, reply } = ctx;
  const machine = lease.machine;
  const signal = AbortSignal.any([ctx.clientSignal, AbortSignal.timeout(deps.config.upstreamTimeoutMs)]);
  const sentAt = Date.now();
  const network = lease.network;
  const record = (e: Omit<UsageEvent, keyof RequestContext['base'] | 'machineId' | 'durationMs'> & { usage?: TokenUsage }) => {
    const { usage, ...rest } = e;
    let promptTokens = usage?.promptTokens ?? rest.promptTokens;
    const completionTokens = usage?.completionTokens ?? rest.completionTokens;
    let costMicros: number | undefined;
    if (network) {
      // The caller pays for what the machine did for them: an answer, whole or
      // cut short by the caller, but not a machine's error or failure. Without
      // usage figures, the prompt is estimated from the request's size.
      const charged = rest.outcome === 'completed' || (rest.outcome === 'client_closed' && completionTokens > 0);
      if (charged && !usage) promptTokens = Math.ceil(ctx.upstreamBody.length / BYTES_PER_ESTIMATED_TOKEN);
      costMicros = charged ? Math.round(requestCost(network.tier, promptTokens, completionTokens)) : 0;
    }
    deps.recorder.record({
      ...ctx.base,
      machineId: machine.machineId,
      model: lease.serving?.id ?? machine.models[0],
      durationMs: Date.now() - ctx.started,
      ...rest,
      promptTokens,
      completionTokens,
      usageReported: usage !== undefined,
      ...(network
        ? { network: true as const, ownerAccountId: machine.accountId, tier: network.tier.id, costMicros: costMicros ?? 0 }
        : {}),
    });
  };

  let target: Target;
  try {
    target = await deps.upstream.target(machine);
  } catch (err) {
    // Our side (KMS, most likely), not the machine's: do not mark it down.
    await lease.release();
    deps.log.error({ err, machineId: machine.machineId }, 'could not load machine credentials');
    throw unavailable('could not load the machine credentials; try again shortly', 'credentials_unavailable', 5);
  }

  let res: IncomingMessage;
  try {
    res = await deps.upstream.request(target, {
      method: 'POST',
      path: PATHS[ctx.route],
      body: ctx.upstreamBody,
      signal,
      // So software on the machine can report usage for it: POST /v1/requests/:id/usage.
      // Any account's request may have the model read the web.
      headers: { 'x-request-id': ctx.req.id, [WEB_HEADER]: '1' },
    });
  } catch (err) {
    await lease.release();
    if (ctx.clientSignal.aborted) {
      // Gave up while the machine was working (a non-streaming request
      // sends nothing until it is done). The machine stops generating.
      record({ outcome: 'client_closed', httpStatus: 499, promptTokens: 0, completionTokens: 0, usageReported: false });
      reply.hijack();
      return { done: true };
    }
    if (signal.aborted) {
      record({ outcome: 'upstream_failed', httpStatus: 504, promptTokens: 0, completionTokens: 0, usageReported: false });
      throw new ApiError(504, 'upstream_error', `the machine did not finish within ${deps.config.upstreamTimeoutMs} ms`, 'machine_timeout');
    }
    const message = err instanceof UpstreamError ? err.message : String(err);
    if (ctx.reportFailures) {
      await deps.health
        .reportFailure(machine, message, { noConnection: isNoConnection(err) })
        .catch((e: unknown) => deps.log.error({ err: e }, 'reportFailure'));
    }
    return { done: false, error: `${machine.name}: ${message}`, busy: false, noConnection: isNoConnection(err) };
  }
  const timeToFirstByteMs = Date.now() - sentAt;
  const status = res.statusCode ?? 502;

  // Busy with requests from outside the control plane (n-dexed's own queue
  // is full), or refusing our credentials: try another machine.
  if (status === 429 || status === 503 || status === 401 || status === 403) {
    res.resume();
    await lease.release();
    const error = `the machine answered HTTP ${status}`;
    if ((status === 401 || status === 403) && ctx.reportFailures) {
      await deps.health
        .reportFailure(machine, `the machine rejected the credentials (HTTP ${status})`)
        .catch((e: unknown) => deps.log.error({ err: e }, 'reportFailure'));
    }
    return { done: false, error: `${machine.name}: ${error}`, busy: status === 429 || status === 503 };
  }

  // Over the network, the caller is not told whose machine answered.
  const headers: Record<string, string> = network
    ? { 'x-ndexed-network': 'true', 'x-ndexed-model': network.id, 'x-ndexed-tier': network.tier.id, 'x-request-id': ctx.req.id }
    : { 'x-ndexed-machine-id': machine.machineId, 'x-request-id': ctx.req.id };
  const contentType = String(res.headers['content-type'] ?? 'application/json');

  if (contentType.startsWith('text/event-stream')) {
    const tap = new SseUsageTap(!ctx.clientWantsUsage);
    reply.hijack();
    reply.raw.writeHead(status, {
      ...headers,
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      'x-accel-buffering': 'no',
    });
    reply.raw.flushHeaders();
    let failure: unknown;
    try {
      await pipeline(res, tap, reply.raw, { signal });
    } catch (err) {
      failure = err;
      if (!reply.raw.destroyed) reply.raw.destroy();
    }
    await lease.release();
    const clientClosed = failure !== undefined && ctx.clientSignal.aborted;
    let outcome: UsageEvent['outcome'];
    if (failure === undefined) outcome = tap.sawError || status >= 400 ? 'upstream_error' : 'completed';
    else outcome = clientClosed ? 'client_closed' : 'upstream_failed';
    if (outcome === 'upstream_failed') {
      const why = signal.aborted ? 'timed out' : `connection broke: ${String((failure as Error)?.message ?? failure)}`;
      deps.log.warn({ machineId: machine.machineId, why }, 'stream from machine failed');
      if (!signal.aborted && ctx.reportFailures) {
        await deps.health
          .reportFailure(machine, `stream ${why}`)
          .catch((e: unknown) => deps.log.error({ err: e }, 'reportFailure'));
      }
    }
    record({
      outcome,
      httpStatus: clientClosed ? 499 : status,
      // Without usage figures, count streamed text chunks: roughly one token each.
      promptTokens: 0,
      completionTokens: tap.outputEvents,
      usageReported: false,
      usage: tap.usage,
      timeToFirstByteMs,
    });
    if (outcome === 'completed') await keep(ctx, tap.learned);
    return { done: true };
  }

  // A complete JSON answer (non-streaming, or an error).
  let raw: Buffer;
  try {
    raw = await readBody(res, deps.config.maxUpstreamResponseBytes);
  } catch (err) {
    await lease.release();
    if (ctx.clientSignal.aborted) {
      record({ outcome: 'client_closed', httpStatus: 499, promptTokens: 0, completionTokens: 0, usageReported: false });
      reply.hijack();
      return { done: true };
    }
    record({ outcome: 'upstream_failed', httpStatus: 502, promptTokens: 0, completionTokens: 0, usageReported: false });
    throw badGateway(`reading the machine's answer failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  await lease.release();

  let usage: TokenUsage | undefined;
  let learned: string[] = [];
  if (status < 300) {
    try {
      const answer = JSON.parse(raw.toString('utf8')) as { usage?: unknown; choices?: unknown };
      usage = parseUsage(answer.usage);
      learned = learnedIn(answer.choices, 'message');
    } catch {
      // Not JSON: relay as is.
    }
  }
  record({
    outcome: status < 300 ? 'completed' : 'upstream_error',
    httpStatus: status,
    promptTokens: 0,
    completionTokens: 0,
    usageReported: false,
    usage,
    timeToFirstByteMs,
  });
  if (ctx.clientSignal.aborted) {
    reply.hijack();
    await keep(ctx, learned);
    return { done: true };
  }
  reply.code(status).headers(headers).type(contentType).send(raw);
  await keep(ctx, learned);
  return { done: true };
}

/** Keeps what the model learned, for a request with memory. The log says how many facts, never what. */
async function keep(ctx: RequestContext, learned: string[]) {
  const { recall, deps } = ctx;
  if (!recall || !deps.memories || learned.length === 0) return;
  try {
    const kept = await deps.memories.remember(recall.accountId, recall.user, learned);
    if (kept > 0) deps.log.info({ accountId: recall.accountId, kept }, 'memory: kept facts');
  } catch (err) {
    deps.log.error({ err, accountId: recall.accountId }, 'could not keep what the model learned');
  }
}

/**
 * GET /v1/models: the models the account's online machines serve, and those
 * other accounts' machines serve on the network, with each one's size.
 */
export async function listModels(deps: Pick<ProxyDeps, 'scheduler' | 'network'>, accountId: string): Promise<ModelListView> {
  const [own, offer] = await Promise.all([deps.scheduler.repo.listForAccount(accountId), deps.network.offer(accountId)]);
  type Entry = { machines: number; networkMachines: number; created: number; tier: Tier['id'] | null };
  const byModel = new Map<string, Entry>();
  const entry = (id: string, created: number) => {
    const e = byModel.get(id) ?? { machines: 0, networkMachines: 0, created, tier: null };
    e.created = Math.min(e.created, created);
    byModel.set(id, e);
    return e;
  };
  for (const m of own.filter((m) => m.enabled && m.status === 'online')) {
    for (const id of m.models) {
      const e = entry(id, Math.floor(Date.parse(m.createdAt) / 1000));
      e.machines++;
      const parameters = servedModel(m, { kind: 'model', id })?.parameters;
      if (parameters !== undefined) e.tier ??= tierOfParameters(parameters).id;
    }
  }
  for (const n of offer.models) {
    const e = entry(n.id, n.created);
    e.networkMachines = n.machines;
    e.tier ??= n.tier.id;
  }
  return {
    object: 'list',
    data: [...byModel.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, e]) => ({ id, object: 'model' as const, owned_by: 'n-dexed' as const, ...e })),
  };
}
