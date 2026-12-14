// The machines that take requests from other accounts: online, enabled, and
// with their owner's "Serve the network" switch on. Reading them means
// reading the whole fleet (MachineRepo.listEnabled), so each task keeps what
// it read for a few seconds. That copy is only a list of candidates: whether
// a machine is idle is settled by its lease, a conditional write, and the
// lease also checks the switch again.

import type { Machine, MachineRepo } from '../db/machines.js';
import { TIERS, type Tier } from '../pricing/rates.js';
import { type ModelSelector, type PricedModel, pricedModel, tierOfParameters } from './routing.js';

/** How long a task uses the list it read before reading it again. */
export const NETWORK_POOL_TTL_MS = 3_000;

export interface NetworkCandidate {
  machine: Machine;
  model: PricedModel;
}

/** What the network serves now: for error messages and GET /v1/models. */
export interface NetworkOffer {
  /** Model ids with a published parameter count, and how many machines serve each. */
  models: { id: string; machines: number; tier: Tier; created: number }[];
  /** The sizes some machine serves, smallest first. */
  tiers: Tier[];
}

export class NetworkPool {
  private cached: { at: number; machines: Machine[] } | null = null;
  private loading: Promise<Machine[]> | null = null;

  constructor(
    private readonly repo: MachineRepo,
    private readonly ttlMs = NETWORK_POOL_TTL_MS,
  ) {}

  /** The network's machines, read again when the copy is older than maxAgeMs. */
  async machines(maxAgeMs = this.ttlMs): Promise<Machine[]> {
    if (this.cached && Date.now() - this.cached.at <= maxAgeMs) return this.cached.machines;
    this.loading ??= (async () => {
      try {
        const all = await this.repo.listEnabled();
        const machines = all.filter((m) => m.serveNetwork === true && m.status === 'online');
        this.cached = { at: Date.now(), machines };
        return machines;
      } finally {
        this.loading = null;
      }
    })();
    return this.loading;
  }

  /**
   * The machines that can answer a request of the consumer's: not their
   * own, and with a model that matches and has a parameter count to price
   * it by.
   */
  async candidates(consumerAccountId: string, s: ModelSelector, maxAgeMs?: number): Promise<NetworkCandidate[]> {
    const out: NetworkCandidate[] = [];
    for (const machine of await this.machines(maxAgeMs)) {
      if (machine.accountId === consumerAccountId) continue;
      const model = pricedModel(machine, s);
      if (model) out.push({ machine, model });
    }
    return out;
  }

  /** What the network serves now, leaving out the consumer's own machines. */
  async offer(consumerAccountId: string): Promise<NetworkOffer> {
    const byModel = new Map<string, NetworkOffer['models'][number]>();
    for (const m of await this.machines()) {
      if (m.accountId === consumerAccountId) continue;
      for (const p of m.publishedModels ?? []) {
        if (p.parameters === undefined || !m.models.includes(p.id)) continue;
        const created = Math.floor(Date.parse(m.createdAt) / 1000);
        const entry = byModel.get(p.id) ?? { id: p.id, machines: 0, tier: tierOfParameters(p.parameters), created };
        entry.machines++;
        entry.created = Math.min(entry.created, created);
        byModel.set(p.id, entry);
      }
    }
    const models = [...byModel.values()].sort((a, b) => a.id.localeCompare(b.id));
    const served = new Set(models.map((m) => m.tier.id));
    return { models, tiers: TIERS.filter((t) => served.has(t.id)) };
  }

  /** Forgets the copy, so the next read is fresh (tests, and a machine's switch changing in this task). */
  invalidate() {
    this.cached = null;
  }
}
