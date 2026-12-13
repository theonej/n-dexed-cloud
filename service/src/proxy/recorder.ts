// Writes usage off the request path, but keeps track of the writes so that
// shutdown can wait for them.

import type { FastifyBaseLogger } from 'fastify';
import type { UsageEvent, UsageRepo } from '../db/usage.js';

export class UsageRecorder {
  private readonly pending = new Set<Promise<void>>();

  constructor(
    private readonly repo: UsageRepo,
    private readonly log: FastifyBaseLogger,
  ) {}

  record(e: UsageEvent): void {
    this.log.info(
      {
        reqId: e.requestId,
        machineId: e.machineId,
        source: e.source,
        billable: e.billable,
        outcome: e.outcome,
        status: e.httpStatus,
        promptTokens: e.promptTokens,
        completionTokens: e.completionTokens,
        durationMs: e.durationMs,
      },
      'proxied request',
    );
    const p = this.repo
      .record(e)
      .catch((err: unknown) => this.log.error({ err, requestId: e.requestId }, 'failed to record usage'))
      .finally(() => this.pending.delete(p));
    this.pending.add(p);
  }

  /** Resolves once every write started so far has finished. */
  async drain(): Promise<void> {
    await Promise.all([...this.pending]);
  }
}
