import { GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { nowIso } from '../util.js';
import { type Db, batchDelete, batchGet, isConditionFailed, queryAll, scanAll } from './client.js';
import { GSI1, GSI2, HEALTH_PARTITION, key, pk } from './table.js';
import { buildUpdate, withCondition } from './update.js';

export type MachineStatus = 'pending' | 'online' | 'offline' | 'deleted';
export type MachineAuthType = 'bearer' | 'mtls';

/** The non-secret half of a machine's credentials. Secrets live in encryptedSecret. */
export interface MachineAuth {
  type: MachineAuthType;
  /** PEM authority that signed the machine's server certificate. Absent: public CAs are trusted. */
  caCert?: string;
  /** PEM client certificate presented to the machine (mtls only). */
  clientCert?: string;
}

/**
 * A model as the machine itself describes it (PUT /v1/machines/{id}/models).
 * Nothing here is verified: requests are routed by Machine.models, what the
 * control plane finds on the machine.
 */
export interface PublishedModel {
  id: string;
  /** Parameter count, as the machine counts it from the model file. */
  parameters?: number;
  contextLength?: number;
  /** Main weight type, such as Q4_K_M or F16. */
  quantization?: string;
}

/** A router between a machine and the internet, as `n-dexed install` found it. */
export interface MachineRouter {
  name?: string;
  vendor?: string;
  address: string;
  adminUrl?: string;
  internetAddress?: string;
  methods?: string[];
  forwarding: 'automatic' | 'manual' | 'unsupported';
  forwardTo: { address: string; port: number };
  externalPort: number;
  steps?: string[];
  note?: string;
}

/**
 * What the machine reported about its network when it registered: enough
 * to say how to set up port forwarding on its router. Unverified.
 */
export interface MachineNetwork {
  situation: 'behind_router' | 'public_address' | 'double_nat' | 'carrier_nat' | 'vpn';
  localAddress: string;
  port: number;
  externalPort: number;
  publicAddress?: string;
  routers: MachineRouter[];
  explanation?: string[];
  reportedAt: string;
}

/** Decrypted form of Machine.encryptedSecret. */
export interface MachineSecret {
  apiKey?: string;
  clientKey?: string;
}

export interface Machine {
  machineId: string;
  accountId: string;
  name: string;
  /** Origin of the machine's n-dexed server, "https://host:port". */
  endpoint: string;
  auth: MachineAuth;
  /** KMS (or local) ciphertext of a MachineSecret. Removed when the machine is deleted. */
  encryptedSecret?: string;
  /** Bumped whenever endpoint or credentials change; cached connections are keyed by it. */
  credentialVersion: number;

  status: MachineStatus;
  /** Owner's switch: a disabled machine receives no requests and no health checks. */
  enabled: boolean;
  /**
   * Owner's switch, off unless turned on: the machine also takes requests
   * from other accounts on the network, which pay for them, while it is idle.
   */
  serveNetwork?: boolean;
  /** Models the machine reported at its last successful health check. */
  models: string[];
  /** The models the machine last published, replaced as a whole each time. */
  publishedModels?: PublishedModel[];
  modelsPublishedAt?: string;
  lastCheckedAt?: string;
  lastOnlineAt?: string;
  lastError?: string;
  /**
   * The last failure was a connection that could not be made at all (refused,
   * or nothing answered), as when no port forwarding leads to the machine.
   */
  lastErrorNoConnection?: boolean;
  consecutiveFailures: number;
  network?: MachineNetwork;

  /** Set while a request holds the machine. See acquireLease. */
  leaseId?: string;
  leaseExpiresAt?: number;
  lastLeasedAt?: number;

  totalRequests: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;
  /** Of the totals, the requests and tokens that are not billable: playground requests. */
  totalNonBillableRequests: number;
  totalNonBillableTokens: number;
  lastUsedAt?: string;

  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
}

const MACHINE_ATTRS = [
  'machineId', 'accountId', 'name', 'endpoint', 'auth', 'encryptedSecret', 'credentialVersion', 'status', 'enabled', 'serveNetwork',
  'models', 'publishedModels', 'modelsPublishedAt', 'lastCheckedAt', 'lastOnlineAt', 'lastError',
  'lastErrorNoConnection', 'consecutiveFailures', 'network', 'leaseId', 'leaseExpiresAt',
  'lastLeasedAt', 'totalRequests', 'totalPromptTokens', 'totalCompletionTokens', 'totalTokens', 'lastUsedAt',
  'totalNonBillableRequests', 'totalNonBillableTokens',
  'createdAt', 'updatedAt', 'deletedAt',
] as const;

export function isLeased(m: Pick<Machine, 'leaseExpiresAt'>, now = Date.now()): boolean {
  return m.leaseExpiresAt !== undefined && m.leaseExpiresAt > now;
}

export class MachineRepo {
  constructor(private readonly db: Db) {}

  async create(m: Machine): Promise<void> {
    await this.db.doc.send(
      new PutCommand({
        TableName: this.db.table,
        Item: {
          ...key.machine(m.machineId),
          GSI1PK: pk.account(m.accountId),
          GSI1SK: `MACHINE#${m.machineId}`,
          ...(m.enabled ? { GSI2PK: HEALTH_PARTITION, GSI2SK: nowIso() } : {}),
          type: 'machine',
          ...m,
        },
        ConditionExpression: 'attribute_not_exists(PK)',
      }),
    );
  }

  async get(machineId: string): Promise<Machine | null> {
    const out = await this.db.doc.send(
      new GetCommand({ TableName: this.db.table, Key: key.machine(machineId), ConsistentRead: true }),
    );
    return out.Item ? toMachine(out.Item) : null;
  }

  /** The account's machine, or null if it does not exist, belongs to someone else or was deleted. */
  async getOwned(accountId: string, machineId: string): Promise<Machine | null> {
    const m = await this.get(machineId);
    return m && m.accountId === accountId && m.status !== 'deleted' ? m : null;
  }

  /** The account's machines, from GSI1 (eventually consistent). */
  async listForAccount(accountId: string, opts: { includeDeleted?: boolean } = {}): Promise<Machine[]> {
    const items = await queryAll<Record<string, unknown>>(this.db, {
      IndexName: GSI1,
      KeyConditionExpression: 'GSI1PK = :pk AND begins_with(GSI1SK, :prefix)',
      ExpressionAttributeValues: { ':pk': pk.account(accountId), ':prefix': 'MACHINE#' },
    });
    const machines = items.map(toMachine);
    return opts.includeDeleted ? machines : machines.filter((m) => m.status !== 'deleted');
  }

  /**
   * Every machine of every account, removed ones included: a scan of GSI1,
   * which holds only machines and API keys (eventually consistent). For the
   * admin page; it reads the whole fleet.
   */
  async listAll(): Promise<Machine[]> {
    const items = await scanAll<Record<string, unknown>>(this.db, {
      IndexName: GSI1,
      FilterExpression: 'begins_with(GSI1SK, :prefix)',
      ExpressionAttributeValues: { ':prefix': 'MACHINE#' },
    });
    return items.map(toMachine);
  }

  /**
   * Every enabled machine of every account: GSI2 (sparse, keys only) has
   * exactly those, then the items themselves. For network-wide figures; it
   * reads the whole fleet, so callers cache what they make of it.
   */
  async listEnabled(): Promise<Machine[]> {
    const keys = await queryAll<{ PK: string; SK: string }>(this.db, {
      IndexName: GSI2,
      KeyConditionExpression: 'GSI2PK = :pk',
      ExpressionAttributeValues: { ':pk': HEALTH_PARTITION },
    });
    const items = await batchGet<Record<string, unknown>>(this.db, keys.map((k) => ({ PK: k.PK, SK: k.SK })));
    return items.map(toMachine).filter((m) => m.enabled && m.status !== 'deleted');
  }

  /**
   * Updates an account's machine. Returns null if the machine is not the
   * account's or was deleted.
   */
  async update(
    accountId: string,
    machineId: string,
    change: { set?: Partial<Machine> & Record<string, unknown>; add?: Record<string, number>; remove?: string[] },
  ): Promise<Machine | null> {
    const parts = buildUpdate({ set: { ...change.set, updatedAt: nowIso() }, add: change.add, remove: change.remove });
    try {
      const out = await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.machine(machineId),
          ...withCondition(parts, 'accountId = :acct AND #st <> :deleted', { '#st': 'status' }, {
            ':acct': accountId,
            ':deleted': 'deleted',
          }),
          ReturnValues: 'ALL_NEW',
        }),
      );
      return toMachine(out.Attributes!);
    } catch (err) {
      if (isConditionFailed(err)) return null;
      throw err;
    }
  }

  /** Turns routing and health checks on or off. */
  setEnabled(accountId: string, machineId: string, enabled: boolean, extra: Partial<Machine> = {}, remove: string[] = []) {
    return enabled
      ? this.update(accountId, machineId, { set: { ...extra, enabled, GSI2PK: HEALTH_PARTITION, GSI2SK: nowIso() }, remove })
      : this.update(accountId, machineId, { set: { ...extra, enabled }, remove: [...remove, 'GSI2PK', 'GSI2SK'] });
  }

  /**
   * Marks a machine deleted. Its usage history stays, so it can still be
   * reported; its credentials are erased. A request in flight finishes.
   */
  async softDelete(accountId: string, machineId: string): Promise<boolean> {
    const now = nowIso();
    const m = await this.update(accountId, machineId, {
      set: { status: 'deleted', enabled: false, deletedAt: now },
      remove: ['GSI2PK', 'GSI2SK', 'encryptedSecret'],
    });
    return m !== null;
  }

  // ---- leases: one request at a time per machine ----

  /**
   * Claims an idle, online machine for one request. The condition makes this
   * safe across every task of the service: of any number of concurrent
   * callers, at most one gets the machine. Returns null if it is taken.
   * A paused machine is refused unless evenIfPaused (the playground, where
   * its owner picks it). For a request from another account (network), the
   * machine must also serve the network.
   */
  async acquireLease(
    machineId: string,
    leaseId: string,
    ttlMs: number,
    now = Date.now(),
    opts: { evenIfPaused?: boolean; network?: boolean } = {},
  ): Promise<Machine | null> {
    const needsTrue = !opts.evenIfPaused || opts.network;
    try {
      const out = await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.machine(machineId),
          UpdateExpression: 'SET leaseId = :lid, leaseExpiresAt = :exp, lastLeasedAt = :now',
          ConditionExpression:
            '#st = :online' +
            (opts.evenIfPaused ? '' : ' AND enabled = :true') +
            (opts.network ? ' AND serveNetwork = :true' : '') +
            ' AND (attribute_not_exists(leaseExpiresAt) OR leaseExpiresAt < :now)',
          ExpressionAttributeNames: { '#st': 'status' },
          ExpressionAttributeValues: {
            ':lid': leaseId,
            ':exp': now + ttlMs,
            ':now': now,
            ':online': 'online',
            ...(needsTrue ? { ':true': true } : {}),
          },
          ReturnValues: 'ALL_NEW',
        }),
      );
      return toMachine(out.Attributes!);
    } catch (err) {
      if (isConditionFailed(err)) return null;
      throw err;
    }
  }

  /** Extends a lease this caller holds. Returns false if the lease was lost. */
  async renewLease(machineId: string, leaseId: string, ttlMs: number): Promise<boolean> {
    try {
      await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.machine(machineId),
          UpdateExpression: 'SET leaseExpiresAt = :exp',
          ConditionExpression: 'leaseId = :lid',
          ExpressionAttributeValues: { ':lid': leaseId, ':exp': Date.now() + ttlMs },
        }),
      );
      return true;
    } catch (err) {
      if (isConditionFailed(err)) return false;
      throw err;
    }
  }

  async releaseLease(machineId: string, leaseId: string): Promise<boolean> {
    try {
      await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.machine(machineId),
          UpdateExpression: 'REMOVE leaseId, leaseExpiresAt',
          ConditionExpression: 'leaseId = :lid',
          ExpressionAttributeValues: { ':lid': leaseId },
        }),
      );
      return true;
    } catch (err) {
      if (isConditionFailed(err)) return false;
      throw err;
    }
  }

  // ---- health ----

  /** Machines whose health check is due, oldest first. */
  async listDueForHealthCheck(now: string, limit: number): Promise<{ machineId: string; due: string }[]> {
    const out = await this.db.doc.send(
      new QueryCommand({
        TableName: this.db.table,
        IndexName: GSI2,
        KeyConditionExpression: 'GSI2PK = :pk AND GSI2SK <= :now',
        ExpressionAttributeValues: { ':pk': HEALTH_PARTITION, ':now': now },
        Limit: limit,
      }),
    );
    return (out.Items ?? []).map((i) => ({ machineId: (i.PK as string).slice('MACHINE#'.length), due: i.GSI2SK as string }));
  }

  /**
   * Claims a due health check by moving its due time forward, so that only
   * one task of the service runs it. Returns the machine, or null if another
   * task got there first.
   */
  async claimHealthCheck(machineId: string, seenDue: string, nextDue: string): Promise<Machine | null> {
    try {
      const out = await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.machine(machineId),
          UpdateExpression: 'SET GSI2SK = :next',
          ConditionExpression: 'GSI2PK = :pk AND GSI2SK = :seen',
          ExpressionAttributeValues: { ':pk': HEALTH_PARTITION, ':seen': seenDue, ':next': nextDue },
          ReturnValues: 'ALL_NEW',
        }),
      );
      return toMachine(out.Attributes!);
    } catch (err) {
      if (isConditionFailed(err)) return null;
      throw err;
    }
  }

  /**
   * Records a health result, unless the machine's credentials changed since
   * the check started (that result would describe the old configuration).
   * nextDue reschedules the next check when the machine is enabled.
   */
  async recordHealth(
    machine: Machine,
    result: { status: 'online' | 'offline'; models?: string[]; error?: string; noConnection?: boolean; nextDue?: string },
  ): Promise<Machine | null> {
    const now = nowIso();
    const set: Record<string, unknown> = { status: result.status, lastCheckedAt: now };
    const remove: string[] = [];
    let add: Record<string, number> | undefined;
    if (result.error) {
      // A failed check. The status may still be online, within the failure threshold.
      set.lastError = result.error;
      if (result.noConnection) set.lastErrorNoConnection = true;
      else remove.push('lastErrorNoConnection');
      add = { consecutiveFailures: 1 };
    } else {
      set.lastOnlineAt = now;
      set.consecutiveFailures = 0;
      if (result.models) set.models = result.models;
      remove.push('lastError', 'lastErrorNoConnection');
    }
    const condition = '#st <> :deleted AND credentialVersion = :cv';
    // Without GSI2PK (a disabled machine) the sort key alone indexes nothing.
    if (result.nextDue) set.GSI2SK = result.nextDue;
    try {
      const out = await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.machine(machine.machineId),
          ...withCondition(buildUpdate({ set, add, remove }), condition, { '#st': 'status' }, {
            ':deleted': 'deleted',
            ':cv': machine.credentialVersion,
          }),
          ReturnValues: 'ALL_NEW',
        }),
      );
      return toMachine(out.Attributes!);
    } catch (err) {
      if (isConditionFailed(err)) return null;
      throw err;
    }
  }

  /**
   * Lifetime counters on the machine item; a request that is not billable is
   * also counted in the nonBillable ones. Skipped if the machine was removed
   * outright.
   */
  async addUsage(machineId: string, usage: { requests: number; promptTokens: number; completionTokens: number; billable: boolean }) {
    try {
      await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.machine(machineId),
          UpdateExpression:
            'SET lastUsedAt = :now ADD totalRequests :r, totalPromptTokens :p, totalCompletionTokens :c, totalTokens :t' +
            (usage.billable ? '' : ', totalNonBillableRequests :r, totalNonBillableTokens :t'),
          ConditionExpression: 'attribute_exists(PK)',
          ExpressionAttributeValues: {
            ':now': nowIso(),
            ':r': usage.requests,
            ':p': usage.promptTokens,
            ':c': usage.completionTokens,
            ':t': usage.promptTokens + usage.completionTokens,
          },
        }),
      );
    } catch (err) {
      if (!isConditionFailed(err)) throw err;
    }
  }

  /** Removes the machine and everything stored under it, usage included. */
  /**
   * The update that corrects a machine's lifetime token totals, for use in a
   * transaction. Fails its condition if the machine item no longer exists.
   */
  tokenCorrection(machineId: string, delta: { promptTokens: number; completionTokens: number }, billable: boolean) {
    return {
      TableName: this.db.table,
      Key: key.machine(machineId),
      UpdateExpression:
        'ADD totalPromptTokens :p, totalCompletionTokens :c, totalTokens :t' + (billable ? '' : ', totalNonBillableTokens :t'),
      ConditionExpression: 'attribute_exists(PK)',
      ExpressionAttributeValues: {
        ':p': delta.promptTokens,
        ':c': delta.completionTokens,
        ':t': delta.promptTokens + delta.completionTokens,
      },
    };
  }

  async purge(machineId: string): Promise<void> {
    const keys = await queryAll<{ PK: string; SK: string }>(this.db, {
      KeyConditionExpression: 'PK = :pk',
      ExpressionAttributeValues: { ':pk': pk.machine(machineId) },
      ProjectionExpression: 'PK, SK',
    });
    // Request records (REQ#<time>#<requestId>) each have a lookup item too.
    const lookups = keys.filter((k) => k.SK.startsWith('REQ#')).map((k) => key.request(k.SK.split('#')[2]!));
    await batchDelete(this.db, [...keys, ...lookups]);
  }
}

function toMachine(item: Record<string, unknown>): Machine {
  const m: Record<string, unknown> = {};
  for (const a of MACHINE_ATTRS) if (item[a] !== undefined) m[a] = item[a];
  m.models ??= [];
  m.consecutiveFailures ??= 0;
  for (const t of ['totalRequests', 'totalPromptTokens', 'totalCompletionTokens', 'totalTokens', 'totalNonBillableRequests', 'totalNonBillableTokens']) {
    m[t] ??= 0;
  }
  return m as unknown as Machine;
}
