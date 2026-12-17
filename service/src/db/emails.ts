// The emails the service sent, or tried to, for the administrators' Emails
// page. Never the message itself, whose links carry sign-in tokens: only what
// kind it was, its address, the account it was about, and whether the mail
// service accepted it.
//
// An email about an account is kept in the account's partition, so deleting
// the account deletes its emails; the others (sales inquiries, the daily
// report) are kept in their own. GSI1 lists them all by time. Each expires
// after EMAIL_LOG_DAYS days.

import { PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { newId } from '../util.js';
import type { Db } from './client.js';
import { GSI1, pk } from './table.js';

/** What an email was: each message in email/messages.ts is one. */
export const EMAIL_KINDS = [
  'verify_email',
  'confirm_new_email',
  'password_reset',
  'password_changed',
  'email_changed',
  'sales_inquiry',
  'daily_report',
  'user_message',
  'message_reply',
  'welcome',
] as const;
export type EmailKind = (typeof EMAIL_KINDS)[number];

/** How long the record of an email is kept. */
export const EMAIL_LOG_DAYS = 90;
/** Most emails the administrators' list gives at once, newest first. */
export const EMAIL_LIST_MAX = 5000;
/** The partition of the emails that are about no account, and the GSI1 partition that lists every email. */
export const EMAILS_PARTITION = 'EMAILS';

export interface EmailRecord {
  emailId: string;
  kind: EmailKind;
  to: string;
  accountId?: string | undefined;
  /** sent: the mail service accepted it, which is not to say it arrived. */
  status: 'sent' | 'failed';
  /** Why it failed: the mail service's error name. */
  error?: string | undefined;
  sentAt: string;
}

export class EmailLogRepo {
  constructor(
    private readonly db: Db,
    private readonly days = EMAIL_LOG_DAYS,
  ) {}

  async record(e: Omit<EmailRecord, 'emailId' | 'sentAt'>, now = Date.now()): Promise<EmailRecord> {
    const sentAt = new Date(now).toISOString();
    const emailId = newId('email');
    const sort = `${sentAt}#${emailId}`;
    const record: EmailRecord = { emailId, kind: e.kind, to: e.to, accountId: e.accountId, status: e.status, error: e.error, sentAt };
    await this.db.doc.send(
      new PutCommand({
        TableName: this.db.table,
        Item: {
          PK: e.accountId ? pk.account(e.accountId) : EMAILS_PARTITION,
          SK: `SENT#${sort}`,
          GSI1PK: EMAILS_PARTITION,
          GSI1SK: sort,
          type: 'email',
          ...record,
          expiresAt: Math.floor(now / 1000) + this.days * 86_400,
        },
      }),
    );
    return record;
  }

  /** The emails sent since `since` (an ISO time), newest first: at most `limit`, and whether there were more. */
  async listSince(since: string, limit: number): Promise<{ emails: EmailRecord[]; more: boolean }> {
    const emails: EmailRecord[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const out = await this.db.doc.send(
        new QueryCommand({
          TableName: this.db.table,
          IndexName: GSI1,
          KeyConditionExpression: 'GSI1PK = :pk AND GSI1SK >= :since',
          ExpressionAttributeValues: { ':pk': EMAILS_PARTITION, ':since': since },
          ScanIndexForward: false,
          Limit: limit + 1 - emails.length,
          ExclusiveStartKey: start,
        }),
      );
      emails.push(...(out.Items ?? []).map(toRecord));
      start = out.LastEvaluatedKey;
    } while (start && emails.length <= limit);
    return { emails: emails.slice(0, limit), more: emails.length > limit };
  }
}

function toRecord(item: Record<string, unknown>): EmailRecord {
  return {
    emailId: item.emailId as string,
    kind: item.kind as EmailKind,
    to: item.to as string,
    accountId: item.accountId as string | undefined,
    status: item.status as EmailRecord['status'],
    error: item.error as string | undefined,
    sentAt: item.sentAt as string,
  };
}
