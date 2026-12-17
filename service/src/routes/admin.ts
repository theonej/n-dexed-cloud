// For the people who run the service: every machine enrolled in the network,
// whoever owns it; every account that has signed up; the emails sent; and the
// companies that run private AI with the n-dexed router, their license keys,
// and the machines their routers report (db/customers.ts). Only a session
// (never an API key) of an account whose verified address is one of
// ADMIN_EMAILS gets in; anyone else gets 403. /admin, /users, /emails and
// /customers are the pages for people. The emails page also sends the welcome
// email to every confirmed account (email/welcome.ts). The administrators' side of the
// conversations with accounts is in routes/conversations.ts.

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config.js';
import type { Account } from '../db/accounts.js';
import { type Customer, type CustomerRouter, counts } from '../db/customers.js';
import { EMAIL_LIST_MAX, EMAIL_LOG_DAYS } from '../db/emails.js';
import type {
  AdminEmailListView,
  AdminUserListView,
  CustomerRouterView,
  CustomerView,
  WelcomeEmailSendView,
  WelcomeEmailTestView,
  WelcomeEmailView,
} from '../docs/schemas.js';
import { WELCOME_SUBJECT } from '../email/messages.js';
import type { WelcomeStatus } from '../email/welcome.js';
import { forbidden, notFound, parse, unauthorized } from '../errors.js';
import { machineView } from '../machines/service.js';
import type { Services } from '../services.js';
import { dayPeriod } from '../util.js';

export const AdminMachinesQuery = z.object({
  includeRemoved: z.enum(['true', 'false']).default('false'),
});

export const AdminEmailsQuery = z.object({
  days: z.coerce.number().int().min(1).max(EMAIL_LOG_DAYS).default(30),
});

/** Longest name of a customer. (routes/account.ts imports this module, so its limits are not used here.) */
export const CUSTOMER_NAME_MAX_LENGTH = 200;
/** Longest contact address: the most an email address can be. */
export const CONTACT_EMAIL_MAX_LENGTH = 254;
/** Longest notes on a customer. */
export const NOTES_MAX_LENGTH = 1000;
/** Days of peaks a customer's details show. */
export const CUSTOMER_DAYS = 30;

const CustomerName = z.string().trim().min(1).max(CUSTOMER_NAME_MAX_LENGTH);
const ContactEmail = z.email().max(CONTACT_EMAIL_MAX_LENGTH);
const Notes = z.string().trim().max(NOTES_MAX_LENGTH);

// Request bodies. Exported for the API documentation (docs/openapi.ts).
export const CreateCustomerInput = z.object({
  name: CustomerName.describe('The company.'),
  contactEmail: ContactEmail.optional().describe('Who to write to about the license.'),
  notes: Notes.optional().describe('Anything other admins should know, such as the terms or who asked.'),
});
export const UpdateCustomerInput = z
  .object({
    name: CustomerName.optional(),
    contactEmail: ContactEmail.nullable().optional().describe('null removes it.'),
    notes: Notes.nullable().optional().describe('null removes them.'),
    status: z
      .enum(['active', 'suspended'])
      .optional()
      .describe("suspended refuses the license key: the customer's routers can no longer report or download n-dexed, until it is active again."),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'nothing to change' });

export function customerView(c: Customer, now = Date.now()): CustomerView {
  // When no router has reported for a day, none counts.
  const counted = counts(c.lastReportAt, now);
  return {
    id: c.customerId,
    object: 'customer',
    name: c.name,
    contactEmail: c.contactEmail ?? null,
    notes: c.notes ?? null,
    status: c.status,
    licensePrefix: c.licensePrefix,
    machines: counted ? c.machines : 0,
    routers: counted ? c.routers : 0,
    lastReportAt: c.lastReportAt ?? null,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

function routerView(r: CustomerRouter, now: number): CustomerRouterView {
  return {
    id: r.routerId,
    machines: r.machines,
    version: r.version ?? null,
    counted: counts(r.lastReportAt, now),
    firstReportAt: r.firstReportAt,
    lastReportAt: r.lastReportAt,
  };
}

const customerNotFound = () => notFound('no customer with this id');

/**
 * Whether the account administers the service. Its address must be verified,
 * so signing up with an administrator's address, unconfirmed, gives nothing.
 */
export function isAdmin(config: Pick<Config, 'adminEmails'>, account: Pick<Account, 'email' | 'emailVerifiedAt'>): boolean {
  return Boolean(account.emailVerifiedAt) && config.adminEmails.includes(account.email.toLowerCase());
}

/** The administrator making a request authenticated with a session; anyone else is refused. */
export function requireAdmin(config: Pick<Config, 'adminEmails'>, req: FastifyRequest): Account {
  const p = req.principal;
  if (p?.kind !== 'session') throw unauthorized();
  if (!isAdmin(config, p.account)) throw forbidden('only administrators of this service can do this', 'admin_only');
  return p.account;
}

export function adminRoutes(app: FastifyInstance, s: Services) {
  const session = { onRequest: async (req: FastifyRequest) => void (await s.authenticate(req, false)) };
  const admin = (req: FastifyRequest) => requireAdmin(s.config, req);

  // Newest first, each with its owner. It reads the whole fleet, so it is
  // for the admin page, which loads it when opened and on Refresh.
  app.get('/v1/admin/machines', session, async (req) => {
    const account = admin(req);
    const q = parse(AdminMachinesQuery, req.query);
    const all = await s.machines.listAll();
    const machines = q.includeRemoved === 'true' ? all : all.filter((m) => m.status !== 'deleted');
    machines.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.machineId.localeCompare(b.machineId));
    const owners = await s.accounts.getMany([...new Set(machines.map((m) => m.accountId))]);
    req.log.info({ accountId: account.accountId, machines: machines.length }, 'admin listed every machine');
    return {
      object: 'list' as const,
      data: machines.map((m) => {
        const owner = owners.get(m.accountId);
        return { ...machineView(m), owner: { id: m.accountId, email: owner?.email ?? null, name: owner?.name ?? null } };
      }),
    };
  });

  // Every account, newest first, with its machines. It reads the whole table
  // and the whole fleet, so it is for the users page, which loads it when
  // opened and on Refresh.
  app.get('/v1/admin/users', session, async (req): Promise<AdminUserListView> => {
    const account = admin(req);
    const [accounts, machines] = await Promise.all([s.accounts.listAll(), s.machines.listAll()]);
    const owned = new Map<string, { machines: number; online: number }>();
    for (const m of machines) {
      if (m.status === 'deleted') continue;
      const o = owned.get(m.accountId) ?? { machines: 0, online: 0 };
      o.machines++;
      if (m.status === 'online') o.online++;
      owned.set(m.accountId, o);
    }
    accounts.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.accountId.localeCompare(b.accountId));
    req.log.info({ accountId: account.accountId, users: accounts.length }, 'admin listed every account');
    return {
      object: 'list',
      data: accounts.map((a) => ({
        id: a.accountId,
        object: 'user',
        email: a.email,
        name: a.name,
        emailVerifiedAt: a.emailVerifiedAt ?? null,
        pendingEmail: a.pendingEmail ?? null,
        admin: isAdmin(s.config, a),
        balanceMicros: a.balanceMicros ?? 0,
        payoutAccount: Boolean(a.stripeAccountId),
        machines: owned.get(a.accountId)?.machines ?? 0,
        onlineMachines: owned.get(a.accountId)?.online ?? 0,
        createdAt: a.createdAt,
      })),
    };
  });

  // The emails sent in the last `days` days, newest first. The record began
  // when it was added, and keeps each email EMAIL_LOG_DAYS days.
  app.get('/v1/admin/emails', session, async (req): Promise<AdminEmailListView> => {
    const account = admin(req);
    const q = parse(AdminEmailsQuery, req.query);
    const since = new Date(Date.now() - q.days * 86_400_000).toISOString();
    const { emails, more } = await s.emails.listSince(since, EMAIL_LIST_MAX);
    req.log.info({ accountId: account.accountId, days: q.days, emails: emails.length }, 'admin listed the emails sent');
    return {
      object: 'list',
      days: q.days,
      since,
      truncated: more,
      data: emails.map((e) => ({
        id: e.emailId,
        object: 'email',
        kind: e.kind,
        to: e.to,
        accountId: e.accountId ?? null,
        status: e.status,
        error: e.error ?? null,
        sentAt: e.sentAt,
      })),
    };
  });

  // The welcome email (email/welcome.ts): how many confirmed accounts have had
  // it, sending it to the others, and sending it to yourself to see it. Each
  // reads every account, so they are for the emails page.
  const welcomeView = (status: WelcomeStatus): WelcomeEmailView => ({
    object: 'welcome_email',
    subject: WELCOME_SUBJECT,
    ...status,
  });
  app.get('/v1/admin/welcome-email', session, async (req): Promise<WelcomeEmailView> => {
    admin(req);
    return welcomeView(await s.welcome.status());
  });
  app.post('/v1/admin/welcome-email/test', session, async (req): Promise<WelcomeEmailTestView> => {
    const account = admin(req);
    await s.outbox.send(s.welcome.email(account));
    req.log.info({ accountId: account.accountId }, 'admin sent the welcome email to themselves');
    return { object: 'welcome_email_test', to: account.email };
  });
  app.post('/v1/admin/welcome-email/send', session, async (req, reply): Promise<WelcomeEmailSendView> => {
    const account = admin(req);
    const { queued, ...status } = await s.welcome.start();
    req.log.info({ accountId: account.accountId, queued }, 'admin sent the welcome email');
    reply.code(202);
    return { ...welcomeView(status), queued };
  });

  /** The customer id in the path; anything else is no customer. */
  const customerId = (req: FastifyRequest) => {
    const v = (req.params as { id: string }).id;
    if (!/^cust_[0-9a-f]{20}$/.test(v)) throw customerNotFound();
    return v;
  };

  app.get('/v1/admin/customers', session, async (req) => {
    admin(req);
    const now = Date.now();
    const data = (await s.customers.list()).map((c) => customerView(c, now));
    return {
      object: 'list' as const,
      data,
      totals: {
        customers: data.length,
        active: data.filter((c) => c.status === 'active').length,
        routers: data.reduce((sum, c) => sum + c.routers, 0),
        machines: data.reduce((sum, c) => sum + c.machines, 0),
      },
    };
  });

  app.post('/v1/admin/customers', session, async (req, reply) => {
    const account = admin(req);
    const input = parse(CreateCustomerInput, req.body);
    const { customer, licenseKey } = await s.customers.create(input);
    req.log.info({ customerId: customer.customerId, accountId: account.accountId }, 'admin added a customer');
    return reply.code(201).send({ customer: customerView(customer), licenseKey });
  });

  app.get('/v1/admin/customers/:id', session, async (req) => {
    admin(req);
    const id = customerId(req);
    const now = Date.now();
    const [customer, routers, days] = await Promise.all([
      s.customers.get(id),
      s.customers.routers(id),
      s.customers.days(id, dayPeriod(now - (CUSTOMER_DAYS - 1) * 86_400_000)),
    ]);
    if (!customer) throw customerNotFound();
    routers.sort((a, b) => b.lastReportAt.localeCompare(a.lastReportAt));
    return {
      customer: customerView(customer, now),
      routers: routers.map((r) => routerView(r, now)),
      days: days.map((d) => ({ date: d.date, machines: d.machines })),
    };
  });

  app.patch('/v1/admin/customers/:id', session, async (req) => {
    const account = admin(req);
    const id = customerId(req);
    const input = parse(UpdateCustomerInput, req.body);
    const customer = await s.customers.update(id, input);
    if (!customer) throw customerNotFound();
    req.log.info({ customerId: id, accountId: account.accountId, status: input.status }, 'admin changed a customer');
    return { customer: customerView(customer) };
  });

  app.post('/v1/admin/customers/:id/license', session, async (req) => {
    const account = admin(req);
    const id = customerId(req);
    const replaced = await s.customers.replaceLicense(id);
    if (!replaced) throw customerNotFound();
    req.log.info({ customerId: id, accountId: account.accountId }, "admin replaced a customer's license key");
    return { customer: customerView(replaced.customer), licenseKey: replaced.licenseKey };
  });

  app.delete('/v1/admin/customers/:id', session, async (req, reply) => {
    const account = admin(req);
    const id = customerId(req);
    if (!(await s.customers.delete(id))) throw customerNotFound();
    req.log.info({ customerId: id, accountId: account.accountId }, 'admin deleted a customer');
    return reply.code(204).send();
  });
}
