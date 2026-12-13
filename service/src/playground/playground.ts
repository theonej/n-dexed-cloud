// The playground (/playground): someone signed in to the account pages sends
// a chat to one of their own machines and watches it answer.
//
// These requests are counted and recorded like any other: a request record
// with the machine's token counts, and the hourly, daily, account and
// lifetime totals. But nobody is billed for using their own machine, so each
// one is marked non-billable (source "playground", billable false). The
// rollups count its tokens in their nonBillable counters as well, and
// earnings, which count billable tokens only, leave it out. A usage report
// for one (POST /v1/requests/:id/usage) keeps it non-billable.
//
// It takes a session token only, never an API key, so programs cannot send
// their traffic here to avoid being billed. A person can send
// PLAYGROUND_REQUESTS_PER_MINUTE requests a minute, of a fixed shape, each
// capped at PLAYGROUND_MAX_TOKENS tokens.
//
// The request goes to the machine the person picked, paused or not, once it
// is free: the lease keeps it from running alongside another request. It is
// not retried on another machine, and a failure is shown to the person
// without being held against the machine's health.

import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { RateLimiter } from '../auth/rateLimit.js';
import type { MachineRepo } from '../db/machines.js';
import { badGateway, notFound, parse, unavailable } from '../errors.js';
import { type ProxyDeps, forwardOnce } from '../proxy/proxy.js';
import { type Lease, machineOffline } from '../proxy/scheduler.js';

/** Requests one account can send from the playground in a minute. */
export const PLAYGROUND_REQUESTS_PER_MINUTE = 20;
/** Most tokens one answer may have, and how many it gets when the request does not say. */
export const PLAYGROUND_MAX_TOKENS = 4096;
export const PLAYGROUND_DEFAULT_MAX_TOKENS = 1024;
/** Longest message, in characters, and most messages in a conversation. */
export const PLAYGROUND_MAX_MESSAGE_LENGTH = 32_000;
export const PLAYGROUND_MAX_MESSAGES = 64;

export const PlaygroundInput = z.strictObject({
  machine: z.string().min(1).max(64).describe('The id of one of your machines. It must be online; it may be paused.'),
  messages: z
    .array(
      z.strictObject({
        role: z.enum(['system', 'user', 'assistant']),
        content: z.string().max(PLAYGROUND_MAX_MESSAGE_LENGTH),
      }),
    )
    .min(1)
    .max(PLAYGROUND_MAX_MESSAGES)
    .describe('The conversation so far, oldest first, ending with the message to answer.'),
  max_tokens: z
    .int()
    .min(1)
    .max(PLAYGROUND_MAX_TOKENS)
    .optional()
    .describe(`Most tokens in the answer. Defaults to ${PLAYGROUND_DEFAULT_MAX_TOKENS}.`),
  temperature: z.number().min(0).max(2).optional().describe("Sampling temperature. Defaults to the machine's own setting."),
});
export type PlaygroundInput = z.infer<typeof PlaygroundInput>;

export interface PlaygroundDeps extends ProxyDeps {
  machines: Pick<MachineRepo, 'getOwned'>;
  limit: RateLimiter;
}

/** POST /v1/playground/chat/completions: streams the machine's answer back as server-sent events. */
export async function playgroundChat(deps: PlaygroundDeps, req: FastifyRequest, reply: FastifyReply) {
  const accountId = req.principal!.accountId;
  deps.limit.hit(accountId);
  const input = parse(PlaygroundInput, req.body);
  const machine = await deps.machines.getOwned(accountId, input.machine);
  if (!machine) throw notFound('no machine with this id in your account');
  if (machine.status !== 'online') throw machineOffline(machine);

  // If the page stops the request, stop waiting and stop the machine generating.
  const client = new AbortController();
  reply.raw.on('close', () => {
    if (!reply.raw.writableFinished) client.abort(new Error('client closed the connection'));
  });

  const started = Date.now();
  let lease: Lease;
  try {
    lease = await deps.scheduler.acquireMachine(accountId, machine.machineId, {
      deadline: started + deps.config.queueTimeoutMs,
      signal: client.signal,
    });
  } catch (err) {
    if (client.signal.aborted) return reply.hijack(); // nobody to answer
    throw err;
  }
  const payload = {
    ...(lease.machine.models[0] ? { model: lease.machine.models[0] } : {}),
    messages: input.messages,
    max_tokens: input.max_tokens ?? PLAYGROUND_DEFAULT_MAX_TOKENS,
    ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
  };
  try {
    const attempt = await forwardOnce(deps, lease, req, reply, { payload, source: 'playground', clientSignal: client.signal, started });
    if (attempt.done) return reply;
    if (attempt.busy) throw unavailable(`${machine.name} is busy with requests from elsewhere; try again shortly`, 'machine_busy', 5);
    throw badGateway(`could not reach ${attempt.error}`, attempt.noConnection ? 'machine_unreachable' : 'machine_failed');
  } finally {
    await lease.release(); // forwardOnce has released it already, except after an unexpected error
  }
}
