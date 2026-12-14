// Picks a machine for each request. A machine serves one request at a time
// (n-dexed has one model and one KV cache), so each request takes a lease on
// its machine: a conditional write in DynamoDB that only one caller, across
// every task of the service, can win. Leases are renewed while the request
// runs and expire on their own if the task holding one dies.
//
// A request goes to the account's own machines (acquire), or, when none of
// them can answer it, to other accounts' machines that serve the network
// (acquireNetwork), which the account pays for.

import { EventEmitter } from 'node:events';
import type { FastifyBaseLogger } from 'fastify';
import { type Machine, type MachineRepo, isLeased } from '../db/machines.js';
import { ApiError, notFound, unavailable } from '../errors.js';
import type { NetworkPool } from '../network/pool.js';
import { type ModelSelector, type PricedModel, type ServedModel, describeSelector, pricedModel, servedModel } from '../network/routing.js';
import { newId } from '../util.js';

/** Network machines tried, at most, before waiting for one to come free. */
const NETWORK_TRIES_PER_ROUND = 8;
/** While waiting, how old the network's list of machines may be. */
const NETWORK_WAIT_MAX_AGE_MS = 1_000;

export class Lease {
  private readonly timer: NodeJS.Timeout;
  private releasing: Promise<void> | undefined;
  /** Set if a renewal found the lease gone (it expired and another request took the machine). */
  lost = false;
  /** The machine's model that answers the request; set by acquire and acquireNetwork. */
  serving: ServedModel | undefined;
  /** Set when the machine is another account's: the request goes over the network, priced by this model. */
  network: PricedModel | undefined;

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
   * Leases an idle machine of the account that serves what the request
   * asks for (s), waiting until opts.deadline for one to become free. Prefers
   * the machine that has been idle longest, to spread the load.
   */
  async acquire(accountId: string, s: ModelSelector, opts: AcquireOptions): Promise<Lease> {
    let backoff = 25;
    for (;;) {
      opts.signal?.throwIfAborted();
      const now = Date.now();
      const machines = (await this.repo.listForAccount(accountId)).filter((m) => m.enabled);
      const candidates = machines.filter(
        (m) => m.status === 'online' && servedModel(m, s) !== null && !opts.exclude?.has(m.machineId),
      );
      if (candidates.length === 0) throw noCandidates(machines, s, opts.exclude);

      const idle = candidates
        .filter((m) => !isLeased(m, now))
        .sort((a, b) => (a.lastLeasedAt ?? 0) - (b.lastLeasedAt ?? 0));
      for (const m of idle) {
        const leaseId = newId('lease');
        const leased = await this.repo.acquireLease(m.machineId, leaseId, this.leaseTtlMs);
        if (!leased) continue;
        const lease = new Lease(leased, leaseId, this);
        this.held.add(lease);
        // Its models may have changed since the list was read.
        const serving = servedModel(leased, s);
        if (!serving) {
          await lease.release();
          continue;
        }
        lease.serving = serving;
        return lease;
      }

      const remaining = opts.deadline - Date.now();
      if (remaining <= 0) {
        throw unavailable(
          `all ${candidates.length} machine(s) ${s.kind === 'any' ? '' : `serving ${describeSelector(s)} `}are busy; try again shortly`,
          'machines_busy',
          1,
        );
      }
      await this.waitForRelease(Math.min(backoff, remaining), opts.signal);
      backoff = Math.min(backoff * 2, 1_000);
    }
  }

  /**
   * Leases an idle machine of another account that serves the network and
   * what the request asks for, waiting until opts.deadline. The caller has
   * checked that the network has such machines (NetworkPool.candidates) and
   * that the account can pay. Throws NO_NETWORK_MACHINE when none is left.
   */
  async acquireNetwork(pool: NetworkPool, accountId: string, s: ModelSelector, opts: AcquireOptions): Promise<Lease> {
    let backoff = 25;
    let maxAgeMs: number | undefined;
    for (;;) {
      opts.signal?.throwIfAborted();
      const all = await pool.candidates(accountId, s, maxAgeMs);
      const candidates = all.filter((c) => !opts.exclude?.has(c.machine.machineId));
      if (candidates.length === 0) {
        if (all.length > 0) throw unavailable('no other machine is available to retry the request', NO_OTHER_MACHINE, 5);
        throw unavailable(`no machine on the network serves ${describeSelector(s)} now`, NO_NETWORK_MACHINE, 30);
      }

      // The list may be a few seconds old: machines that looked busy then
      // are tried after those that looked idle, longest idle first.
      const now = Date.now();
      const order = candidates.sort(
        (a, b) =>
          Number(isLeased(a.machine, now)) - Number(isLeased(b.machine, now)) ||
          (a.machine.lastLeasedAt ?? 0) - (b.machine.lastLeasedAt ?? 0),
      );
      for (const c of order.slice(0, NETWORK_TRIES_PER_ROUND)) {
        const leaseId = newId('lease');
        const leased = await this.repo.acquireLease(c.machine.machineId, leaseId, this.leaseTtlMs, Date.now(), { network: true });
        if (!leased) continue;
        const lease = new Lease(leased, leaseId, this);
        this.held.add(lease);
        const model = pricedModel(leased, s);
        if (!model) {
          await lease.release();
          continue;
        }
        lease.serving = { id: model.id, parameters: model.parameters };
        lease.network = model;
        return lease;
      }

      const remaining = opts.deadline - Date.now();
      if (remaining <= 0) {
        throw unavailable(
          `all ${candidates.length} machine(s) on the network serving ${describeSelector(s)} are busy; try again shortly`,
          'machines_busy',
          1,
        );
      }
      await this.waitForRelease(Math.min(backoff, remaining), opts.signal);
      backoff = Math.min(backoff * 2, 1_000);
      maxAgeMs = NETWORK_WAIT_MAX_AGE_MS;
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
/** Code of the error thrown when the network has no machine for the request (any more). */
export const NO_NETWORK_MACHINE = 'no_network_machine';

/** Why none of the account's own machines can take the request. */
function noCandidates(enabled: Machine[], s: ModelSelector, exclude?: ReadonlySet<string>): ApiError {
  const serves = (m: Machine) => servedModel(m, s) !== null;
  if (exclude?.size && enabled.some((m) => serves(m) && exclude.has(m.machineId))) {
    return unavailable('no other machine is available to retry the request', NO_OTHER_MACHINE, 5);
  }
  if (enabled.length === 0) {
    return unavailable(
      s.kind === 'any'
        ? 'this account has no enabled machines: register one with POST /v1/machines, or name a model or a size (small, medium, large, frontier) in `model` to use the network\'s machines'
        : 'this account has no enabled machines; register one with POST /v1/machines',
      'no_machines',
    );
  }
  if (s.kind !== 'any' && !enabled.some(serves)) {
    const known = [...new Set(enabled.flatMap((m) => m.models))].sort();
    const what = s.kind === 'model' ? `the model "${s.id}"` : describeSelector(s);
    return notFound(`no machine serves ${what}` + (known.length ? `; models available: ${known.join(', ')}` : ''), 'model_not_found');
  }
  return unavailable(s.kind === 'any' ? 'no machine is online' : `no machine serving ${describeSelector(s)} is online`, 'no_machine_online', 30);
}
