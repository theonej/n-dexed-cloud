// What machines earned: the tokens they served, by calendar month (UTC), at a
// price per token. Amounts are exact: a price is a decimal string, and sums
// are counted in whole fractions of a dollar with BigInt, never as floats.

import type { Machine, MachineStatus } from '../db/machines.js';
import { type UsageBucket, billablePart } from '../db/usage.js';

/** A price per token in US dollars, such as "0.0001". */
export class TokenPrice {
  private constructor(
    /** The price as written, without leading zeros: "0.0001". */
    readonly text: string,
    /** The price in units of 10^-scale dollars. */
    private readonly perToken: bigint,
    /** Decimal places of amounts: the price's own, and at least 2 (cents). */
    readonly scale: number,
  ) {}

  static readonly PATTERN = /^(\d{1,9})(?:\.(\d{1,12}))?$/;

  static parse(text: string): TokenPrice {
    const m = TokenPrice.PATTERN.exec(text);
    if (!m) throw new Error(`a price per token must be a decimal number of dollars such as 0.0001, got ${JSON.stringify(text)}`);
    const whole = BigInt(m[1]!).toString();
    const fraction = m[2] ?? '';
    const scale = Math.max(2, fraction.length);
    return new TokenPrice(fraction ? `${whole}.${fraction}` : whole, BigInt(whole + fraction.padEnd(scale, '0')), scale);
  }

  /** What this many tokens earn, in units of 10^-scale dollars. */
  units(tokens: number): bigint {
    return BigInt(tokens) * this.perToken;
  }

  /** An amount in units as dollars, with scale decimals: "1.2345". */
  format(units: bigint): string {
    const digits = units.toString().padStart(this.scale + 1, '0');
    return `${digits.slice(0, -this.scale)}.${digits.slice(-this.scale)}`;
  }
}

/** A calendar month, YYYY-MM. */
export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export function monthOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 7);
}

/** The month n months after (or, for negative n, before) a month. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return monthOf(Date.UTC(y, m - 1 + n, 1));
}

/** Every month from first to last, both included, oldest first. */
export function monthsBetween(first: string, last: string): string[] {
  const out: string[] = [];
  for (let m = first; m <= last; m = addMonths(m, 1)) out.push(m);
  return out;
}

interface Tokens {
  requests: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface MachineEarnings extends Tokens {
  machineId: string;
  name: string;
  status: MachineStatus;
  /** Dollars, as a decimal string. */
  earnings: string;
}

export interface MonthEarnings extends Tokens {
  month: string;
  /** The price the month's tokens were counted at. */
  pricePerToken: string;
  earnings: string;
  /** The machines that served requests in the month, and every other machine that existed then and is not deleted. Highest earnings first. */
  machines: MachineEarnings[];
}

export interface Earnings {
  object: 'earnings';
  currency: 'usd';
  /** The price per token now. */
  pricePerToken: string;
  from: string;
  to: string;
  totals: Tokens & { earnings: string };
  /** Every month of the range, oldest first. */
  months: MonthEarnings[];
}

const zero = (): Tokens => ({ requests: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0 });

function add(into: Tokens, b: Tokens) {
  into.requests += b.requests;
  into.promptTokens += b.promptTokens;
  into.completionTokens += b.completionTokens;
  into.totalTokens += b.totalTokens;
}

/**
 * Adds up each machine's daily usage into months and prices it. Every
 * billable token a machine served counts, prompt and completion alike.
 * Requests that are not billable (the playground's) earn nothing and are
 * left out of every figure here.
 */
export function buildEarnings(
  price: TokenPrice,
  from: string,
  to: string,
  machines: { machine: Pick<Machine, 'machineId' | 'name' | 'status' | 'createdAt'>; days: UsageBucket[] }[],
): Earnings {
  const totals = zero();
  let totalUnits = 0n;
  const months = monthsBetween(from, to).map((month): MonthEarnings => {
    const sum = zero();
    let units = 0n;
    const rows: (MachineEarnings & { units: bigint })[] = [];
    for (const { machine, days } of machines) {
      const t = zero();
      for (const d of days) if (d.period.startsWith(month)) add(t, billablePart(d));
      const existed = machine.status !== 'deleted' && machine.createdAt.slice(0, 7) <= month;
      if (t.requests === 0 && !existed) continue;
      const u = price.units(t.totalTokens);
      rows.push({ machineId: machine.machineId, name: machine.name, status: machine.status, ...t, earnings: price.format(u), units: u });
      add(sum, t);
      units += u;
    }
    rows.sort((a, b) => (a.units === b.units ? a.name.localeCompare(b.name) : a.units > b.units ? -1 : 1));
    add(totals, sum);
    totalUnits += units;
    return {
      month,
      pricePerToken: price.text,
      ...sum,
      earnings: price.format(units),
      machines: rows.map(({ units: _u, ...row }) => row),
    };
  });
  return {
    object: 'earnings',
    currency: 'usd',
    pricePerToken: price.text,
    from,
    to,
    totals: { ...totals, earnings: price.format(totalUnits) },
    months,
  };
}
