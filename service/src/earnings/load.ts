// Reads the daily rollups of every machine an account has had, deleted ones
// included: what a machine earned before it was deleted stays earned.

import type { Machine, MachineRepo } from '../db/machines.js';
import type { UsageBucket, UsageRepo } from '../db/usage.js';

export interface MachineDays {
  machine: Machine;
  days: UsageBucket[];
}

/** Each of the account's machines with its days from first to last (YYYY-MM-DD, both included). */
export async function machineDays(
  repos: { machines: MachineRepo; usage: UsageRepo },
  accountId: string,
  first: string,
  last: string,
): Promise<MachineDays[]> {
  const machines = await repos.machines.listForAccount(accountId, { includeDeleted: true });
  const out: MachineDays[] = [];
  for (let i = 0; i < machines.length; i += 10) {
    const batch = machines.slice(i, i + 10);
    const days = await Promise.all(batch.map((m) => repos.usage.machineBuckets(m.machineId, 'day', first, last)));
    batch.forEach((machine, j) => out.push({ machine, days: days[j]! }));
  }
  return out;
}
