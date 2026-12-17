// Sign-up, login, email verification, password reset, account settings and
// API keys.
//
// A new account must verify its address (a link is emailed at sign-up) before
// it can create API keys or register machines. Changing the address waits
// for a link sent to the new one; the account keeps its old address until
// then. Password-reset links work once, for a short time, and stop working
// if the password or address changes first. Sign-up and asking for a reset
// need a form token, which the pages get from GET /v1/forms/token
// (auth/forms.ts).

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { invalidFormToken } from '../auth/forms.js';
import { dummyPasswordHash, hashPassword, verifyPassword } from '../auth/passwords.js';
import { type Account, normalizeEmail } from '../db/accounts.js';
import type { ApiKey } from '../db/apiKeys.js';
import type { AccountView, ApiKeyView } from '../docs/schemas.js';
import type { Email } from '../email/mailer.js';
import { emailChangedEmail, passwordChangedEmail, passwordResetEmail, verificationEmail } from '../email/messages.js';
import { badRequest, conflict, forbidden, notFound, parse, unauthorized } from '../errors.js';
import type { Services } from '../services.js';
import { isAdmin } from './admin.js';

// Also used by the account pages (web/account/), which check them before sending.
export const EMAIL_MAX_LENGTH = 254;
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 256;
export const NAME_MAX_LENGTH = 100;

const Email = z.email().max(EMAIL_MAX_LENGTH);
const Password = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH);
const Name = z.string().trim().min(1).max(NAME_MAX_LENGTH);

// Request bodies. Exported for the API documentation (docs/openapi.ts).
export const SignupInput = z.object({
  email: Email.describe('Must not belong to another account. Stored in lower case.'),
  password: Password.describe(`At least ${PASSWORD_MIN_LENGTH} characters.`),
  name: Name.optional().describe('Display name. Defaults to the part of the email before the @.'),
});
export const LoginInput = z.object({ email: z.string().max(254), password: z.string().max(256) });
export const UpdateAccountInput = z
  .object({
    name: Name.optional(),
    email: Email.optional().describe('A new email address. Needs `currentPassword`.'),
    currentPassword: z.string().max(256).optional().describe('Required to change the email.'),
    memory: z
      .boolean()
      .optional()
      .describe("false turns memory off: the models neither get nor learn facts in the account's API chats. The facts kept so far stay until deleted."),
  })
  .refine((v) => v.name !== undefined || v.email !== undefined || v.memory !== undefined, { message: 'nothing to change' });
export const ChangePasswordInput = z.object({
  currentPassword: z.string().max(256),
  newPassword: Password.describe(`At least ${PASSWORD_MIN_LENGTH} characters.`),
});
export const DeleteAccountInput = z.object({ password: z.string().max(256).describe('The current password, to confirm.') });
const LinkToken = z.string().max(100).describe('The token from the emailed link: the part after "#".');
export const VerifyEmailInput = z.object({ token: LinkToken });
export const PasswordResetInput = z.object({ email: Email.describe('The address of the account.') });
export const PasswordResetConfirmInput = z.object({
  token: LinkToken,
  password: Password.describe(`The new password. At least ${PASSWORD_MIN_LENGTH} characters.`),
});
export const CreateKeyInput = z.object({ name: Name.describe('A label to tell keys apart, such as the program that uses it.') });

export function accountView(a: Account, admin: boolean): AccountView {
  return {
    id: a.accountId,
    object: 'account',
    email: a.email,
    emailVerified: Boolean(a.emailVerifiedAt),
    pendingEmail: a.pendingEmail ?? null,
    name: a.name,
    admin,
    memory: a.memory !== false,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  };
}

/** API keys and machines need a verified address. API keys exist only for verified accounts. */
export function requireVerified(account: Account) {
  if (!account.emailVerifiedAt) {
    throw forbidden(
      'verify your email address first: open the link sent to it, or ask for a new one with POST /v1/account/verification-email',
      'email_not_verified',
    );
  }
}

const invalidLink = () => badRequest('this link is invalid, has expired or was already used', 'invalid_token');

function apiKeyView(k: ApiKey): ApiKeyView {
  return { id: k.keyId, object: 'api_key', name: k.name, prefix: k.prefix, createdAt: k.createdAt, lastUsedAt: k.lastUsedAt ?? null };
}

export function accountRoutes(app: FastifyInstance, s: Services) {
  const session = { onRequest: async (req: Parameters<Services['authenticate']>[0]) => void (await s.authenticate(req, false)) };
  const view = (a: Account) => accountView(a, isAdmin(s.config, a));
  const verifyMinutes = s.config.emailVerificationTtlHours * 60;
  const resetMinutes = s.config.passwordResetTtlMinutes;

  /** A message with a link that confirms `email`: the account's address, or the one it waits to move to. */
  async function verification(account: Account, email: string): Promise<Email> {
    const token = await s.tokens.issue('verify_email', account, email, verifyMinutes * 60);
    const message = verificationEmail({ to: email, url: s.links.verifyEmail(token), ttlMinutes: verifyMinutes, change: email !== account.email });
    return { ...message, accountId: account.accountId };
  }
  const passwordChanged = (account: Account) => async (): Promise<Email> => ({
    ...passwordChangedEmail({ to: account.email, resetUrl: s.links.resetPassword() }),
    accountId: account.accountId,
  });

  // For the pages with forms that send email or create accounts: a token that
  // they send back with the form, at least a few seconds later.
  app.get('/v1/forms/token', async (_req, reply) => {
    reply.header('cache-control', 'no-store');
    return s.forms.issue();
  });

  app.post('/v1/auth/signup', async (req, reply) => {
    s.limits.signup.hit(req.ip);
    // An account cannot be pretended: a bot that filled in the trap is told
    // what an old token is told.
    if (s.forms.screen(req, 'signup').trapped) throw invalidFormToken();
    const input = parse(SignupInput, req.body);
    const account = await s.accounts.create({
      email: input.email,
      name: input.name ?? normalizeEmail(input.email).split('@')[0]!,
      passwordHash: await hashPassword(input.password),
    });
    // In the background: a slow or failing SES must not fail the sign-up. The
    // account can ask for the email again.
    s.outbox.later(() => verification(account, account.email));
    s.traffic.signup();
    const token = await s.sessions.issue(account);
    return reply.code(201).send({ account: view(account), session: token });
  });

  app.post('/v1/auth/verify-email', async (req) => {
    s.limits.emailLinks.hit(req.ip);
    const { token } = parse(VerifyEmailInput, req.body);
    const used = await s.tokens.consume('verify_email', token);
    const account = used && (await s.accounts.get(used.accountId));
    if (!used || !account) throw invalidLink();
    if (used.email === account.email) {
      const verified = await s.accounts.markEmailVerified(account.accountId, used.email);
      if (!verified) throw invalidLink();
      s.welcome.welcome(verified);
      return { account: view(verified) };
    }
    if (used.email === account.pendingEmail) {
      const moved = await s.accounts.confirmEmailChange(account, used.email);
      if (!moved) throw invalidLink();
      s.outbox.later(async () => ({ ...emailChangedEmail({ to: account.email, newEmail: moved.email }), accountId: account.accountId }));
      // Only if it was never welcomed, at its old address or this one.
      s.welcome.welcome(moved);
      req.log.info({ accountId: account.accountId }, 'email changed');
      return { account: view(moved) };
    }
    // The account has moved on from this address since the link was sent.
    throw invalidLink();
  });

  app.post('/v1/auth/password-reset', async (req, reply) => {
    s.limits.passwordReset.hit(req.ip);
    const { trapped } = s.forms.screen(req, 'password-reset');
    const { email } = parse(PasswordResetInput, req.body);
    s.limits.passwordResetByEmail.hit(normalizeEmail(email));
    // A bot that filled in the trap gets the same answer, and no email goes.
    if (trapped) return reply.code(202).send({ status: 'accepted' });
    // The answer is the same whether or not an account uses the address, and
    // the lookup happens after it is sent, so its timing reveals nothing either.
    s.outbox.later(async () => {
      const account = await s.accounts.findByEmail(email);
      if (!account) return null;
      const token = await s.tokens.issue('reset_password', account, account.email, resetMinutes * 60);
      return { ...passwordResetEmail({ to: account.email, url: s.links.resetPassword(token), ttlMinutes: resetMinutes }), accountId: account.accountId };
    });
    return reply.code(202).send({ status: 'accepted' });
  });

  app.post('/v1/auth/password-reset/confirm', async (req) => {
    s.limits.emailLinks.hit(req.ip);
    // The new password is checked first, so a bad one does not use up the link.
    const input = parse(PasswordResetConfirmInput, req.body);
    const used = await s.tokens.consume('reset_password', input.token);
    const account = used && (await s.accounts.get(used.accountId));
    // A change of password or address since the link was sent retires it.
    if (!used || !account || account.sessionVersion !== used.sessionVersion || account.email !== used.email) throw invalidLink();
    let updated = await s.accounts.setPassword(account.accountId, await hashPassword(input.password), used.sessionVersion);
    if (!updated) throw invalidLink();
    // The link reached the inbox, which proves the address as well.
    if (!updated.emailVerifiedAt) {
      updated = (await s.accounts.markEmailVerified(updated.accountId, used.email)) ?? updated;
      if (updated.emailVerifiedAt) s.welcome.welcome(updated);
    }
    s.outbox.later(passwordChanged(updated));
    req.log.info({ accountId: account.accountId }, 'password reset');
    return { account: view(updated), session: await s.sessions.issue(updated) };
  });

  app.post('/v1/auth/login', async (req) => {
    s.limits.login.hit(req.ip);
    const input = parse(LoginInput, req.body);
    s.limits.loginByEmail.hit(normalizeEmail(input.email));
    const account = await s.accounts.findByEmail(input.email);
    // Verify even when there is no account, so timing does not reveal which emails exist.
    const ok = await verifyPassword(input.password, account?.passwordHash ?? (await dummyPasswordHash()));
    if (!account || !ok) throw unauthorized('wrong email or password');
    return { account: view(account), session: await s.sessions.issue(account) };
  });

  app.get('/v1/account', session, async (req) => view(sessionAccount(req)));

  app.patch('/v1/account', session, async (req) => {
    const input = parse(UpdateAccountInput, req.body);
    let account = sessionAccount(req);
    const email = input.email === undefined ? undefined : normalizeEmail(input.email);
    if (email !== undefined && email !== account.email) {
      if (!input.currentPassword || !(await verifyPassword(input.currentPassword, account.passwordHash))) {
        throw unauthorized('changing the email needs the current password, as currentPassword');
      }
      if (await s.accounts.findByEmail(email)) throw conflict('an account with this email already exists', 'email_taken');
    }
    if (input.name !== undefined) account = await s.accounts.updateName(account.accountId, input.name);
    if (input.memory !== undefined) account = await s.accounts.setMemory(account.accountId, input.memory);
    if (email !== undefined && email !== account.email) {
      // The change happens when the new address is confirmed (POST /v1/auth/verify-email).
      account = await s.accounts.setPendingEmail(account.accountId, email);
      await s.outbox.send(await verification(account, email));
    } else if (email !== undefined && account.pendingEmail) {
      // Asking for the current address cancels a change in progress.
      account = await s.accounts.setPendingEmail(account.accountId, null);
    }
    return view(account);
  });

  app.post('/v1/account/verification-email', session, async (req, reply) => {
    const account = sessionAccount(req);
    const to = account.pendingEmail ?? (account.emailVerifiedAt ? undefined : account.email);
    if (!to) throw conflict('the email address is already verified', 'already_verified');
    s.limits.verificationEmails.hit(account.accountId);
    await s.outbox.send(await verification(account, to));
    return reply.code(202).send({ sentTo: to });
  });

  app.post('/v1/account/password', session, async (req) => {
    const input = parse(ChangePasswordInput, req.body);
    const account = sessionAccount(req);
    if (!(await verifyPassword(input.currentPassword, account.passwordHash))) throw unauthorized('wrong current password');
    const updated = await s.accounts.setPassword(account.accountId, await hashPassword(input.newPassword));
    if (!updated) throw notFound('account not found');
    s.outbox.later(passwordChanged(updated));
    // Other sessions end; this one continues with a fresh token.
    return { account: view(updated), session: await s.sessions.issue(updated) };
  });

  app.delete('/v1/account', session, async (req, reply) => {
    const input = parse(DeleteAccountInput, req.body ?? {});
    const account = sessionAccount(req);
    if (!(await verifyPassword(input.password, account.passwordHash))) throw unauthorized('wrong password');
    // API keys first, so automated access stops before anything else goes.
    for (const k of await s.apiKeys.list(account.accountId)) {
      await s.apiKeys.delete(account.accountId, k.keyId);
      s.authn.forget(k.keyId);
    }
    for (const m of await s.machines.listForAccount(account.accountId, { includeDeleted: true })) {
      s.upstream.forget(m.machineId);
      await s.machines.purge(m.machineId);
    }
    await s.accounts.purge(account);
    req.log.info({ accountId: account.accountId }, 'account deleted');
    return reply.code(204).send();
  });

  app.post('/v1/account/api-keys', session, async (req, reply) => {
    const input = parse(CreateKeyInput, req.body);
    const account = sessionAccount(req);
    requireVerified(account);
    const accountId = account.accountId;
    const existing = await s.apiKeys.list(accountId);
    if (existing.length >= s.config.maxApiKeysPerAccount) {
      throw badRequest(`an account can have at most ${s.config.maxApiKeysPerAccount} API keys`, 'api_key_limit');
    }
    const { apiKey, secret } = await s.apiKeys.create(accountId, input.name);
    return reply.code(201).send({ apiKey: apiKeyView(apiKey), key: secret });
  });

  app.get('/v1/account/api-keys', session, async (req) => {
    const keys = await s.apiKeys.list(sessionAccount(req).accountId);
    keys.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return { object: 'list', data: keys.map(apiKeyView) };
  });

  app.delete<{ Params: { keyId: string } }>('/v1/account/api-keys/:keyId', session, async (req, reply) => {
    const { keyId } = req.params;
    if (!(await s.apiKeys.delete(sessionAccount(req).accountId, keyId))) throw notFound('API key not found');
    s.authn.forget(keyId);
    return reply.code(204).send();
  });
}

function sessionAccount(req: { principal?: { kind: string } }): Account {
  const p = req.principal as { kind: 'session'; account: Account } | undefined;
  if (p?.kind !== 'session') throw unauthorized();
  return p.account;
}
