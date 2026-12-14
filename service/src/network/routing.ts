// What a request asks for in its `model` field, and which model of a machine
// answers it. A client names either an exact model id, as GET /v1/models
// lists them, or a size: small, medium, large or frontier, the tiers of the
// pricing page (pricing/rates.ts). A size is answered by any model of that
// size, judged by the parameter count its machine published.
//
// Only models a machine's last check found on it count, never what it merely
// published (PUT /v1/machines/{id}/models).

import type { Machine } from '../db/machines.js';
import { TIERS, type Tier, tierFor } from '../pricing/rates.js';

export type ModelSelector =
  /** No model named (or "auto"): any machine of the account. */
  | { kind: 'any' }
  | { kind: 'model'; id: string }
  | { kind: 'tier'; tier: Tier };

export function parseSelector(model: unknown): ModelSelector {
  if (typeof model !== 'string' || model === '' || model === 'auto') return { kind: 'any' };
  const tier = TIERS.find((t) => t.id === model.toLowerCase());
  return tier ? { kind: 'tier', tier } : { kind: 'model', id: model };
}

/** How a selector reads in a message: `"qwen2.5-7b"`, `a medium model`. */
export function describeSelector(s: ModelSelector): string {
  if (s.kind === 'model') return `"${s.id}"`;
  if (s.kind === 'tier') return `a ${s.tier.id} model`;
  return 'any model';
}

/** The model of a machine that answers a request. */
export interface ServedModel {
  /** Undefined only for a request that named no model, sent to a machine whose check found none. */
  id: string | undefined;
  /** As the machine published it, if it did. */
  parameters?: number;
}

/** The tier of a published parameter count. */
export function tierOfParameters(parameters: number): Tier {
  return tierFor(parameters / 1e9);
}

/** The model of m that answers for the selector, or null if none does. */
export function servedModel(m: Machine, s: ModelSelector): ServedModel | null {
  const parameters = (id: string) => m.publishedModels?.find((p) => p.id === id)?.parameters;
  switch (s.kind) {
    case 'any': {
      const id = m.models[0];
      return { id, ...(id !== undefined && parameters(id) !== undefined ? { parameters: parameters(id) } : {}) };
    }
    case 'model': {
      if (!m.models.includes(s.id)) return null;
      const p = parameters(s.id);
      return { id: s.id, ...(p !== undefined ? { parameters: p } : {}) };
    }
    case 'tier': {
      for (const id of m.models) {
        const p = parameters(id);
        if (p !== undefined && tierOfParameters(p).id === s.tier.id) return { id, parameters: p };
      }
      return null;
    }
  }
}

/** A model a machine serves for the network: named, and with a parameter count to price it by. */
export interface PricedModel {
  id: string;
  parameters: number;
  tier: Tier;
}

/** The model of m that answers for the selector on the network, or null: it must have a published parameter count. */
export function pricedModel(m: Machine, s: ModelSelector): PricedModel | null {
  if (s.kind === 'any') return null;
  const served = servedModel(m, s);
  if (!served?.id || served.parameters === undefined) return null;
  return { id: served.id, parameters: served.parameters, tier: tierOfParameters(served.parameters) };
}
