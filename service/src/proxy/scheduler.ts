// Picks a machine for each request. A machine serves one request at a time
// (n-dexed has one model and one KV cache), so each request takes a lease on
// its machine: a conditional write in DynamoDB that only one caller, across
// every task of the service, can win. Leases are renewed while the request
// runs and expire on their own if the task holding one dies.

import { EventEmitter } from 'node:events';
import type { FastifyBaseLogger } from 'fastify';
import { type Machine, type MachineRepo, isLeased } from '../db/machines.js';
import { ApiError, notFound, unavailable } from '../errors.js';
import { newId } from '../util.js';

export class Lease {
  private readonly timer: NodeJS.Timeout;
  private releasing: Promise<void> | undefined;
  /** Set if a renewal found the lease gone (it expired and another request took the machine). */
  lost = false;

  constructor(
    readonly machine: Machine,
    readonly leaseId: string,
    private readonly scheduler: Scheduler,
  ) {
    const every = Math.max(1_000, Math.floor(scheduler.leaseTtlMs / 3));
    this.timer = setInterval(() => void this.renew(), every);
    this.timer.unref();
  }

  private async renew() {
    try {
      if (!(await this.scheduler.repo.renewLease(this.machine.machineId, this.leaseId, this.scheduler.leaseTtlMs))) {
        this.lost = true;
        clearInterval(this.timer);
        this.scheduler.log.warn({ machineId: this.machine.machineId }, 'lease lost while a request was running');
      }
    } catch (err) {
      this.scheduler.log.warn({ err, machineId: this.machine.machineId }, 'lease renewal failed');
    }
  }

  /** Frees the machine. Safe to call more than once. */
  release(): Promise<void> {
    this.releasing ??= (async () => {
      clearInterval(this.timer);
      try {
        await this.scheduler.repo.releaseLease(this.machine.machineId, this.leaseId);
      } catch (err) {
        // The lease will expire by itself.
        this.scheduler.log.error({ err, machineId: this.machine.machineId }, 'lease release failed');
      } finally {
        this.scheduler.onReleased(this);
      }
    })();
    return this.releasing;
  }
}

export interface AcquireOptions {
  /** Give up waiting for an idle machine at this time (epoch ms). */
  deadline: number;
  signal?: AbortSignal;
  /** Machines that already failed this request. */
  exclude?: ReadonlySet<string>;
}

export class Scheduler {
  // Wakes requests waiting in this task as soon as one of its leases ends.
  // Waiters in other tasks notice on their next poll.
  private readonly events = new EventEmitter().setMaxListeners(0);
  private readonly held = new Set<Lease>();

  constructor(
    readonly repo: MachineRepo,
    readonly leaseTtlMs: number,
    readonly log: FastifyBaseLogger,
  ) {}

  /**
   * Leases an idle machine of the account that serves model (any model if
   * undefined), waiting until opts.deadline for one to become free. Prefers
   * the machine that has been idle longest, to spread the load.
   */
  async acquire(accountId: string, model: string | undefined, opts: AcquireOptions): Promise<Lease> {
    let backoff = 25;
    for (;;) {
      opts.signal?.throwIfAborted();
      const now = Date.now();
      const machines = (await this.repo.listForAccount(accountId)).filter((m) => m.enabled);
      const serves = (m: Machine) => model === undefined || m.models.includes(model);
      const candidates = machines.filter((m) => m.status === 'online' && serves(m) && !opts.exclude?.has(m.machineId));
      if (candidates.length === 0) throw noCandidates(machines, model, opts.exclude);

      const idle = candidates
        .filter((m) => !isLeased(m, now))
        .sort((a, b) => (a.lastLeasedAt ?? 0) - (b.lastLeasedAt ?? 0));
      for (const m of idle) {
        const leaseId = newId('lease');
        const leased = await this.repo.acquireLease(m.machineId, leaseId, this.leaseTtlMs);
        if (leased) {
          const lease = new Lease(leased, leaseId, this);
          this.held.add(lease);
          return lease;
        }
      }

      const remaining = opts.deadline - Date.now();
      if (remaining <= 0) {
        throw unavailable(
          `all ${candidates.length} machine(s) ${model ? `serving "${model}" ` : ''}are busy; try again shortly`,
          'machines_busy',
          1,
        );
      }
      await this.waitForRelease(Math.min(backoff, remaining), opts.signal);
      backoff = Math.min(backoff * 2, 1_000);
    }
  }

  /**
   * Leases one particular machine of the account, paused or not, waiting
   * until opts.deadline while it serves another request. For the
   * playground, where the person picks the machine.
   */
  async acquireMachine(accountId: string, machineId: string, opts: Omit<AcquireOptions, 'exclude'>): Promise<Lease> {
    let backoff = 25;
    for (;;) {
      opts.signal?.throwIfAborted();
      const leaseId = newId('lease');
      const leased = await this.repo.acquireLease(machineId, leaseId, this.leaseTtlMs, Date.now(), { evenIfPaused: true });
      if (leased) {
        const lease = new Lease(leased, leaseId, this);
        this.held.add(lease);
        return lease;
      }
      // Busy, or no longer online: tell them apart.
      const m = await this.repo.getOwned(accountId, machineId);
      if (!m) throw notFound('no machine with this id in your account');
      if (m.status !== 'online') throw machineOffline(m);
      const remaining = opts.deadline - Date.now();
      if (remaining <= 0) throw unavailable(`${m.name} is busy with another request; try again shortly`, 'machine_busy', 1);
      await this.waitForRelease(Math.min(backoff, remaining), opts.signal);
      backoff = Math.min(backoff * 2, 1_000);
    }
  }

  /** Called by Lease.release. */
  onReleased(lease: Lease) {
    this.held.delete(lease);
    this.events.emit('released');
  }

  /** Releases every lease this task holds (at shutdown). */
  async releaseAll(): Promise<void> {
    await Promise.all([...this.held].map((l) => l.release()));
  }

  get activeLeases(): number {
    return this.held.size;
  }

  private waitForRelease(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        this.events.off('released', onRelease);
        signal?.removeEventListener('abort', onAbort);
      };
      const onRelease = () => {
        cleanup();
        resolve();
      };
      const onAbort = () => {
        cleanup();
        reject(signal!.reason);
      };
      const timer = setTimeout(onRelease, ms);
      this.events.on('released', onRelease);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
}

/** The error for a machine that is not online, by name, with what to do about it. */
export function machineOffline(m: Pick<Machine, 'name' | 'status'>): ApiError {
  const why = m.status === 'pending' ? 'has not passed its first check yet' : 'is offline';
  return unavailable(`${m.name} ${why}; check it on the Machines page`, 'machine_offline', 30);
}

/** Code of the error thrown when every suitable machine already failed this request. */
export const NO_OTHER_MACHINE = 'no_other_machine';

function noCandidates(enabled: Machine[], model: string | undefined, exclude?: ReadonlySet<string>): ApiError {
  const serves = (m: Machine) => model === undefined || m.models.includes(model);
  if (exclude?.size && enabled.some((m) => serves(m) && exclude.has(m.machineId))) {
    return unavailable('no other machine is available to retry the request', NO_OTHER_MACHINE, 5);
  }
  if (enabled.length === 0) {
    return unavailable('this account has no enabled machines; register one with POST /v1/machines', 'no_machines');
  }
  if (model !== undefined && !enabled.some(serves)) {
    const known = [...new Set(enabled.flatMap((m) => m.models))].sort();
    return notFound(
      `no machine serves the model "${model}"` + (known.length ? `; models available: ${known.join(', ')}` : ''),
      'model_not_found',
    );
  }
  return unavailable(
    model ? `no machine serving "${model}" is online` : 'no machine is online',
    'no_machine_online',
    30,
  );
}
