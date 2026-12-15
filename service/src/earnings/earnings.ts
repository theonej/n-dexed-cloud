// What machines earned: the owner's share (pricing/rates.ts) of what other
// accounts paid for the requests the machines served over the network, by
// calendar month (UTC). A machine's daily rollup holds those requests, their
// tokens and their cost (networkRequests, networkTokens, costMicros: see
// db/usage.ts); the owner's share of each day is worked out from it, rounded
// down to a whole micro. Months and totals add up those days, so every figure
// here agrees with the payout ledger (payouts/ledger.ts), which adds up the
// same days.
//
// Requests an account sends to its own machines, the playground's among
// them, cost nothing and earn nothing.

import type { Machine, MachineStatus } from '../db/machines.js';
import type { UsageBucket } from '../db/usage.js';
import { OWNER_SHARE_PERCENT } from '../pricing/rates.js';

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

/** The owner's share of an amount paid, in micros, rounded down to a whole micro. */
export function ownerShare(costMicros: number): number {
  return Math.floor((costMicros * OWNER_SHARE_PERCENT) / 100);
}

/** What one machine's day earned its owner, in micros. */
export function dayEarnings(d: Pick<UsageBucket, 'costMicros'>): number {
  return ownerShare(d.costMicros);
}

/** Micros as dollars with six decimals, exactly: "12.345678". */
export function microDollars(micros: number): string {
  if (!Number.isSafeInteger(micros) || micros < 0) throw new Error(`not a whole, non-negative number of micros: ${micros}`);
  return `${Math.floor(micros / 1_000_000)}.${String(micros % 1_000_000).padStart(6, '0')}`;
}

interface Counts {
  /** Requests the machines served for other accounts. */
  requests: number;
  /** Their prompt and completion tokens. */
  tokens: number;
  /** What the accounts that sent them paid, in micros. */
  chargedMicros: number;
  /** The owner's share of that, in micros. */
  earningsMicros: number;
}

export interface Amounts {
  requests: number;
  tokens: number;
  /** Dollars, six decimals. */
  charged: string;
  chargedMicros: number;
  earnings: string;
  earningsMicros: number;
}

export interface MachineEarnings extends Amounts {
  machineId: string;
  name: string;
  status: MachineStatus;
}

export interface MonthEarnings extends Amounts {
  month: string;
  /** The machines that served requests for others in the month, and every other machine that existed then and is not deleted. Highest earnings first. */
  machines: MachineEarnings[];
}

export interface Earnings {
  object: 'earnings';
  currency: 'usd';
  /** The owner's share of what is paid, in percent. */
  ownerSharePercent: number;
  from: string;
  to: string;
  totals: Amounts;
  /** Every month of the range, oldest first. */
  months: MonthEarnings[];
}

const zero = (): Counts => ({ requests: 0, tokens: 0, chargedMicros: 0, earningsMicros: 0 });

function add(into: Counts, b: Counts) {
  into.requests += b.requests;
  into.tokens += b.tokens;
  into.chargedMicros += b.chargedMicros;
  into.earningsMicros += b.earningsMicros;
}

function amounts(c: Counts): Amounts {
  return {
    requests: c.requests,
    tokens: c.tokens,
    charged: microDollars(c.chargedMicros),
    chargedMicros: c.chargedMicros,
    earnings: microDollars(c.earningsMicros),
    earningsMicros: c.earningsMicros,
  };
}

/** A day's network figures, and its owner's share. */
function served(d: UsageBucket): Counts {
  return { requests: d.networkRequests, tokens: d.networkTokens, chargedMicros: d.costMicros, earningsMicros: dayEarnings(d) };
}

/** Adds up each machine's days into months. */
export function buildEarnings(
  from: string,
  to: string,
  machines: { machine: Pick<Machine, 'machineId' | 'name' | 'status' | 'createdAt'>; days: UsageBucket[] }[],
): Earnings {
  const totals = zero();
  const months = monthsBetween(from, to).map((month): MonthEarnings => {
    const sum = zero();
    const rows: (MachineEarnings & { units: number })[] = [];
    for (const { machine, days } of machines) {
      const c = zero();
      for (const d of days) if (d.period.startsWith(month)) add(c, served(d));
      const existed = machine.status !== 'deleted' && machine.createdAt.slice(0, 7) <= month;
      if (c.requests === 0 && c.chargedMicros === 0 && !existed) continue;
      rows.push({ machineId: machine.machineId, name: machine.name, status: machine.status, ...amounts(c), units: c.earningsMicros });
      add(sum, c);
    }
    rows.sort((a, b) => b.units - a.units || a.name.localeCompare(b.name));
    add(totals, sum);
    return { month, ...amounts(sum), machines: rows.map(({ units: _u, ...row }) => row) };
  });
  return { object: 'earnings', currency: 'usd', ownerSharePercent: OWNER_SHARE_PERCENT, from, to, totals: amounts(totals), months };
}
