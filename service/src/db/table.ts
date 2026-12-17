// Single-table layout. Every entity lives in one DynamoDB table:
//
//   Entity               PK                    SK                         GSI1PK / GSI1SK               GSI2PK / GSI2SK
//   Account              ACCOUNT#<id>          ACCOUNT                    PAYEES / ACCOUNT#<id> (once payouts are set up)
//   Account usage/day    ACCOUNT#<id>          USAGE#D#<yyyy-mm-dd>
//   Payment (credit)     ACCOUNT#<id>          PAYMENT#<paymentId>        (ids sort by time: db/payments.ts)
//   Payout (earnings)    ACCOUNT#<id>          PAYOUT#<payoutId>          (one a month: db/payouts.ts)
//   Payout run           PAYOUTS               RUN#<yyyy-mm>              (claimed by one task a month)
//   Memory (one fact)    ACCOUNT#<id>          MEMORY#<scope>#<memoryId>  (what the models remember: db/memories.ts)
//   Email (unique)       EMAIL#<email>         EMAIL
//   API key              APIKEY#<sha256>       APIKEY                     ACCOUNT#<id> / APIKEY#<keyId>
//   Machine              MACHINE#<id>          MACHINE                    ACCOUNT#<id> / MACHINE#<id>   HEALTH / <due ISO time>
//   Machine usage/hour   MACHINE#<id>          USAGE#H#<yyyy-mm-ddThh>
//   Machine usage/day    MACHINE#<id>          USAGE#D#<yyyy-mm-dd>
//   Request record       MACHINE#<id>          REQ#<ISO time>#<requestId>
//   Request lookup       REQUEST#<requestId>   REQUEST                    (points to the request record)
//   Email link token     TOKEN#<sha256>        TOKEN                      (verify an email, reset a password)
//   Site stats/day       STATS                 DAY#<yyyy-mm-dd>           (page views, sign-ups: db/stats.ts)
//   Stats start, report  STATS                 SINCE, REPORT#<yyyy-mm-dd>
//   Email sent           ACCOUNT#<id>          SENT#<ISO time>#<emailId>  EMAILS / <ISO time>#<emailId> (db/emails.ts)
//   Email sent, no acct  EMAILS                SENT#<ISO time>#<emailId>  EMAILS / <ISO time>#<emailId>
//   Conversation         ACCOUNT#<id>          CONVO#<conversationId>     CONVERSATIONS / <latest message ISO time>#<conversationId>
//   Conversation message ACCOUNT#<id>          CONVOMSG#<conversationId>#<ISO time>#<messageId>
//   Conversation lookup  CONVO#<conversationId> CONVO                     (names the account: db/conversations.ts)
//   Customer             CUSTOMER#<id>         CUSTOMER                   CUSTOMERS / CUSTOMER#<created>#<id>
//   Customer's router    CUSTOMER#<id>         ROUTER#<routerId>
//   Customer peak/day    CUSTOMER#<id>         REPORT#D#<yyyy-mm-dd>      (most machines reported that day)
//   License key          LICENSE#<sha256>      LICENSE                    (points to the customer)
//
// Customers are companies that run the n-dexed router (private AI): see
// db/customers.ts.
//
// GSI1 lists an account's machines and API keys, all customers, the emails
// sent, every conversation with the administrators, and the accounts that
// have set up payouts (payees). GSI2 is
// sparse (only enabled machines carry it) and keys-only: it finds machines
// whose health check is due.
// "expiresAt" is the TTL attribute (epoch seconds).
//
// infra/lib/data-stack.ts defines the same table for AWS; keep the two in step.

import type { CreateTableCommandInput } from '@aws-sdk/client-dynamodb';

export const GSI1 = 'GSI1';
export const GSI2 = 'GSI2';
export const TTL_ATTRIBUTE = 'expiresAt';
export const HEALTH_PARTITION = 'HEALTH';

export const key = {
  account: (accountId: string) => ({ PK: `ACCOUNT#${accountId}`, SK: 'ACCOUNT' }),
  payment: (accountId: string, paymentId: string) => ({ PK: `ACCOUNT#${accountId}`, SK: `PAYMENT#${paymentId}` }),
  email: (email: string) => ({ PK: `EMAIL#${email}`, SK: 'EMAIL' }),
  apiKey: (hash: string) => ({ PK: `APIKEY#${hash}`, SK: 'APIKEY' }),
  machine: (machineId: string) => ({ PK: `MACHINE#${machineId}`, SK: 'MACHINE' }),
  request: (requestId: string) => ({ PK: `REQUEST#${requestId}`, SK: 'REQUEST' }),
  token: (hash: string) => ({ PK: `TOKEN#${hash}`, SK: 'TOKEN' }),
  customer: (customerId: string) => ({ PK: `CUSTOMER#${customerId}`, SK: 'CUSTOMER' }),
  customerRouter: (customerId: string, routerId: string) => ({ PK: `CUSTOMER#${customerId}`, SK: `ROUTER#${routerId}` }),
  customerDay: (customerId: string, day: string) => ({ PK: `CUSTOMER#${customerId}`, SK: `REPORT#D#${day}` }),
  license: (hash: string) => ({ PK: `LICENSE#${hash}`, SK: 'LICENSE' }),
  payout: (accountId: string, payoutId: string) => ({ PK: `ACCOUNT#${accountId}`, SK: `PAYOUT#${payoutId}` }),
  payoutRun: (month: string) => ({ PK: 'PAYOUTS', SK: `RUN#${month}` }),
  conversation: (accountId: string, conversationId: string) => ({ PK: `ACCOUNT#${accountId}`, SK: `CONVO#${conversationId}` }),
  conversationLookup: (conversationId: string) => ({ PK: `CONVO#${conversationId}`, SK: 'CONVO' }),
};

export const pk = {
  account: (accountId: string) => `ACCOUNT#${accountId}`,
  machine: (machineId: string) => `MACHINE#${machineId}`,
  customer: (customerId: string) => `CUSTOMER#${customerId}`,
};

/** The GSI1 partition that lists every customer. */
export const CUSTOMERS_PARTITION = 'CUSTOMERS';
/** The GSI1 partition that lists every account that has set up payouts. */
export const PAYEES_PARTITION = 'PAYEES';

/** CreateTable input matching the production table, for local development and tests. */
export function createTableInput(tableName: string): CreateTableCommandInput {
  const s = (AttributeName: string) => ({ AttributeName, AttributeType: 'S' as const });
  return {
    TableName: tableName,
    BillingMode: 'PAY_PER_REQUEST',
    AttributeDefinitions: [s('PK'), s('SK'), s('GSI1PK'), s('GSI1SK'), s('GSI2PK'), s('GSI2SK')],
    KeySchema: [
      { AttributeName: 'PK', KeyType: 'HASH' },
      { AttributeName: 'SK', KeyType: 'RANGE' },
    ],
    GlobalSecondaryIndexes: [
      {
        IndexName: GSI1,
        KeySchema: [
          { AttributeName: 'GSI1PK', KeyType: 'HASH' },
          { AttributeName: 'GSI1SK', KeyType: 'RANGE' },
        ],
        Projection: { ProjectionType: 'ALL' },
      },
      {
        IndexName: GSI2,
        KeySchema: [
          { AttributeName: 'GSI2PK', KeyType: 'HASH' },
          { AttributeName: 'GSI2SK', KeyType: 'RANGE' },
        ],
        Projection: { ProjectionType: 'KEYS_ONLY' },
      },
    ],
  };
}
