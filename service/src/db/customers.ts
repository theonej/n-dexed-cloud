// Private AI customers: companies that run the n-dexed router on their own
// network (`n-dexed router`, in the n-dexed repository). Each has one license
// key, "ndr_…", which its routers use to report how many machines are
// enrolled, hourly and after a change, and to download n-dexed for those
// machines. n-dexed's admins (config.adminEmails) create customers, hand out
// and replace their keys, and suspend them.
//
// A customer can run several routers, one per office, say. Its machine count
// is the sum of its routers' latest reports, counting the routers that
// reported in the last ROUTER_FRESH_MS: a router that was switched off for
// good stops counting a day later. Each day keeps its peak, for billing.

import { randomBytes } from 'node:crypto';
import { GetCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { conflict } from '../errors.js';
import { dayPeriod, newId, nowIso, sha256Hex } from '../util.js';
import { type Db, batchDelete, isConditionFailed, isTransactionConditionFailed, queryAll } from './client.js';
import { CUSTOMERS_PARTITION, GSI1, key, pk } from './table.js';

/** License keys look like "ndr_" followed by 43 base64url characters (256 bits). */
export const LICENSE_KEY_PREFIX = 'ndr_';
/** A router counts toward its customer's machines while its last report is this recent. */
export const ROUTER_FRESH_MS = 24 * 3600_000;
/** Routers one customer can report from; more are refused, so one key cannot fill the table. */
export const MAX_ROUTERS_PER_CUSTOMER = 100;

export type CustomerStatus = 'active' | 'suspended';

export interface Customer {
  customerId: string;
  name: string;
  contactEmail?: string | undefined;
  notes?: string | undefined;
  /** A suspended customer's key is refused: its routers can neither report nor download. */
  status: CustomerStatus;
  /** The first characters of the license key, to recognise it. */
  licensePrefix: string;
  /** SHA-256 of the license key: its LICENSE item's key. */
  licenseHash: string;
  /** Machines enrolled in the routers that counted at the last report, and how many routers those were. */
  machines: number;
  routers: number;
  lastReportAt?: string | undefined;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerRouter {
  routerId: string;
  machines: number;
  /** The router's n-dexed version, from its User-Agent, when it sent one. */
  version?: string | undefined;
  firstReportAt: string;
  lastReportAt: string;
}

/** The most machines a customer reported on a day (UTC). */
export interface CustomerDay {
  date: string;
  machines: number;
}

export interface CustomerInput {
  name: string;
  contactEmail?: string | undefined;
  notes?: string | undefined;
}

export interface CustomerChanges {
  name?: string | undefined;
  /** null removes it. */
  contactEmail?: string | null | undefined;
  notes?: string | null | undefined;
  status?: CustomerStatus | undefined;
}

/** True when a report at this time still counts. */
export function counts(lastReportAt: string | undefined, now = Date.now()): boolean {
  return lastReportAt !== undefined && now - Date.parse(lastReportAt) < ROUTER_FRESH_MS;
}

function newLicenseKey(): { secret: string; hash: string; prefix: string } {
  const secret = LICENSE_KEY_PREFIX + randomBytes(32).toString('base64url');
  return { secret, hash: sha256Hex(secret), prefix: secret.slice(0, 12) };
}

/**
 * License keys are stored by their SHA-256, like API keys: the key itself is
 * shown once, when it is made.
 */
export class CustomerRepo {
  constructor(private readonly db: Db) {}

  async create(input: CustomerInput): Promise<{ customer: Customer; licenseKey: string }> {
    const now = nowIso();
    const license = newLicenseKey();
    const customer: Customer = {
      customerId: newId('cust'),
      name: input.name,
      ...(input.contactEmail ? { contactEmail: input.contactEmail } : {}),
      ...(input.notes ? { notes: input.notes } : {}),
      status: 'active',
      licensePrefix: license.prefix,
      licenseHash: license.hash,
      machines: 0,
      routers: 0,
      createdAt: now,
      updatedAt: now,
    };
    await this.db.doc.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: this.db.table,
              Item: {
                ...key.customer(customer.customerId),
                GSI1PK: CUSTOMERS_PARTITION,
                GSI1SK: `CUSTOMER#${now}#${customer.customerId}`,
                type: 'customer',
                ...customer,
              },
              ConditionExpression: 'attribute_not_exists(PK)',
            },
          },
          {
            Put: {
              TableName: this.db.table,
              Item: { ...key.license(license.hash), type: 'license', customerId: customer.customerId },
              ConditionExpression: 'attribute_not_exists(PK)',
            },
          },
        ],
      }),
    );
    return { customer, licenseKey: license.secret };
  }

  async get(customerId: string): Promise<Customer | null> {
    const out = await this.db.doc.send(
      new GetCommand({ TableName: this.db.table, Key: key.customer(customerId), ConsistentRead: true }),
    );
    return out.Item ? toCustomer(out.Item) : null;
  }

  /** Every customer, oldest first. */
  async list(): Promise<Customer[]> {
    const items = await queryAll<Record<string, unknown>>(this.db, {
      IndexName: GSI1,
      KeyConditionExpression: 'GSI1PK = :pk AND begins_with(GSI1SK, :prefix)',
      ExpressionAttributeValues: { ':pk': CUSTOMERS_PARTITION, ':prefix': 'CUSTOMER#' },
    });
    return items.map(toCustomer);
  }

  /** The customer whose license key this is, suspended or not. */
  async findByLicense(secret: string): Promise<Customer | null> {
    const hash = sha256Hex(secret);
    const out = await this.db.doc.send(new GetCommand({ TableName: this.db.table, Key: key.license(hash) }));
    const customerId = out.Item?.customerId;
    if (typeof customerId !== 'string') return null;
    const customer = await this.get(customerId);
    // A key replaced a moment ago may still have its item, until the replacement commits.
    return customer && customer.licenseHash === hash ? customer : null;
  }

  /** Changes what is given. Returns null when there is no such customer. */
  async update(customerId: string, changes: CustomerChanges): Promise<Customer | null> {
    const set = ['updatedAt = :now'];
    const remove: string[] = [];
    const names: Record<string, string> = {};
    const values: Record<string, unknown> = { ':now': nowIso() };
    const field = (name: keyof CustomerChanges, value: unknown) => {
      if (value === undefined) return;
      names[`#${name}`] = name;
      if (value === null || value === '') remove.push(`#${name}`);
      else {
        set.push(`#${name} = :${name}`);
        values[`:${name}`] = value;
      }
    };
    field('name', changes.name);
    field('contactEmail', changes.contactEmail);
    field('notes', changes.notes);
    field('status', changes.status);
    try {
      const out = await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.customer(customerId),
          UpdateExpression: `SET ${set.join(', ')}${remove.length ? ` REMOVE ${remove.join(', ')}` : ''}`,
          ConditionExpression: 'attribute_exists(PK)',
          ...(Object.keys(names).length ? { ExpressionAttributeNames: names } : {}),
          ExpressionAttributeValues: values,
          ReturnValues: 'ALL_NEW',
        }),
      );
      return out.Attributes ? toCustomer(out.Attributes) : null;
    } catch (err) {
      if (isConditionFailed(err)) return null;
      throw err;
    }
  }

  /**
   * Replaces the customer's license key: the old one stops working at once,
   * and its routers need the new one. Returns null when there is no such
   * customer.
   */
  async replaceLicense(customerId: string): Promise<{ customer: Customer; licenseKey: string } | null> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await this.get(customerId);
      if (!current) return null;
      const license = newLicenseKey();
      const now = nowIso();
      try {
        await this.db.doc.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Update: {
                  TableName: this.db.table,
                  Key: key.customer(customerId),
                  UpdateExpression: 'SET licenseHash = :new, licensePrefix = :prefix, updatedAt = :now',
                  ConditionExpression: 'licenseHash = :old',
                  ExpressionAttributeValues: { ':new': license.hash, ':prefix': license.prefix, ':now': now, ':old': current.licenseHash },
                },
              },
              { Delete: { TableName: this.db.table, Key: key.license(current.licenseHash) } },
              {
                Put: {
                  TableName: this.db.table,
                  Item: { ...key.license(license.hash), type: 'license', customerId },
                  ConditionExpression: 'attribute_not_exists(PK)',
                },
              },
            ],
          }),
        );
      } catch (err) {
        // Replaced by someone else in the meantime: start from theirs.
        if (isTransactionConditionFailed(err)) continue;
        throw err;
      }
      return {
        customer: { ...current, licenseHash: license.hash, licensePrefix: license.prefix, updatedAt: now },
        licenseKey: license.secret,
      };
    }
    throw conflict('the license key is being replaced by someone else; try again', 'concurrent_update');
  }

  /** Deletes the customer, its license key, routers and history. Returns false when there was no such customer. */
  async delete(customerId: string): Promise<boolean> {
    const customer = await this.get(customerId);
    if (!customer) return false;
    const items = await queryAll<{ PK: string; SK: string }>(this.db, {
      KeyConditionExpression: 'PK = :pk',
      ExpressionAttributeValues: { ':pk': pk.customer(customerId) },
      ProjectionExpression: 'PK, SK',
    });
    // The key first, so nothing reports into a customer that is half gone.
    await batchDelete(this.db, [key.license(customer.licenseHash)]);
    await batchDelete(this.db, items.map((i) => ({ PK: i.PK, SK: i.SK })));
    return true;
  }

  async routers(customerId: string): Promise<CustomerRouter[]> {
    const items = await queryAll<Record<string, unknown>>(this.db, {
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
      ExpressionAttributeValues: { ':pk': pk.customer(customerId), ':prefix': 'ROUTER#' },
      ConsistentRead: true,
    });
    return items.map(toRouter);
  }

  /** The peak of each day from `from` (yyyy-mm-dd) on, oldest first. Days without reports are left out. */
  async days(customerId: string, from: string): Promise<CustomerDay[]> {
    const items = await queryAll<Record<string, unknown>>(this.db, {
      KeyConditionExpression: 'PK = :pk AND SK BETWEEN :from AND :to',
      ExpressionAttributeValues: { ':pk': pk.customer(customerId), ':from': `REPORT#D#${from}`, ':to': 'REPORT#D#~' },
    });
    return items.map((i) => ({ date: (i.SK as string).slice('REPORT#D#'.length), machines: Number(i.machines) || 0 }));
  }

  /**
   * Records a router's report, then the customer's new total and the day's
   * peak. Two routers reporting at the same moment can each miss the other's
   * report in the total; the next report, within the hour, puts it right.
   */
  async report(
    customer: Customer,
    report: { routerId: string; machines: number; version?: string | undefined },
    now = Date.now(),
  ): Promise<{ machines: number; routers: number }> {
    const at = nowIso(now);
    const routerKey = key.customerRouter(customer.customerId, report.routerId);
    const known = await this.db.doc.send(new GetCommand({ TableName: this.db.table, Key: routerKey, ConsistentRead: true }));
    if (!known.Item) {
      const out = await this.db.doc.send(
        new QueryCommand({
          TableName: this.db.table,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
          ExpressionAttributeValues: { ':pk': pk.customer(customer.customerId), ':prefix': 'ROUTER#' },
          Select: 'COUNT',
          ConsistentRead: true,
        }),
      );
      if ((out.Count ?? 0) >= MAX_ROUTERS_PER_CUSTOMER) {
        throw conflict(
          `this license key has reported from ${MAX_ROUTERS_PER_CUSTOMER} routers, the most it can: ask n-dexed to remove old ones`,
          'router_limit',
        );
      }
    }
    await this.db.doc.send(
      new UpdateCommand({
        TableName: this.db.table,
        Key: routerKey,
        UpdateExpression:
          'SET #type = :type, routerId = :id, machines = :machines, lastReportAt = :at, firstReportAt = if_not_exists(firstReportAt, :at)' +
          (report.version ? ', #version = :version' : ''),
        ExpressionAttributeNames: { '#type': 'type', ...(report.version ? { '#version': 'version' } : {}) },
        ExpressionAttributeValues: {
          ':type': 'customerRouter',
          ':id': report.routerId,
          ':machines': report.machines,
          ':at': at,
          ...(report.version ? { ':version': report.version } : {}),
        },
      }),
    );

    const fresh = (await this.routers(customer.customerId)).filter((r) => counts(r.lastReportAt, now));
    const total = { machines: fresh.reduce((sum, r) => sum + r.machines, 0), routers: fresh.length };
    try {
      await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.customer(customer.customerId),
          UpdateExpression: 'SET machines = :machines, routers = :routers, lastReportAt = :at',
          ConditionExpression: 'attribute_exists(PK)',
          ExpressionAttributeValues: { ':machines': total.machines, ':routers': total.routers, ':at': at },
        }),
      );
    } catch (err) {
      // Deleted in the meantime: nothing to count it toward.
      if (isConditionFailed(err)) return total;
      throw err;
    }
    try {
      await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.customerDay(customer.customerId, dayPeriod(now)),
          UpdateExpression: 'SET machines = :machines, #type = :type',
          ConditionExpression: 'attribute_not_exists(machines) OR machines < :machines',
          ExpressionAttributeNames: { '#type': 'type' },
          ExpressionAttributeValues: { ':machines': total.machines, ':type': 'customerDay' },
        }),
      );
    } catch (err) {
      // The day has seen as many before.
      if (!isConditionFailed(err)) throw err;
    }
    return total;
  }
}

function toCustomer(item: Record<string, unknown>): Customer {
  return {
    customerId: item.customerId as string,
    name: item.name as string,
    contactEmail: typeof item.contactEmail === 'string' ? item.contactEmail : undefined,
    notes: typeof item.notes === 'string' ? item.notes : undefined,
    status: item.status === 'suspended' ? 'suspended' : 'active',
    licensePrefix: item.licensePrefix as string,
    licenseHash: item.licenseHash as string,
    machines: Number(item.machines) || 0,
    routers: Number(item.routers) || 0,
    lastReportAt: typeof item.lastReportAt === 'string' ? item.lastReportAt : undefined,
    createdAt: item.createdAt as string,
    updatedAt: item.updatedAt as string,
  };
}

function toRouter(item: Record<string, unknown>): CustomerRouter {
  return {
    routerId: item.routerId as string,
    machines: Number(item.machines) || 0,
    version: typeof item.version === 'string' ? item.version : undefined,
    firstReportAt: item.firstReportAt as string,
    lastReportAt: item.lastReportAt as string,
  };
}
