// Network-wide figures for the public models page (/models): for each model
// the servers publish (PUT /v1/machines/{id}/models), how many servers run it
// now, and how many tokens a second they can generate together.
//
// A server counts for a model while it is enabled and online, has published
// the model, and its last check found the model on it. The page is public, so
// it shows what the network has confirmed, never a server's claim alone.
//
// A server's speed is measured from its own requests over the past
// CAPACITY_WINDOW_DAYS days: the completion tokens it generated, divided by
// the time it spent on requests. n-dexed serves one request at a time, so
// that is what the server generates while busy, and the speeds of a model's
// servers add up to the model's capacity. A server with too few tokens in the
// window is not measured. Usage is kept per server, not per model, so a server
// that changed models within the window is measured across both.

import type { FastifyBaseLogger } from 'fastify';
import type { Machine, MachineRepo, PublishedModel } from '../db/machines.js';
import type { UsageBucket, UsageRepo } from '../db/usage.js';
import { dayPeriod } from '../util.js';

/** Days of usage a server's speed is measured over, today included. */
export const CAPACITY_WINDOW_DAYS = 7;
/** A server that generated fewer completion tokens than this in the window is not measured. */
export const MIN_MEASURED_TOKENS = 1_000;
const DAY_MS = 86_400_000;
/** Servers whose usage is read at the same time. */
const CONCURRENCY = 10;

export interface ModelStats {
  id: string;
  /** Servers running the model now. */
  servers: number;
  /** Of those, the servers whose speed could be measured. */
  measured: number;
  /** Tokens a second the measured servers can generate together. */
  tokensPerSecond: number;
  /** The parameter count most of its servers published; null if none gave one. */
  parameters: number | null;
  /** The weight types its servers published, sorted. */
  quantizations: string[];
}

export interface NetworkModelsSnapshot {
  /** When the figures were taken (ISO time). */
  takenAt: string;
  /** Servers running at least one model. Each counts once, however many models it runs. */
  servers: number;
  /** Of those, the servers whose speed could be measured. */
  measured: number;
  /** Tokens a second the measured servers can generate together. */
  tokensPerSecond: number;
  /** Most servers first, then most capacity, then by id. */
  models: ModelStats[];
}

/** The published models a server counts for: it is enabled and online, and its last check found them. */
export function runningModels(m: Machine): PublishedModel[] {
  if (!m.enabled || m.status !== 'online') return [];
  return (m.publishedModels ?? []).filter((p) => m.models.includes(p.id));
}

/** A server's tokens a second, from its daily usage; null when it generated too few tokens to tell. */
export function measuredSpeed(buckets: Pick<UsageBucket, 'completionTokens' | 'durationMs'>[]): number | null {
  let tokens = 0;
  let ms = 0;
  for (const b of buckets) {
    tokens += b.completionTokens;
    ms += b.durationMs;
  }
  if (tokens < MIN_MEASURED_TOKENS || ms <= 0) return null;
  return tokens / (ms / 1000);
}

/** Puts the figures together from each server and its measured speed. */
export function buildSnapshot(servers: { machine: Machine; speed: number | null }[], takenAt: string): NetworkModelsSnapshot {
  type Entry = { servers: number; measured: number; tokensPerSecond: number; parameters: Map<number, number>; quantizations: Set<string> };
  const byModel = new Map<string, Entry>();
  const total = { servers: 0, measured: 0, tokensPerSecond: 0 };
  for (const { machine, speed } of servers) {
    const running = runningModels(machine);
    if (running.length === 0) continue;
    total.servers++;
    if (speed !== null) {
      total.measured++;
      total.tokensPerSecond += speed;
    }
    for (const p of running) {
      let e = byModel.get(p.id);
      if (!e) {
        e = { servers: 0, measured: 0, tokensPerSecond: 0, parameters: new Map(), quantizations: new Set() };
        byModel.set(p.id, e);
      }
      e.servers++;
      if (speed !== null) {
        e.measured++;
        e.tokensPerSecond += speed;
      }
      if (p.parameters !== undefined) e.parameters.set(p.parameters, (e.parameters.get(p.parameters) ?? 0) + 1);
      if (p.quantization !== undefined) e.quantizations.add(p.quantization);
    }
  }
  const models: ModelStats[] = [...byModel].map(([id, e]) => ({
    id,
    servers: e.servers,
    measured: e.measured,
    tokensPerSecond: e.tokensPerSecond,
    // The value most servers gave; on a tie, the smaller.
    parameters: [...e.parameters].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null,
    quantizations: [...e.quantizations].sort(),
  }));
  models.sort((a, b) => b.servers - a.servers || b.tokensPerSecond - a.tokensPerSecond || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { takenAt, ...total, models };
}

/**
 * Takes the figures from every enabled server and its usage, and keeps them
 * for ttlMs: the page is public, and each taking reads the whole fleet.
 * Callers at the same time share one taking. If taking them fails, the last
 * figures are served, when there are any.
 */
export class NetworkModels {
  private cached: { snapshot: NetworkModelsSnapshot; expires: number } | undefined;
  private taking: Promise<NetworkModelsSnapshot> | undefined;

  constructor(
    private readonly machines: MachineRepo,
    private readonly usage: UsageRepo,
    private readonly ttlMs: number,
    private readonly log: FastifyBaseLogger,
  ) {}

  snapshot(): Promise<NetworkModelsSnapshot> {
    if (this.cached && this.cached.expires > Date.now()) return Promise.resolve(this.cached.snapshot);
    this.taking ??= this.take()
      .then(
        (snapshot) => {
          this.cached = { snapshot, expires: Date.now() + this.ttlMs };
          return snapshot;
        },
        (err: unknown) => {
          if (!this.cached) throw err;
          this.log.error({ err }, 'could not take the network figures; serving the last ones');
          return this.cached.snapshot;
        },
      )
      .finally(() => {
        this.taking = undefined;
      });
    return this.taking;
  }

  private async take(): Promise<NetworkModelsSnapshot> {
    const now = Date.now();
    const to = dayPeriod(now);
    const from = dayPeriod(now - (CAPACITY_WINDOW_DAYS - 1) * DAY_MS);
    const running = (await this.machines.listEnabled()).filter((m) => runningModels(m).length > 0);
    const servers: { machine: Machine; speed: number | null }[] = [];
    for (let i = 0; i < running.length; i += CONCURRENCY) {
      const batch = running.slice(i, i + CONCURRENCY);
      const usage = await Promise.all(batch.map((m) => this.usage.machineBuckets(m.machineId, 'day', from, to)));
      batch.forEach((machine, j) => servers.push({ machine, speed: measuredSpeed(usage[j]!) }));
    }
    return buildSnapshot(servers, new Date(now).toISOString());
  }
}
