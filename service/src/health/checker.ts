// Keeps each machine's status current. Every task runs this loop; a machine
// whose check is due is claimed with a conditional write first, so each check
// runs once even with many tasks. Machines that stay unreachable are checked
// less and less often, up to every five minutes.

import type { FastifyBaseLogger } from 'fastify';
import type { Machine, MachineRepo } from '../db/machines.js';
import type { UpstreamClient } from '../upstream/client.js';
import { probeMachine } from '../upstream/probe.js';
import { nowIso } from '../util.js';

/** Consecutive failed checks before an online machine is taken out of rotation. */
const FAILURE_THRESHOLD = 2;
const MAX_BACKOFF_MS = 5 * 60_000;
const BATCH = 25;
const CONCURRENCY = 5;

export class HealthChecker {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private stopped = false;

  constructor(
    private readonly repo: MachineRepo,
    private readonly upstream: UpstreamClient,
    private readonly opts: { intervalMs: number; timeoutMs: number },
    private readonly log: FastifyBaseLogger,
  ) {}

  start() {
    this.stopped = false;
    const tick = () => {
      if (this.stopped) return;
      this.running = this.runDue()
        .catch((err: unknown) => this.log.error({ err }, 'health check pass failed'))
        .finally(() => {
          // A little jitter keeps tasks from polling in lockstep.
          if (!this.stopped) this.timer = setTimeout(tick, 2_000 + Math.random() * 2_000);
        });
    };
    tick();
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }

  /** Runs every check that is due now. */
  async runDue(): Promise<void> {
    const due = await this.repo.listDueForHealthCheck(nowIso(), BATCH);
    const queue = [...due];
    const worker = async () => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        // Hold the check for a while: if this task dies mid-check, another retries it.
        const claimed = await this.repo.claimHealthCheck(
          item.machineId,
          item.due,
          nowIso(Date.now() + this.opts.timeoutMs * 3),
        );
        if (claimed) await this.check(claimed);
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  }

  /** Probes a machine now and records the result. Returns the updated machine. */
  async check(machine: Machine): Promise<Machine | null> {
    const result = await probeMachine(this.upstream, machine, this.opts.timeoutMs);
    const now = Date.now();
    if (result.ok) {
      if (machine.status !== 'online') this.log.info({ machineId: machine.machineId }, 'machine is online');
      return this.repo.recordHealth(machine, {
        status: 'online',
        models: result.models,
        nextDue: machine.enabled ? nowIso(now + this.opts.intervalMs) : undefined,
      });
    }
    const failures = machine.consecutiveFailures + 1;
    const stillOnline = machine.status === 'online' && failures < FAILURE_THRESHOLD;
    if (!stillOnline && machine.status === 'online') {
      this.log.warn({ machineId: machine.machineId, error: result.error }, 'machine is offline');
    }
    return this.repo.recordHealth(machine, {
      status: stillOnline ? 'online' : 'offline',
      error: result.error,
      noConnection: result.noConnection,
      // Still online after one failure: confirm soon, before more requests go its way.
      nextDue: machine.enabled ? nowIso(now + (stillOnline ? this.soon(5_000) : this.backoff(failures))) : undefined,
    });
  }

  /**
   * The proxy reports a machine it could not reach: it leaves rotation at
   * once, and is checked again soon.
   */
  async reportFailure(machine: Machine, error: string, opts: { noConnection?: boolean } = {}): Promise<void> {
    this.log.warn({ machineId: machine.machineId, error }, 'machine failed a request; taking it out of rotation');
    await this.repo.recordHealth(machine, {
      status: 'offline',
      error,
      noConnection: opts.noConnection,
      nextDue: machine.enabled ? nowIso(Date.now() + this.soon(10_000)) : undefined,
    });
  }

  /** A short delay, but never longer than the regular interval. */
  private soon(ms: number): number {
    return Math.min(ms, this.opts.intervalMs);
  }

  private backoff(failures: number): number {
    return Math.min(this.opts.intervalMs * 2 ** Math.min(failures - 1, 8), MAX_BACKOFF_MS);
  }
}
