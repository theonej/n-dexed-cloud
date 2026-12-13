// The OpenAI-compatible inference endpoints. Each request is handed to an
// idle machine of the caller's account, streamed back as it is generated,
// and its token usage recorded against that machine.
//
//   1. Lease an idle machine serving the requested model (scheduler.ts).
//   2. Forward the request. For streams, ask the machine for usage figures.
//   3. If the machine cannot be reached, or is busy with requests from
//      elsewhere, release it and try another; nothing has reached the client
//      yet, so this is safe.
//   4. Relay the response, release the machine, record usage.
//
// The playground (playground/playground.ts) sends its requests through
// forwardOnce, to one machine its owner picked: recorded the same way, but
// with source "playground" and billable false.

import type { IncomingMessage } from 'node:http';
import { pipeline } from 'node:stream/promises';
import type { FastifyBaseLogger, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import type { UsageEvent, UsageSource } from '../db/usage.js';
import type { ModelListView } from '../docs/schemas.js';
import { ApiError, badGateway, badRequest, unavailable } from '../errors.js';
import type { HealthChecker } from '../health/checker.js';
import { type Target, type UpstreamClient, UpstreamError, isNoConnection, readBody } from '../upstream/client.js';
import type { UsageRecorder } from './recorder.js';
import { type Lease, NO_OTHER_MACHINE, type Scheduler } from './scheduler.js';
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
  log: FastifyBaseLogger;
}

export type Attempt = { done: true } | { done: false; error: string; busy: boolean; noConnection?: boolean };

export async function proxyCompletion(deps: ProxyDeps, route: Route, req: FastifyRequest, reply: FastifyReply) {
  const { config, scheduler } = deps;
  const principal = req.principal!;
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('the request body must be a JSON object');

  const payload: Record<string, unknown> = { ...(body as Record<string, unknown>) };
  const model = typeof payload.model === 'string' && payload.model !== '' && payload.model !== 'auto' ? payload.model : undefined;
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
  for (let attempt = 1; attempt <= config.maxUpstreamAttempts; attempt++) {
    let lease: Lease;
    try {
      lease = await scheduler.acquire(principal.accountId, model, {
        deadline: started + config.queueTimeoutMs,
        signal: client.signal,
        exclude,
      });
    } catch (err) {
      if (client.signal.aborted) return reply.hijack(); // nobody to answer
      if (err instanceof ApiError && err.code === NO_OTHER_MACHINE && last) throw exhausted();
      throw err;
    }
    const result = await forward(ctx, lease);
    if (result.done) return reply;
    exclude.add(lease.machine.machineId);
    last = { error: result.error, busy: result.busy };
  }
  throw exhausted();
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
  const record = (e: Omit<UsageEvent, keyof RequestContext['base'] | 'machineId' | 'durationMs'> & { usage?: TokenUsage }) => {
    const { usage, ...rest } = e;
    deps.recorder.record({
      ...ctx.base,
      machineId: machine.machineId,
      model: machine.models[0],
      durationMs: Date.now() - ctx.started,
      ...rest,
      promptTokens: usage?.promptTokens ?? rest.promptTokens,
      completionTokens: usage?.completionTokens ?? rest.completionTokens,
      usageReported: usage !== undefined,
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
      headers: { 'x-request-id': ctx.req.id },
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

  const headers = { 'x-ndexed-machine-id': machine.machineId, 'x-request-id': ctx.req.id };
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
  if (status < 300) {
    try {
      usage = parseUsage((JSON.parse(raw.toString('utf8')) as { usage?: unknown }).usage);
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
    return { done: true };
  }
  reply.code(status).headers(headers).type(contentType).send(raw);
  return { done: true };
}

/** GET /v1/models: the models the account's online machines serve. */
export async function listModels(deps: Pick<ProxyDeps, 'scheduler'>, accountId: string): Promise<ModelListView> {
  const machines = (await deps.scheduler.repo.listForAccount(accountId)).filter((m) => m.enabled && m.status === 'online');
  const byModel = new Map<string, { machines: number; created: number }>();
  for (const m of machines) {
    for (const id of m.models) {
      const entry = byModel.get(id) ?? { machines: 0, created: Math.floor(Date.parse(m.createdAt) / 1000) };
      entry.machines++;
      byModel.set(id, entry);
    }
  }
  return {
    object: 'list',
    data: [...byModel.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, e]) => ({ id, object: 'model' as const, created: e.created, owned_by: 'n-dexed' as const, machines: e.machines })),
  };
}

