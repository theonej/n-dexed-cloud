// Conversations between accounts and the administrators. An account with a
// verified address writes from its Messages page (/messages). Each message is
// stored, and emailed to MESSAGES_EMAIL_TO (without it, to the administrators)
// with a link to the conversation on the administrators' page (/inbox). An
// administrator's answer is stored too, and the account is emailed a link to
// it, never the answer itself: that shows only on the Messages page, to the
// account, signed in. Emails go out in the background, so a message is kept
// even when the mail service is down. Sessions only, never API keys.

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Account } from '../db/accounts.js';
import {
  CONVERSATION_LIST_MAX,
  CONVERSATION_MESSAGE_MAX_LENGTH,
  CONVERSATION_SUBJECT_MAX_LENGTH,
  type Conversation,
  type ConversationMessage,
  unreadByUser,
} from '../db/conversations.js';
import type { AdminConversationMessageView, AdminConversationView, ConversationMessageView, ConversationView } from '../docs/schemas.js';
import { messageReplyEmail, userMessageEmail } from '../email/messages.js';
import { conflict, notFound, parse, unauthorized } from '../errors.js';
import type { Services } from '../services.js';
import { requireVerified } from './account.js';
import { requireAdmin } from './admin.js';

const Subject = z
  .string()
  .trim()
  .min(1, 'is required')
  .max(CONVERSATION_SUBJECT_MAX_LENGTH)
  .regex(/^[^\p{Cc}]*$/u, 'must be one line of text');
const Body = z
  .string()
  .trim()
  .min(1, 'is required')
  .max(CONVERSATION_MESSAGE_MAX_LENGTH)
  .regex(/^[\t\n\r\P{Cc}]*$/u, 'must be text');

// Request bodies. Exported for the API documentation (docs/openapi.ts).
export const StartConversationInput = z.object({
  subject: Subject.describe('What it is about, in one line.'),
  message: Body.describe('The message.'),
});
export const ConversationMessageInput = z.object({ message: Body.describe('The message.') });

export function conversationView(c: Conversation): ConversationView {
  return {
    id: c.conversationId,
    object: 'conversation',
    subject: c.subject,
    messages: c.messages,
    lastFrom: c.lastFrom,
    lastMessageAt: c.lastMessageAt,
    unread: unreadByUser(c),
    createdAt: c.createdAt,
  };
}

function messageView(m: ConversationMessage): ConversationMessageView {
  return { id: m.messageId, object: 'message', from: m.from, body: m.body, createdAt: m.createdAt };
}

function adminConversationView(c: Conversation, owner: Account | undefined): AdminConversationView {
  return {
    id: c.conversationId,
    object: 'conversation',
    subject: c.subject,
    messages: c.messages,
    lastFrom: c.lastFrom,
    lastMessageAt: c.lastMessageAt,
    createdAt: c.createdAt,
    account: { id: c.accountId, email: owner?.email ?? null, name: owner?.name ?? null },
    readByUserAt: c.readByUserAt ?? null,
  };
}

function adminMessageView(m: ConversationMessage, authors: Map<string, Account>): AdminConversationMessageView {
  return { ...messageView(m), author: m.authorId ? (authors.get(m.authorId)?.email ?? null) : null };
}

const conversationNotFound = () => notFound('no conversation with this id');
const conversationFull = () => conflict('this conversation is full; start a new one', 'conversation_full');

/** The conversation id in the path; anything else is no conversation. */
function conversationId(req: FastifyRequest): string {
  const v = (req.params as { id: string }).id;
  if (!/^conv_[0-9a-f]{20}$/.test(v)) throw conversationNotFound();
  return v;
}

export function conversationRoutes(app: FastifyInstance, s: Services) {
  const session = { onRequest: async (req: FastifyRequest) => void (await s.authenticate(req, false)) };

  function account(req: FastifyRequest): Account {
    const p = req.principal;
    if (p?.kind !== 'session') throw unauthorized();
    return p.account;
  }

  /** Emails a message from an account to whoever answers them. */
  function tellAdmins(from: Account, c: Conversation, body: string) {
    const to = s.config.messagesEmailTo.length ? s.config.messagesEmailTo : s.config.adminEmails;
    for (const address of to) {
      s.outbox.later(async () =>
        userMessageEmail({
          to: address,
          accountId: from.accountId,
          from: { name: from.name, email: from.email },
          subject: c.subject,
          body,
          first: c.messages === 1,
          url: s.links.inbox(c.conversationId),
        }),
      );
    }
  }

  // ---- the account's side ----

  app.get('/v1/conversations', session, async (req) => {
    const me = account(req);
    const conversations = await s.conversations.listForAccount(me.accountId);
    return { object: 'list' as const, data: conversations.map(conversationView) };
  });

  app.post('/v1/conversations', session, async (req, reply) => {
    const me = account(req);
    requireVerified(me);
    s.limits.messages.hit(me.accountId);
    const input = parse(StartConversationInput, req.body);
    const { conversation, message } = await s.conversations.create(me.accountId, input.subject, input.message);
    req.log.info({ accountId: me.accountId, conversationId: conversation.conversationId }, 'account started a conversation');
    tellAdmins(me, conversation, message.body);
    return reply.code(201).send({ conversation: conversationView(conversation), messages: [messageView(message)] });
  });

  // Opening a conversation marks the answers in it read.
  app.get('/v1/conversations/:id', session, async (req) => {
    const me = account(req);
    const id = conversationId(req);
    let conversation = await s.conversations.get(me.accountId, id);
    if (!conversation) throw conversationNotFound();
    const messages = await s.conversations.messages(conversation);
    if (unreadByUser(conversation)) conversation = (await s.conversations.markRead(conversation)) ?? conversation;
    return { conversation: conversationView(conversation), messages: messages.map(messageView) };
  });

  app.post('/v1/conversations/:id/messages', session, async (req, reply) => {
    const me = account(req);
    const id = conversationId(req);
    requireVerified(me);
    s.limits.messages.hit(me.accountId);
    const input = parse(ConversationMessageInput, req.body);
    const added = await s.conversations.add({ accountId: me.accountId, conversationId: id }, 'user', input.message);
    if (!added) throw conversationNotFound();
    if (added === 'full') throw conversationFull();
    req.log.info({ accountId: me.accountId, conversationId: id }, 'account wrote in a conversation');
    tellAdmins(me, added.conversation, added.message.body);
    return reply.code(201).send({ conversation: conversationView(added.conversation), message: messageView(added.message) });
  });

  // ---- the administrators' side ----

  // Every account's conversations, latest message first. For the inbox page,
  // which loads it when opened and on Refresh.
  app.get('/v1/admin/conversations', session, async (req) => {
    requireAdmin(s.config, req);
    const { conversations, more } = await s.conversations.listAll(CONVERSATION_LIST_MAX);
    const owners = await s.accounts.getMany([...new Set(conversations.map((c) => c.accountId))]);
    return {
      object: 'list' as const,
      truncated: more,
      data: conversations.map((c) => adminConversationView(c, owners.get(c.accountId))),
    };
  });

  app.get('/v1/admin/conversations/:id', session, async (req) => {
    requireAdmin(s.config, req);
    const conversation = await s.conversations.find(conversationId(req));
    if (!conversation) throw conversationNotFound();
    const messages = await s.conversations.messages(conversation);
    const people = await s.accounts.getMany([...new Set([conversation.accountId, ...messages.flatMap((m) => (m.authorId ? [m.authorId] : []))])]);
    return {
      conversation: adminConversationView(conversation, people.get(conversation.accountId)),
      messages: messages.map((m) => adminMessageView(m, people)),
    };
  });

  // An answer, which emails the account a link to it.
  app.post('/v1/admin/conversations/:id/messages', session, async (req, reply) => {
    const me = requireAdmin(s.config, req);
    const id = conversationId(req);
    const input = parse(ConversationMessageInput, req.body);
    const conversation = await s.conversations.find(id);
    if (!conversation) throw conversationNotFound();
    const added = await s.conversations.add(conversation, 'admin', input.message, me.accountId);
    if (!added) throw conversationNotFound();
    if (added === 'full') throw conversationFull();
    req.log.info({ accountId: me.accountId, conversationId: id }, 'admin answered a conversation');
    const owner = await s.accounts.get(conversation.accountId);
    if (owner) {
      s.outbox.later(async () =>
        messageReplyEmail({ to: owner.email, accountId: owner.accountId, subject: conversation.subject, url: s.links.messages(id) }),
      );
    }
    return reply.code(201).send({
      conversation: adminConversationView(added.conversation, owner ?? undefined),
      message: adminMessageView(added.message, new Map([[me.accountId, me]])),
    });
  });
}
