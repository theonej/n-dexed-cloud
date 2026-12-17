// Conversations between an account and the administrators: the account writes
// from its Messages page, and the administrators answer from theirs (/inbox).
//
// A conversation and its messages are kept in the account's partition, so
// deleting the account deletes them. A lookup item, keyed by the
// conversation's id, names the account, for the administrators, who open a
// conversation by its id alone; purging the account deletes those too
// (db/accounts.ts). GSI1 lists every conversation, latest message first.

import { GetCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { newId } from '../util.js';
import { type Db, failedConditions, isConditionFailed, queryAll } from './client.js';
import { GSI1, key, pk } from './table.js';

/** Longest subject: one line. */
export const CONVERSATION_SUBJECT_MAX_LENGTH = 200;
/** Longest message. */
export const CONVERSATION_MESSAGE_MAX_LENGTH = 5_000;
/** Most messages one conversation holds; after that, a new one is started. */
export const CONVERSATION_MAX_MESSAGES = 200;
/** Most conversations the administrators' list gives at once, latest first. */
export const CONVERSATION_LIST_MAX = 1_000;
/** The GSI1 partition that lists every conversation. */
export const CONVERSATIONS_PARTITION = 'CONVERSATIONS';

/** Who wrote a message: the account, or an administrator. */
export type Author = 'user' | 'admin';

export interface Conversation {
  conversationId: string;
  accountId: string;
  subject: string;
  /** How many messages it holds. */
  messages: number;
  /** Who wrote the latest message. */
  lastFrom: Author;
  lastMessageAt: string;
  /** When the account last opened it: replies after this are new to it. */
  readByUserAt?: string | undefined;
  createdAt: string;
}

export interface ConversationMessage {
  messageId: string;
  conversationId: string;
  from: Author;
  /** For an administrator's message, their account. */
  authorId?: string | undefined;
  body: string;
  createdAt: string;
}

/** The sort key of a conversation's messages, which sort by time. */
const messagePrefix = (conversationId: string) => `CONVOMSG#${conversationId}#`;

export class ConversationRepo {
  constructor(private readonly db: Db) {}

  /** Starts a conversation with its first message, from the account. */
  async create(
    accountId: string,
    subject: string,
    body: string,
    now = Date.now(),
  ): Promise<{ conversation: Conversation; message: ConversationMessage }> {
    const at = new Date(now).toISOString();
    const conversationId = newId('conv');
    const conversation: Conversation = { conversationId, accountId, subject, messages: 1, lastFrom: 'user', lastMessageAt: at, readByUserAt: at, createdAt: at };
    const message: ConversationMessage = { messageId: newId('msg'), conversationId, from: 'user', body, createdAt: at };
    await this.db.doc.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: this.db.table,
              Item: { ...key.conversation(accountId, conversationId), ...index(conversation), type: 'conversation', ...conversation },
              ConditionExpression: 'attribute_not_exists(PK)',
            },
          },
          { Put: { TableName: this.db.table, Item: this.messageItem(accountId, message) } },
          {
            Put: {
              TableName: this.db.table,
              Item: { ...key.conversationLookup(conversationId), type: 'conversation_lookup', accountId },
              ConditionExpression: 'attribute_not_exists(PK)',
            },
          },
        ],
      }),
    );
    return { conversation, message };
  }

  /** The account's conversation, or null when it has none with this id. */
  async get(accountId: string, conversationId: string): Promise<Conversation | null> {
    const out = await this.db.doc.send(new GetCommand({ TableName: this.db.table, Key: key.conversation(accountId, conversationId) }));
    return out.Item ? toConversation(out.Item) : null;
  }

  /** Any account's conversation, by its id alone: for the administrators. */
  async find(conversationId: string): Promise<Conversation | null> {
    const out = await this.db.doc.send(new GetCommand({ TableName: this.db.table, Key: key.conversationLookup(conversationId) }));
    return out.Item ? this.get(out.Item.accountId as string, conversationId) : null;
  }

  /** The conversation's messages, oldest first. */
  async messages(c: Pick<Conversation, 'accountId' | 'conversationId'>): Promise<ConversationMessage[]> {
    const items = await queryAll<Record<string, unknown>>(this.db, {
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
      ExpressionAttributeValues: { ':pk': pk.account(c.accountId), ':prefix': messagePrefix(c.conversationId) },
    });
    return items.map(toMessage);
  }

  /** The account's conversations, latest message first. */
  async listForAccount(accountId: string): Promise<Conversation[]> {
    const items = await queryAll<Record<string, unknown>>(this.db, {
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
      ExpressionAttributeValues: { ':pk': pk.account(accountId), ':prefix': 'CONVO#' },
    });
    return items.map(toConversation).sort(latestFirst);
  }

  /** Every account's conversations, latest message first: at most `limit`, and whether there were more. */
  async listAll(limit: number): Promise<{ conversations: Conversation[]; more: boolean }> {
    const conversations: Conversation[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const out = await this.db.doc.send(
        new QueryCommand({
          TableName: this.db.table,
          IndexName: GSI1,
          KeyConditionExpression: 'GSI1PK = :pk',
          ExpressionAttributeValues: { ':pk': CONVERSATIONS_PARTITION },
          ScanIndexForward: false,
          Limit: limit + 1 - conversations.length,
          ExclusiveStartKey: start,
        }),
      );
      conversations.push(...(out.Items ?? []).map(toConversation));
      start = out.LastEvaluatedKey;
    } while (start && conversations.length <= limit);
    return { conversations: conversations.slice(0, limit), more: conversations.length > limit };
  }

  /**
   * Adds a message. Null when the conversation is gone (its account was
   * deleted); 'full' when it holds CONVERSATION_MAX_MESSAGES already.
   */
  async add(
    c: Pick<Conversation, 'accountId' | 'conversationId'>,
    from: Author,
    body: string,
    authorId?: string,
    now = Date.now(),
  ): Promise<{ conversation: Conversation; message: ConversationMessage } | null | 'full'> {
    const at = new Date(now).toISOString();
    const message: ConversationMessage = { messageId: newId('msg'), conversationId: c.conversationId, from, authorId, body, createdAt: at };
    // The account has read what it answers.
    const read = from === 'user' ? ', readByUserAt = :at' : '';
    try {
      await this.db.doc.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: this.db.table,
                Key: key.conversation(c.accountId, c.conversationId),
                UpdateExpression: `SET messages = messages + :one, lastFrom = :from, lastMessageAt = :at, GSI1SK = :sort${read}`,
                ConditionExpression: 'attribute_exists(PK) AND messages < :max',
                ExpressionAttributeValues: {
                  ':one': 1,
                  ':from': from,
                  ':at': at,
                  ':sort': `${at}#${c.conversationId}`,
                  ':max': CONVERSATION_MAX_MESSAGES,
                },
              },
            },
            { Put: { TableName: this.db.table, Item: this.messageItem(c.accountId, message) } },
          ],
        }),
      );
    } catch (err) {
      if (!failedConditions(err).includes(0)) throw err;
      const current = await this.get(c.accountId, c.conversationId);
      return current ? 'full' : null;
    }
    const conversation = await this.get(c.accountId, c.conversationId);
    return conversation ? { conversation, message } : null;
  }

  /** Notes that the account has read the conversation; the conversation as it is now, or null when gone. */
  async markRead(c: Pick<Conversation, 'accountId' | 'conversationId'>, now = Date.now()): Promise<Conversation | null> {
    try {
      const out = await this.db.doc.send(
        new UpdateCommand({
          TableName: this.db.table,
          Key: key.conversation(c.accountId, c.conversationId),
          UpdateExpression: 'SET readByUserAt = :at',
          ConditionExpression: 'attribute_exists(PK)',
          ExpressionAttributeValues: { ':at': new Date(now).toISOString() },
          ReturnValues: 'ALL_NEW',
        }),
      );
      return out.Attributes ? toConversation(out.Attributes) : null;
    } catch (err) {
      if (isConditionFailed(err)) return null;
      throw err;
    }
  }

  private messageItem(accountId: string, m: ConversationMessage): Record<string, unknown> {
    return {
      PK: pk.account(accountId),
      SK: `${messagePrefix(m.conversationId)}${m.createdAt}#${m.messageId}`,
      type: 'conversation_message',
      ...m,
    };
  }
}

/** Whether the account has a reply it has not opened yet. */
export function unreadByUser(c: Conversation): boolean {
  return c.lastFrom === 'admin' && (!c.readByUserAt || c.readByUserAt < c.lastMessageAt);
}

const index = (c: Conversation) => ({ GSI1PK: CONVERSATIONS_PARTITION, GSI1SK: `${c.lastMessageAt}#${c.conversationId}` });

const latestFirst = (a: Conversation, b: Conversation) =>
  b.lastMessageAt.localeCompare(a.lastMessageAt) || a.conversationId.localeCompare(b.conversationId);

function toConversation(item: Record<string, unknown>): Conversation {
  return {
    conversationId: item.conversationId as string,
    accountId: item.accountId as string,
    subject: item.subject as string,
    messages: item.messages as number,
    lastFrom: item.lastFrom as Author,
    lastMessageAt: item.lastMessageAt as string,
    readByUserAt: item.readByUserAt as string | undefined,
    createdAt: item.createdAt as string,
  };
}

function toMessage(item: Record<string, unknown>): ConversationMessage {
  return {
    messageId: item.messageId as string,
    conversationId: item.conversationId as string,
    from: item.from as Author,
    authorId: item.authorId as string | undefined,
    body: item.body as string,
    createdAt: item.createdAt as string,
  };
}
