// Daily rollups for tests of earnings and payouts.

import type { UsageBucket } from '../../src/db/usage.js';

/** A machine's day: requests it served others over the network, which cost costMicros, and its owner's own, which earn nothing. */
export function usageDay(
  period: string,
  network: { requests: number; tokens: number; costMicros: number },
  own = { requests: 0, tokens: 0 },
): UsageBucket {
  return {
    period,
    requests: own.requests + network.requests,
    errors: 0,
    promptTokens: own.tokens + network.tokens,
    completionTokens: 0,
    totalTokens: own.tokens + network.tokens,
    durationMs: 0,
    nonBillableRequests: 0,
    nonBillablePromptTokens: 0,
    nonBillableCompletionTokens: 0,
    nonBillableTokens: 0,
    networkRequests: network.requests,
    networkTokens: network.tokens,
    costMicros: network.costMicros,
  };
}
