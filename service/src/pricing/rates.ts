// What requests cost: a price per million input (prompt) tokens and output
// (completion) tokens, by the size of the model that serves them. Each tier is
// priced a fixed percentage below the Claude model of its class, at
// Anthropic's standard API rates. n-dexed serves open models, not Claude:
// Anthropic's prices are the yardstick, nothing more.
//
// Amounts are whole millionths of a dollar ("micros"), so the discount and
// the examples are exact.

/** How far below Anthropic's price each tier is, in percent. */
export const DISCOUNT_PERCENT = 10;

/**
 * n-dexed's service fee, in percent of every amount paid for a request on the
 * network (the terms of service, /terms). The owner of the machine that
 * served the request gets the rest.
 */
export const NETWORK_FEE_PERCENT = 5;

/** A machine owner's share of an amount paid, in percent. */
export const OWNER_SHARE_PERCENT = 100 - NETWORK_FEE_PERCENT;

/** Anthropic's published prices, and the day they were checked there. */
export const ANTHROPIC_PRICING = {
  url: 'https://platform.claude.com/docs/en/about-claude/pricing',
  checked: '2026-12-12',
};

export interface Benchmark {
  model: string;
  /** Anthropic's price per million tokens, in micros. */
  input: number;
  output: number;
  /** What the price applies to, when Anthropic charges more beyond it. */
  note?: string;
}

export interface Tier {
  id: 'small' | 'medium' | 'large' | 'frontier';
  name: string;
  /** Which models are in it, by parameter count, as the model's maker publishes it. */
  size: string;
  /** Largest model in the tier, in billions of parameters; null for no limit. */
  maxBillionParams: number | null;
  benchmark: Benchmark;
  /** Our price per million tokens, in micros. */
  input: number;
  output: number;
}

const tier = (t: Omit<Tier, 'input' | 'output'>): Tier => ({
  ...t,
  input: discounted(t.benchmark.input),
  output: discounted(t.benchmark.output),
});

/** A price less DISCOUNT_PERCENT, exactly. */
export function discounted(micros: number): number {
  const cut = micros * (100 - DISCOUNT_PERCENT);
  if (cut % 100 !== 0) throw new Error(`${micros} micros less ${DISCOUNT_PERCENT}% is not a whole number of micros`);
  return cut / 100;
}

export const TIERS: Tier[] = [
  tier({
    id: 'small',
    name: 'Small',
    size: 'Up to 8B parameters',
    maxBillionParams: 8,
    benchmark: { model: 'Claude Haiku 5.5', input: 100_000, output: 500_000, note: 'for prompts up to 100,000 tokens' },
  }),
  tier({
    id: 'medium',
    name: 'Medium',
    size: 'Over 8B, up to 40B parameters',
    maxBillionParams: 40,
    benchmark: { model: 'Claude Sonnet 5.5', input: 2_000_000, output: 10_000_000 },
  }),
  tier({
    id: 'large',
    name: 'Large',
    size: 'Over 40B, up to 200B parameters',
    maxBillionParams: 200,
    benchmark: { model: 'Claude Opus 5.5', input: 4_000_000, output: 20_000_000 },
  }),
  tier({
    id: 'frontier',
    name: 'Frontier',
    size: 'Over 200B parameters',
    maxBillionParams: null,
    benchmark: { model: 'Claude Fable 5.2', input: 8_000_000, output: 40_000_000 },
  }),
];

/** The tier of a model with this many billion parameters. */
export function tierFor(billionParams: number): Tier {
  return TIERS.find((t) => t.maxBillionParams === null || billionParams <= t.maxBillionParams)!;
}

/** What a request costs, in micros: its tokens at the tier's prices per million. Not always whole. */
export function requestCost(t: Tier, inputTokens: number, outputTokens: number): number {
  return (inputTokens * t.input + outputTokens * t.output) / 1_000_000;
}

/** Micros as dollars: "$0.09", "$18.00", "$0.000405". At least cents; more places only when the amount has them. */
export function dollars(micros: number): string {
  if (!Number.isInteger(micros) || micros < 0) throw new Error(`not a whole, non-negative number of micros: ${micros}`);
  const whole = Math.floor(micros / 1_000_000);
  const fraction = String(micros % 1_000_000).padStart(6, '0').replace(/0+$/, '').padEnd(2, '0');
  return `$${whole.toLocaleString('en-US')}.${fraction}`;
}
