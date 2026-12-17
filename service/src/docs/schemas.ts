// Response bodies, and the inference request bodies that are relayed to
// machines, as zod schemas. They are the source of the schemas in the OpenAPI
// document served at /docs. The view functions are typed against them and the
// tests check live responses with them, so the documentation cannot quietly
// drift from what the API returns.
//
// Objects the control plane builds are strict (no undocumented fields).
// Bodies produced by machines are loose: n-dexed may add fields.

import { z } from 'zod';
import { CONVERSATION_LIST_MAX, CONVERSATION_MAX_MESSAGES } from '../db/conversations.js';
import { EMAIL_KINDS, EMAIL_LIST_MAX } from '../db/emails.js';

const timestamp = z.iso.datetime();
const count = z.number().int().nonnegative();

// ---- errors ----

export const ErrorBody = z.strictObject({
  error: z.strictObject({
    message: z.string().meta({ description: 'What went wrong, for people.', examples: ['machine not found'] }),
    type: z.string().meta({
      description:
        'Error category: invalid_request_error, authentication_error, billing_error, permission_error, not_found_error, ' +
        'conflict_error, rate_limit_error, upstream_error, service_unavailable or server_error.',
      examples: ['not_found_error'],
    }),
    code: z
      .string()
      .nullable()
      .meta({ description: 'Machine-readable reason, when there is one. See "Errors" above.', examples: ['not_found'] }),
  }),
});

// ---- accounts and API keys ----

export const Account = z.strictObject({
  id: z.string().meta({ examples: ['acct_5d1e2f3a4b5c6d7e8f90'] }),
  object: z.literal('account'),
  email: z.string().meta({ description: 'Stored in lower case.', examples: ['ada@example.com'] }),
  emailVerified: z.boolean().meta({
    description: 'Whether `email` was confirmed from the link sent to it. Needed to create API keys and register machines.',
    examples: [true],
  }),
  pendingEmail: z.string().nullable().meta({
    description: 'A new address waiting to be confirmed from the link sent to it. Until then the account keeps `email`.',
    examples: [null],
  }),
  name: z.string().meta({ examples: ['Ada'] }),
  admin: z.boolean().meta({
    description:
      "Whether the account administers this service: it can see every machine on the network, and manage private AI customers. False for nearly everyone.",
    examples: [false],
  }),
  memory: z.boolean().meta({
    description:
      "Whether the models remember what people tell them in the account's API chats (see Memory). On unless turned off with `PATCH /v1/account`.",
    examples: [true],
  }),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const VerificationEmailSent = z.strictObject({
  sentTo: z.string().meta({ description: 'Where the link was sent.', examples: ['ada@example.com'] }),
});

export const PasswordResetAccepted = z.strictObject({ status: z.literal('accepted') });

export const ContactSent = z.strictObject({ status: z.literal('sent') });

export const FormToken = z.strictObject({
  token: z.string().meta({ description: 'Send it as `formToken` with the form.', examples: ['mj9x2k1a.Xr3vN0aB4c5d6e7f8g9h0i'] }),
  waitSeconds: z.int().meta({ description: 'Seconds to wait after getting the token before sending the form: sooner is refused.', examples: [3] }),
  expiresInSeconds: z.int().meta({ description: 'Seconds after getting the token that it stops working.', examples: [7200] }),
});

export const Session = z.strictObject({
  token: z.string().meta({ description: 'Send as "Authorization: Bearer <token>".', examples: ['eyJhbGciOiJIUzI1NiJ9…'] }),
  expiresAt: timestamp,
});

export const AuthResult = z.strictObject({ account: Account, session: Session });

export const AccountResult = z.strictObject({ account: Account });

export const ApiKey = z.strictObject({
  id: z.string().meta({ examples: ['key_0a1b2c3d4e5f60718293'] }),
  object: z.literal('api_key'),
  name: z.string().meta({ examples: ['ci-pipeline'] }),
  prefix: z.string().meta({ description: 'The first 12 characters of the key, to recognise it.', examples: ['ndx_Qm9vX2Jh'] }),
  createdAt: timestamp,
  lastUsedAt: timestamp.nullable().meta({ description: 'Updated at most every 5 minutes.' }),
});

export const CreatedApiKey = z.strictObject({
  apiKey: ApiKey,
  key: z.string().meta({
    description: 'The key itself. It is shown only in this response: store it now.',
    examples: ['ndx_Qm9vX2JhcmJhel9xdXV4X2NvcmdlX2dyYXVsdF9nYXJwbHk'],
  }),
});

export const ApiKeyList = z.strictObject({ object: z.literal('list'), data: z.array(ApiKey) });

// ---- memory ----

export const Memory = z.strictObject({
  id: z.string().meta({ examples: ['mem_0a1b2c3d4e5f60718293'] }),
  object: z.literal('memory'),
  fact: z.string().meta({ description: 'What the model learned, in the third person.', examples: ['The user is a nurse'] }),
  user: z.string().nullable().meta({
    description: 'The `user` of the requests it was learned from, or null for requests without one.',
    examples: [null],
  }),
  createdAt: timestamp,
});

export const MemoryList = z.strictObject({
  object: z.literal('list'),
  enabled: z.boolean().meta({ description: 'Whether memory is on for the account (see Account.memory).', examples: [true] }),
  data: z.array(Memory).meta({ description: 'Oldest first.' }),
});

export const DeletedMemory = z.strictObject({ id: z.string(), object: z.literal('memory'), deleted: z.literal(true) });

export const DeletedMemories = z.strictObject({
  object: z.literal('list'),
  deleted: count.meta({ description: 'How many facts were deleted.' }),
});

// ---- machines ----

export const Certificate = z.strictObject({
  subject: z.string().meta({ examples: ['CN=n-dexed CA'] }),
  fingerprint256: z.string().meta({ examples: ['3B:9F:…:A0'] }),
  validTo: timestamp,
});

export const MachineStatus = z.enum(['pending', 'online', 'offline', 'deleted']).meta({
  examples: ['online'],
  description:
    'pending: registered or changed, first check not passed yet. online: passing checks; receives requests. ' +
    'offline: failed two checks in a row, or failed a request; checked again with back-off. deleted: removed.',
});

export const PublishedModel = z.strictObject({
  id: z.string().meta({ examples: ['qwen2.5-0.5b'] }),
  parameters: z.number().int().nullable().meta({ description: 'Parameter count, as the machine gave it.', examples: [494032768] }),
  contextLength: z.number().int().nullable().meta({ description: 'In tokens, as the machine gave it.', examples: [32768] }),
  quantization: z.string().nullable().meta({ examples: ['Q8_0'] }),
  confirmed: z.boolean().meta({
    description:
      'Whether the machine served this model at its last successful check. Requests for a model go only to ' +
      'machines that served it, whatever they publish.',
  }),
});

export const MachineRouter = z.strictObject({
  name: z.string().nullable().meta({ description: 'Make and model, or make, as far as it was recognised.', examples: ['NETGEAR R7000'] }),
  vendor: z.string().nullable().meta({ examples: ['netgear'] }),
  address: z.string().meta({ examples: ['192.168.1.1'] }),
  adminUrl: z.string().nullable().meta({ description: "The router's settings page.", examples: ['http://192.168.1.1/'] }),
  internetAddress: z.string().nullable().meta({ examples: ['203.0.113.7'] }),
  methods: z.array(z.string()).meta({ description: 'Ways it forwards ports on request.', examples: [['UPnP']] }),
  forwarding: z.enum(['automatic', 'manual', 'unsupported']),
  forwardTo: z.strictObject({ address: z.string(), port: z.number().int() }),
  externalPort: z.number().int().meta({ examples: [9001] }),
  steps: z.array(z.string()).meta({ description: 'How to set up the forwarding by hand on this make of router.' }),
  note: z.string().nullable(),
});

export const MachineNetwork = z
  .strictObject({
    situation: z.enum(['behind_router', 'public_address', 'double_nat', 'carrier_nat', 'vpn']),
    localAddress: z.string().meta({ examples: ['192.168.1.20'] }),
    port: z.number().int().meta({ examples: [9001] }),
    externalPort: z.number().int().meta({ examples: [9001] }),
    publicAddress: z.string().nullable().meta({ examples: ['203.0.113.7'] }),
    routers: z.array(MachineRouter).meta({ description: 'Nearest first.' }),
    explanation: z.array(z.string()).meta({ description: 'What stands in the way besides port forwarding, in paragraphs.' }),
    reportedAt: timestamp,
  })
  .nullable()
  .meta({
    description:
      'What `n-dexed install` reported about the machine\'s network when it registered, unverified: the basis of the ' +
      'port forwarding help on the machines page. `null`: it reported nothing.',
  });

export const Machine = z.strictObject({
  id: z.string().meta({ examples: ['mach_3f9c0a1b7d2e4c5f6a7b'] }),
  object: z.literal('machine'),
  name: z.string().meta({ examples: ['studio'] }),
  endpoint: z.string().meta({ description: 'Origin of the machine\'s n-dexed server.', examples: ['https://gpu.example.com:9001'] }),
  enabled: z.boolean().meta({ description: 'A disabled machine receives no requests and no health checks.' }),
  serveNetwork: z.boolean().meta({
    description:
      "Whether the machine also serves other accounts' requests over the network while it is idle. They pay for them, " +
      'and only models with a published parameter count are offered. Off unless turned on.',
    examples: [false],
  }),
  status: MachineStatus,
  busy: z.boolean().meta({ description: 'Whether a request holds the machine right now.', examples: [false] }),
  models: z.array(z.string()).meta({
    description: 'Models the machine reported at its last successful check. Requests are routed by this list.',
    examples: [['qwen2.5-0.5b']],
  }),
  published: z
    .strictObject({
      publishedAt: timestamp,
      models: z.array(PublishedModel),
    })
    .nullable()
    .meta({ description: 'The models the machine last published about itself, with their details. `null`: it never has.' }),
  auth: z.strictObject({
    type: z.enum(['mtls', 'bearer']),
    caCert: Certificate.nullable().meta({ description: 'The authority trusted for the machine\'s certificate. `null`: public authorities.' }),
    clientCert: Certificate.nullable().meta({ description: 'The certificate the control plane presents (mtls only).' }),
  }).meta({ description: 'Public details of the credentials. Secrets are never returned.' }),
  health: z.strictObject({
    lastCheckedAt: timestamp.nullable(),
    lastOnlineAt: timestamp.nullable(),
    lastError: z.string().nullable().meta({
      description: 'Why the last check or request failed. null after a check passes.',
      examples: ['connection refused: is n-dexed serving on that port?'],
    }),
    couldNotConnect: z.boolean().meta({
      description:
        'Whether the last failure was a connection that could not be made at all (refused, or nothing answered), ' +
        'as when no port forwarding leads to the machine.',
    }),
    consecutiveFailures: count,
  }),
  network: MachineNetwork,
  usage: z
    .strictObject({
      requests: count,
      promptTokens: count,
      completionTokens: count,
      totalTokens: count,
      nonBillableRequests: count.meta({ description: 'Of the requests, those that are not billable: sent from the playground.' }),
      nonBillableTokens: count.meta({ description: 'Of the tokens, those that are not billable.' }),
      lastUsedAt: timestamp.nullable(),
    })
    .meta({ description: 'Lifetime totals, playground requests included.' }),
  createdAt: timestamp,
  updatedAt: timestamp,
  deletedAt: timestamp.optional(),
});

export const MachineList = z.strictObject({ object: z.literal('list'), data: z.array(Machine) });

export const AdminMachine = Machine.extend({
  owner: z.strictObject({
    id: z.string().meta({ examples: ['acct_5d1e2f3a4b5c6d7e8f90'] }),
    email: z.string().nullable().meta({ description: "The owner's address. `null`: the account no longer exists.", examples: ['ada@example.com'] }),
    name: z.string().nullable().meta({ examples: ['Ada'] }),
  }).meta({ description: 'The account the machine is registered to.' }),
});

export const AdminMachineList = z.strictObject({ object: z.literal('list'), data: z.array(AdminMachine) });

export const AdminUser = z.strictObject({
  id: z.string().meta({ examples: ['acct_5d1e2f3a4b5c6d7e8f90'] }),
  object: z.literal('user'),
  email: z.string().meta({ examples: ['ada@example.com'] }),
  name: z.string().meta({ examples: ['Ada'] }),
  emailVerifiedAt: timestamp.nullable().meta({ description: 'When the address was confirmed. `null`: not yet.' }),
  pendingEmail: z.string().nullable().meta({ description: 'A new address waiting to be confirmed, if any.' }),
  admin: z.boolean().meta({ description: 'Whether the account administers this service.' }),
  balanceMicros: z.number().int().meta({ description: 'Credit for the network, in micros (millionths of a dollar). The last request before it runs out can take it a little below zero.' }),
  payoutAccount: z.boolean().meta({
    description: 'Whether it has a Stripe account to be paid its earnings through, made when it started setting up payouts. Whether Stripe has all it needs is on the account\'s own Earnings page.',
  }),
  machines: count.meta({ description: 'Machines registered to it, not counting removed ones.' }),
  onlineMachines: count.meta({ description: 'Of those, how many are online.' }),
  createdAt: timestamp.meta({ description: 'When it signed up.' }),
});

export const AdminUserList = z.strictObject({ object: z.literal('list'), data: z.array(AdminUser) });

export const AdminEmail = z.strictObject({
  id: z.string().meta({ examples: ['email_0a1b2c3d4e5f60718293'] }),
  object: z.literal('email'),
  kind: z.enum(EMAIL_KINDS).meta({
    description:
      'What it was: `verify_email` (a new account\'s address), `confirm_new_email` (a change of address), `password_reset`, `password_changed`, ' +
      '`email_changed` (to the old address, once a change is confirmed), `sales_inquiry` (the form for companies), `daily_report`, ' +
      '`user_message` (an account wrote to the administrators), `message_reply` (an administrator answered an account) ' +
      'or `welcome` (the welcome email, which each confirmed account gets once).',
  }),
  to: z.string().meta({ examples: ['ada@example.com'] }),
  accountId: z.string().nullable().meta({ description: 'The account it was about: for a `user_message`, the account that wrote. `null` for sales inquiries and daily reports.' }),
  status: z.enum(['sent', 'failed']).meta({ description: '`sent`: the mail service accepted it, which does not mean it arrived. `failed`: it refused or could not be reached.' }),
  error: z.string().nullable().meta({ description: 'For a failed email, the mail service\'s error name.', examples: [null, 'MessageRejected'] }),
  sentAt: timestamp,
});

export const AdminEmailList = z.strictObject({
  object: z.literal('list'),
  days: count.meta({ description: 'The days asked for.' }),
  since: timestamp.meta({ description: 'The start of those days: the emails listed were sent at or after it.' }),
  truncated: z.boolean().meta({ description: `Whether there were more emails in those days than the most one answer lists (${EMAIL_LIST_MAX.toLocaleString('en-US')}), which are the newest.` }),
  data: z.array(AdminEmail),
});

// ---- the welcome email ----

export const WelcomeEmail = z.strictObject({
  object: z.literal('welcome_email'),
  subject: z.string().meta({ examples: ['Welcome to n-dexed cloud'] }),
  confirmed: count.meta({ description: 'Accounts with a confirmed address.' }),
  welcomed: count.meta({ description: 'Of those, the ones that have had the welcome email.' }),
  waiting: count.meta({ description: 'Of those, the ones that have not, and have not unsubscribed: sending it reaches these.' }),
  unsubscribed: count.meta({ description: 'Of the confirmed accounts, the ones that unsubscribed from emails like it. Those that have not had it never get it.' }),
  sending: z.boolean().meta({ description: 'Whether the server that answered is sending it now. Another server of the service may be.' }),
});

export const WelcomeEmailSend = WelcomeEmail.extend({
  queued: count.meta({ description: 'The accounts this request started sending it to: 0 when none is waiting, or when this server is sending it already.' }),
});

export const WelcomeEmailTest = z.strictObject({
  object: z.literal('welcome_email_test'),
  to: z.string().meta({ description: 'Your own address, where it was sent.', examples: ['root@example.com'] }),
});

// ---- unsubscribing ----

export const EmailSubscription = z.strictObject({
  object: z.literal('email_subscription'),
  email: z.string().meta({ description: 'The address of the account the link is for.', examples: ['ada@example.com'] }),
  subscribed: z.boolean().meta({
    description:
      'Whether the account gets the emails it can do without, such as the welcome email. Emails about the account, such as password resets and answers to its messages, it always gets.',
  }),
});

// ---- conversations with the administrators ----

const author = z.enum(['user', 'admin']);

export const Conversation = z.strictObject({
  id: z.string().meta({ examples: ['conv_4e5f60718293a4b5c6d7'] }),
  object: z.literal('conversation'),
  subject: z.string().meta({ examples: ['Payouts to a bank in Canada'] }),
  messages: count.meta({ description: `How many messages it holds, at most ${CONVERSATION_MAX_MESSAGES}.` }),
  lastFrom: author.meta({ description: 'Who wrote the latest message: `user`, the account, or `admin`, the n-dexed team.' }),
  lastMessageAt: timestamp,
  unread: z.boolean().meta({ description: 'Whether the latest message is an answer you have not opened yet. Getting the conversation opens it.' }),
  createdAt: timestamp,
});

export const ConversationMessage = z.strictObject({
  id: z.string().meta({ examples: ['msg_0a1b2c3d4e5f60718293'] }),
  object: z.literal('message'),
  from: author.meta({ description: '`user`: written by the account. `admin`: an answer from the n-dexed team.' }),
  body: z.string().meta({ examples: ['Can my earnings be paid to a bank in Canada?'] }),
  createdAt: timestamp,
});

export const ConversationList = z.strictObject({ object: z.literal('list'), data: z.array(Conversation) });

export const ConversationDetail = z.strictObject({
  conversation: Conversation,
  messages: z.array(ConversationMessage).meta({ description: 'Oldest first.' }),
});

export const ConversationMessageResult = z.strictObject({ conversation: Conversation, message: ConversationMessage });

export const AdminConversation = Conversation.omit({ unread: true }).extend({
  account: z
    .strictObject({
      id: z.string().meta({ examples: ['acct_5d1e2f3a4b5c6d7e8f90'] }),
      email: z.string().nullable().meta({ description: 'Its address now. `null`: the account no longer exists.', examples: ['ada@example.com'] }),
      name: z.string().nullable().meta({ examples: ['Ada'] }),
    })
    .meta({ description: 'The account that wrote.' }),
  readByUserAt: timestamp.nullable().meta({ description: 'When the account last opened the conversation, which marks the answers before it read.' }),
});

export const AdminConversationMessage = ConversationMessage.extend({
  author: z.string().nullable().meta({
    description: "For an administrator's answer, the address of the administrator who wrote it, or `null` if that account no longer exists. `null` for the account's own messages.",
    examples: [null, 'root@example.com'],
  }),
});

export const AdminConversationList = z.strictObject({
  object: z.literal('list'),
  truncated: z.boolean().meta({ description: `Whether there were more conversations than the most one answer lists (${CONVERSATION_LIST_MAX.toLocaleString('en-US')}), which are those with the latest messages.` }),
  data: z.array(AdminConversation),
});

export const AdminConversationDetail = z.strictObject({
  conversation: AdminConversation,
  messages: z.array(AdminConversationMessage).meta({ description: 'Oldest first.' }),
});

export const AdminConversationMessageResult = z.strictObject({ conversation: AdminConversation, message: AdminConversationMessage });

export const RegisteredMachine = z.strictObject({
  machine: Machine,
  machineApiKey: z.string().optional().meta({
    description: 'Only when a bearer key was generated: start n-dexed with `NDEXED_API_KEY` set to it. Shown only once.',
  }),
  note: z.string().optional(),
});

export const UpdatedMachine = z.strictObject({
  machine: Machine,
  machineApiKey: z.string().optional().meta({ description: 'Only when new bearer credentials had a key generated. Shown only once.' }),
});

// ---- usage ----

const totals = {
  requests: count,
  errors: count.meta({ description: 'Requests that did not complete: machine errors, broken connections, client disconnects.' }),
  promptTokens: count,
  completionTokens: count,
  totalTokens: count,
  durationMs: count.meta({ description: 'Sum of request durations. Divide by requests for the average.' }),
  nonBillableRequests: count.meta({
    description:
      'Of the requests, those that are not billable: sent from the playground to your own machines. They are counted ' +
      'here like any other, and earn nothing. Billable figures are the totals less the non-billable ones.',
  }),
  nonBillablePromptTokens: count,
  nonBillableCompletionTokens: count,
  nonBillableTokens: count,
  networkRequests: count.meta({
    description:
      "Of the requests, those that went over the network: for your account, those you sent to other accounts' machines; " +
      'for a machine, those it served for other accounts.',
  }),
  networkTokens: count.meta({ description: 'The prompt and completion tokens of those requests.' }),
  costMicros: count.meta({
    description: 'What those requests cost, in micros (millionths of a dollar): paid from your credit, or paid for your machine\'s work.',
  }),
};

export const UsageTotals = z.strictObject(totals);

export const UsageBucket = z.strictObject({
  period: z.string().meta({ description: 'UTC day (YYYY-MM-DD) or hour (YYYY-MM-DDTHH).', examples: ['2026-12-12'] }),
  ...totals,
});

const day = z.string().meta({ examples: ['2026-12-12'] });

export const MachineUsage = z.strictObject({
  object: z.literal('usage'),
  machineId: z.string(),
  granularity: z.enum(['day', 'hour']),
  from: day,
  to: day,
  totals: UsageTotals,
  buckets: z.array(UsageBucket).meta({ description: 'Periods without requests are left out.' }),
});

export const RequestOutcome = z.enum(['completed', 'upstream_error', 'upstream_failed', 'client_closed']).meta({
  description:
    'completed: the machine answered 2xx and the client got it all. upstream_error: the machine answered with an error. ' +
    'upstream_failed: the connection to the machine broke or timed out. client_closed: the client disconnected first.',
});

const tierId = z.enum(['small', 'medium', 'large', 'frontier']);

export const RequestRecord = z.strictObject({
  requestId: z.string().meta({ examples: ['req_8e7d6c5b4a3928170615'] }),
  accountId: z.string().optional().meta({
    description: "The account that sent it. Left out of a machine's requests for those another account sent over the network.",
  }),
  machineId: z.string().optional().meta({
    description: "The machine that served it. Left out for your requests that another account's machine served over the network.",
  }),
  apiKeyId: z.string().optional().meta({
    description: "The API key used, if the request was made with one. Left out of a machine's requests for those sent over the network.",
  }),
  model: z.string().optional(),
  route: z.enum(['chat.completions', 'completions']),
  stream: z.boolean(),
  source: z.enum(['api', 'playground']).meta({
    description: 'api: sent by a program. playground: sent from the playground page to one of your own machines.',
  }),
  billable: z.boolean().meta({
    description: '`false` for playground requests: counted as usage, but nobody is billed for them and they earn nothing.',
  }),
  outcome: RequestOutcome,
  httpStatus: z.number().int().meta({ description: 'Status sent to the client. 499: the client disconnected.' }),
  promptTokens: count,
  completionTokens: count,
  totalTokens: count,
  usageReported: z.boolean().meta({
    description:
      'Whether the token counts are real figures: sent by the machine in its response, or reported later with ' +
      '`POST /v1/requests/{requestId}/usage`. `false` when the machine sent none, such as when the client disconnected ' +
      'mid-stream: `completionTokens` then counts streamed chunks (about one token each) and `promptTokens` is 0, or for ' +
      'a network request an estimate: a token for every 4 bytes of the request.',
  }),
  reportedAt: timestamp.optional().meta({ description: 'When the counts were last reported with `POST /v1/requests/{requestId}/usage`.' }),
  startedAt: timestamp,
  durationMs: count,
  timeToFirstByteMs: count.optional(),
  network: z.literal(true).optional().meta({ description: "Present when another account's machine served the request, over the network." }),
  tier: tierId.optional().meta({ description: 'For a network request: the size of the model that answered, which set the price.' }),
  costMicros: count.optional().meta({
    description:
      "For a network request: what it cost, in micros (millionths of a dollar), taken from the caller's credit. " +
      "A machine's error or failure costs nothing.",
  }),
});

export const RequestList = z.strictObject({
  object: z.literal('list'),
  data: z.array(RequestRecord),
  nextCursor: z.string().nullable().meta({ description: 'Pass as cursor for the next page. null on the last page.' }),
});

export const MachineUsageShare = z.strictObject({
  machineId: z.string(),
  name: z.string(),
  status: MachineStatus,
  ...totals,
});

export const AccountUsage = z.strictObject({
  object: z.literal('usage'),
  from: day,
  to: day,
  totals: UsageTotals,
  daily: z.array(UsageBucket),
  machines: z.array(MachineUsageShare).meta({
    description: 'Each machine\'s totals for the range. Deleted machines appear if they served requests in it.',
  }),
});

// ---- earnings ----

const month = z.string().meta({ examples: ['2026-12'] });
const microDollars = z.string().regex(/^\d+\.\d{6}$/).meta({ description: 'US dollars, exactly, with six decimals.', examples: ['12.345678'] });
const micros = count.meta({ description: 'The same, in micros (millionths of a dollar).' });
const earned = {
  requests: count.meta({ description: 'Requests your machines served for other accounts, over the network.' }),
  tokens: count.meta({ description: 'Their prompt and completion tokens.' }),
  charged: microDollars.meta({ description: 'What the accounts that sent them paid, in dollars.' }),
  chargedMicros: micros,
  earnings: microDollars.meta({
    description: "Your share of that: each machine's day, times the owner's share, rounded down to a millionth of a dollar, then added up.",
  }),
  earningsMicros: micros,
};

export const MachineEarnings = z.strictObject({
  machineId: z.string(),
  name: z.string(),
  status: MachineStatus,
  ...earned,
});

export const MonthEarnings = z.strictObject({
  month,
  ...earned,
  machines: z.array(MachineEarnings).meta({
    description:
      'Highest earnings first: each machine that served requests for others in the month, and each other machine that existed then and is not deleted.',
  }),
});

export const Earnings = z.strictObject({
  object: z.literal('earnings'),
  currency: z.literal('usd'),
  ownerSharePercent: count.meta({ description: "A machine owner's share of what is paid for the requests their machines serve, in percent.", examples: [95] }),
  from: month,
  to: month,
  totals: z.strictObject(earned),
  months: z.array(MonthEarnings).meta({ description: 'Every month of the range, oldest first, including those without requests.' }),
});

// ---- payouts ----

export const PayoutStatus = z.enum(['pending', 'paid', 'failed']).meta({
  description:
    "pending: being transferred now. paid: transferred to your Stripe account, which pays it into your bank on Stripe's schedule. " +
    "failed: Stripe refused the transfer; its amount is owed again and paid with a later month's payout.",
});

export const Payout = z.strictObject({
  id: z.string().meta({ description: '`po_` and the month it was paid in.', examples: ['po_202612'] }),
  object: z.literal('payout'),
  amount: z.string().regex(/^\d+\.\d{2}$/).meta({ examples: ['31.40'] }),
  amountMicros: count,
  currency: z.literal('usd'),
  status: PayoutStatus,
  through: day.meta({ description: 'It pays earnings up to and including this day (UTC), less what earlier payouts paid.' }),
  failureCode: z.string().nullable().meta({ description: "When it failed: Stripe's error code, such as `balance_insufficient`." }),
  createdAt: timestamp,
  paidAt: timestamp.nullable(),
});

export const PayoutSetupStatus = z.enum(['not_started', 'needs_information', 'pending', 'active', 'restricted', 'unknown']).meta({
  description:
    'not_started: payouts are not set up. needs_information: Stripe needs more details from you. pending: Stripe is checking them. ' +
    "active: ready to be paid. restricted: Stripe doesn't let your account receive payouts now; its pages say why. unknown: Stripe could not be asked just now.",
});

const balanceAmount = (description: string) => microDollars.meta({ description });
export const Payouts = z.strictObject({
  object: z.literal('payouts'),
  enabled: z.boolean().meta({ description: 'Whether this server makes payouts. When false, the other fields are null and payouts is what was paid before.' }),
  currency: z.literal('usd'),
  setup: z
    .strictObject({
      status: PayoutSetupStatus,
      actionRequired: z.boolean().meta({ description: "You have something to do on Stripe's pages: `POST /v1/payouts/onboarding` leads there." }),
    })
    .nullable(),
  schedule: z
    .strictObject({
      day: count.meta({ description: 'The day of each month (UTC) payouts are made.', examples: [1] }),
      nextDate: day.meta({ description: 'The next payout day.' }),
      minimum: z.string().meta({ description: 'The least a payout can be, in dollars. Less waits for a later month.', examples: ['25.00'] }),
      minimumMicros: count,
      holdDays: count.meta({ description: 'Days earnings wait before they can be paid out.', examples: [30] }),
    })
    .nullable(),
  balance: z
    .strictObject({
      earned: balanceAmount('Everything your machines have earned.'),
      earnedMicros: micros,
      held: balanceAmount('Earned in the last holdDays days (and today): not payable yet.'),
      heldMicros: micros,
      available: balanceAmount('Past the hold and not paid out yet. The next payout pays it, rounded down to the cent, if it is at least the minimum.'),
      availableMicros: micros,
      inProgress: balanceAmount('In payouts being made now.'),
      inProgressMicros: micros,
      paidOut: balanceAmount('Paid out so far.'),
      paidOutMicros: micros,
    })
    .nullable(),
  payouts: z.array(Payout).meta({ description: 'Every payout, newest first: at most one a month.' }),
});

export const PayoutLink = z.strictObject({
  object: z.literal('payout_link'),
  url: z.string().meta({ description: "A Stripe page. It works once, for a few minutes: send the person there at once.", examples: ['https://connect.stripe.com/…'] }),
  expiresAt: timestamp.nullable(),
});

// ---- inference ----

export const Model = z.strictObject({
  id: z.string().meta({ examples: ['qwen2.5-0.5b'] }),
  object: z.literal('model'),
  created: z.number().int().meta({ description: 'Unix time the first machine serving it was registered.' }),
  owned_by: z.literal('n-dexed'),
  machines: count.meta({ description: 'How many of your online machines serve it.' }),
  networkMachines: count.meta({
    description: "How many other accounts' machines serve it over the network, paid from your credit, with a parameter count published.",
  }),
  tier: tierId.nullable().meta({
    description: 'Its size by the parameter count published for it, which sets its price on the network. `null`: none published.',
  }),
});

export const ModelList = z.strictObject({ object: z.literal('list'), data: z.array(Model) });

const TokenUsage = z.looseObject({ prompt_tokens: count, completion_tokens: count, total_tokens: count });
const finishReason = z.enum(['stop', 'length']).meta({ description: '`stop`: the model finished or hit a stop sequence. `length`: `max_tokens` reached.' });

const OutputFile = z
  .looseObject({
    filename: z.string().meta({ examples: ['response.pdf'] }),
    mime_type: z.string().optional().meta({ examples: ['application/pdf'] }),
    bytes: count.optional().meta({ description: "The file's size." }),
    file_data: z.string().optional().meta({ description: 'The file, base64-encoded.' }),
    text: z.string().optional().meta({
      description:
        'What the model wrote for the file: the Markdown of a document, or the CSV of a spreadsheet. The reply\'s content is a few sentences about the file, ' +
        'so a chat app sends this back as the assistant\'s message in later requests, for the model to change the file when asked.',
    }),
    notes: z
      .array(z.string())
      .optional()
      .meta({ description: "What the file could not keep, such as characters a PDF's fonts lack. Only when there are any." }),
    error: z
      .string()
      .optional()
      .meta({ description: 'Why there is no file, such as an answer with no data for a spreadsheet. Then there is no file_data.' }),
  })
  .meta({ description: 'The reply as a file, when the request had output_file: with format auto, only when the last user message asked for one.' });

const LearnedMemory = z
  .looseObject({
    learned: z.array(z.string()).meta({
      description: 'New facts the last user message stated about its sender, such as `The user is a nurse`, which the cloud keeps. Empty when there are none.',
    }),
  })
  .meta({ description: 'An n-dexed extension: what the model learned for memory. Only for requests with memory, from machines with a recent n-dexed.' });

const WebSources = z
  .array(z.looseObject({ title: z.string().optional(), url: z.string() }))
  .meta({
    description:
      'An n-dexed extension: the web pages the model read for the reply, which it cites by number: [1] is the first. ' +
      'Only when the model read the web.',
  });

export const ChatCompletion = z.looseObject({
  id: z.string().meta({ examples: ['chatcmpl-4f1c…'] }),
  object: z.literal('chat.completion'),
  created: z.number().int(),
  model: z.string(),
  choices: z.array(
    z.looseObject({
      index: z.number().int(),
      message: z.looseObject({
        role: z.literal('assistant'),
        content: z.string(),
        file: OutputFile.optional(),
        sources: WebSources.optional(),
        memory: LearnedMemory.optional(),
      }),
      finish_reason: finishReason,
    }),
  ),
  usage: TokenUsage,
});

export const ChatCompletionChunk = z.looseObject({
  id: z.string(),
  object: z.literal('chat.completion.chunk'),
  created: z.number().int(),
  model: z.string(),
  choices: z
    .array(
      z.looseObject({
        index: z.number().int(),
        delta: z
          .looseObject({
            role: z.literal('assistant').optional(),
            content: z.string().optional(),
            file_progress: z
              .looseObject({
                format: z.enum(['docx', 'pdf', 'csv', 'tsv', 'text']),
                filename: z.string().optional().meta({ description: 'When it is known before the file is made.' }),
                tokens: count.meta({ description: 'Tokens of the file the model has written.' }),
              })
              .optional()
              .meta({ description: 'The model is writing the file, whose text is not sent: how far it has got. About twice a second.' }),
            file: OutputFile.optional(),
            sources: WebSources.optional().meta({ description: 'The web pages the model read, in a chunk of their own after the first.' }),
            memory: LearnedMemory.optional().meta({ description: 'What the model learned, in a chunk of its own before the last.' }),
          })
          .meta({
            description:
              'With output_file, the model writes the file first, which `file_progress` chunks follow; the file comes in a chunk of its own, then the reply: a few sentences about it.',
          }),
        finish_reason: finishReason.nullable(),
      }),
    )
    .meta({ description: 'One choice; empty in the usage chunk.' }),
  usage: TokenUsage.optional().meta({ description: 'Only in the last chunk, and only if stream_options.include_usage was set.' }),
});

export const Completion = z.looseObject({
  id: z.string().meta({ examples: ['cmpl-9a2b…'] }),
  object: z.literal('text_completion'),
  created: z.number().int(),
  model: z.string(),
  choices: z.array(
    z.looseObject({
      index: z.number().int(),
      text: z.string(),
      logprobs: z.null(),
      finish_reason: finishReason.nullable(),
    }),
  ),
  usage: TokenUsage.optional().meta({ description: 'Always in non-streaming responses.' }),
});

// Request bodies for the inference endpoints. The control plane does not
// validate these: it reads model, stream and stream_options and relays the
// body, and the machine (n-dexed) checks the rest. Unknown fields are ignored.

const generation = {
  model: z.string().optional().meta({
    description:
      'A model id from GET /v1/models, or a size: `small`, `medium`, `large` or `frontier` (see /pricing), answered by ' +
      'any model of that size. Your own machines answer first, free. When none of them can, machines other accounts ' +
      "run on the network do, paid from your credit at the price of the answering model's size. Omit it, or send " +
      '"auto", to use any of your own machines.',
    examples: ['qwen2.5-0.5b', 'medium'],
  }),
  stream: z.boolean().default(false).meta({ description: 'Send the answer as server-sent events while it is generated.' }),
  stream_options: z
    .looseObject({ include_usage: z.boolean().optional().meta({ description: 'Add a final chunk with token usage.' }) })
    .optional(),
  max_tokens: z.number().int().min(1).optional().meta({
    description: 'Most tokens to generate. Without it, generation goes on until the model stops or its context is full.',
  }),
  max_completion_tokens: z.number().int().min(1).optional().meta({ description: 'Same as max_tokens, and takes precedence.' }),
  temperature: z.number().min(0).max(5).optional(),
  top_p: z.number().gt(0).max(1).optional(),
  top_k: z.number().int().min(0).optional().meta({ description: '0 turns it off.' }),
  min_p: z.number().min(0).max(1).optional(),
  repeat_penalty: z.number().gt(0).optional().meta({ description: '1 turns it off. Also accepted as repetition_penalty.' }),
  seed: z.number().int().optional().meta({ description: 'Fixes sampling, for repeatable output. Random by default.' }),
  stop: z
    .union([z.string(), z.array(z.string()).max(16)])
    .optional()
    .meta({ description: 'Up to 16 sequences that end generation.' }),
  n: z.literal(1).optional().meta({ description: 'Choices to generate. Only 1 is supported.' }),
};

const TextPart = z.object({ type: z.literal('text'), text: z.string() });

const FilePart = z
  .object({
    type: z.literal('file'),
    file: z.object({
      filename: z.string().optional().meta({ description: 'Shown to the model with the file.', examples: ['notes.txt'] }),
      file_data: z.string().meta({
        description: "The file's contents, base64-encoded: plain, or as a data URL such as `data:text/plain;base64,…` or `data:application/pdf;base64,…`.",
      }),
    }),
  })
  .meta({
    description:
      'A text file, such as code, Markdown, CSV, JSON or a log, in UTF-8 or UTF-16 with a byte-order mark; a PDF, ' +
      'which the machine reads for the text on its pages, with a line such as `--- Page 2 ---` before each page; or a spreadsheet, ' +
      'from Excel (.xlsx, .xlsm, .xls) or in OpenDocument format (.ods), which it reads as a line such as `--- Sheet: Sales ---` ' +
      'before each sheet\'s rows in CSV, with cells as the spreadsheet shows them and dates in ISO 8601. ' +
      'It reaches the model with its name, before or after the text parts as you order them, and counts toward the context window. ' +
      'Word and PowerPoint files and images are refused, and so is `file_id`: there is no Files API. A PDF or spreadsheet that needs a password to open, ' +
      'or a PDF with no text, such as scanned pages, is refused with a message that says so. ' +
      'A machine whose n-dexed is too old to read files, PDFs or spreadsheets answers 400.',
  });

export const ChatMessage = z.object({
  role: z.enum(['system', 'developer', 'user', 'assistant']),
  content: z
    .union([z.string(), z.array(z.union([TextPart, FilePart])), z.null()])
    .meta({ description: 'Text, or an array of parts: text, and text files, PDFs and spreadsheets. Images and tool calls are not supported.' }),
});

const OutputFileRequest = z
  .object({
    format: z
      .enum(['docx', 'pdf', 'csv', 'tsv', 'text', 'auto'])
      .optional()
      .meta({
        description:
          'docx, pdf, csv and tsv convert the reply; text keeps it as the model wrote it. Without a format, the filename decides: ' +
          'a name that does not end in .docx, .pdf, .csv or .tsv gets text. Give a format, a filename or both.\n\n' +
          'auto is for chat apps: the reply comes as a file only when the last user message asks for one, in its own words rather than ' +
          'any files sent with it, as in "write a cover letter as a Word document", "make it a PDF" or "put this in a spreadsheet". ' +
          'The file is named after the document\'s title, or as the message says ("save it as plan.docx"). A message that names a format ' +
          'without asking for a file, as in "can you make Word documents?", gets a note in the prompt saying what the user can ask for. ' +
          'auto takes no filename. Machines from before auto answer 400.',
      }),
    filename: z
      .string()
      .optional()
      .meta({
        description: "The name the file comes with. Default: response.<format>, or response.txt for text. With a format, it has to end in that format's extension.",
        examples: ['report.pdf'],
      }),
    paper: z
      .enum(['letter', 'a4'])
      .optional()
      .meta({ description: "Page size of Word documents and PDFs. Default: the machine's." }),
  })
  .meta({
    description:
      'An n-dexed extension: the reply comes as a file, in message.file, base64-encoded: a Word document or PDF made from the Markdown the model writes, ' +
      'a spreadsheet from its table or CSV, or a text file. For a document or spreadsheet, the machine adds a sentence to the last user message saying what the reply will become; ' +
      'it counts toward prompt_tokens. Once the file is made, the model is asked to tell the user what it holds: message.content is those few sentences, ' +
      'and message.file.text is what the model wrote for the file. Their tokens count too. ' +
      'A machine whose n-dexed is too old for files ignores the field and replies without message.file; one from before descriptions puts the file\'s text in message.content.',
  });

export const ChatCompletionRequest = z.looseObject({
  ...generation,
  messages: z.array(ChatMessage).min(1),
  output_file: OutputFileRequest.optional(),
  web: z.boolean().optional().meta({
    description:
      'An n-dexed extension: false answers without the web. Otherwise machines with a recent n-dexed, yours and those on the network, read the web for the model: ' +
      'the pages the last user message links to, or what a web search finds when the message asks about something current. ' +
      'The reply lists them in message.sources.',
  }),
  memory: z
    .union([
      z.literal(false),
      z.looseObject({
        facts: z.array(z.string()).max(100).meta({ description: 'Up to 100 facts, each up to 300 bytes.' }),
        learn: z.boolean().optional().meta({ description: 'Ask the model what it learned, in message.memory.learned.' }),
      }),
    ])
    .optional()
    .meta({
      description:
        "An n-dexed extension. Without it, the request gets the account's memory: the facts the models learned in the account's earlier API chats, " +
        "for the request's `user` if it names one. The machine puts them in the system prompt. After the reply, it asks the model which new lasting facts the last user message stated, " +
        'such as a name, a job or how the user likes answers. They come back in message.memory.learned, and the cloud keeps them. ' +
        'The question\'s tokens count, and are billed on the network. false leaves memory out of this request. An object sends your own facts, and the cloud keeps nothing from the request. ' +
        'Facts go to the machine that answers, which may be another account\'s on the network. Machines with an older n-dexed ignore memory.',
    }),
  user: z.string().optional().meta({
    description:
      'Names the person an app talks to, as in the OpenAI API. Each user gets a memory of their own within the account, and requests without a user share the account\'s. At most 256 bytes.',
    examples: ['user-1842'],
  }),
});

export const CompletionRequest = z.looseObject({
  ...generation,
  prompt: z.union([z.string(), z.array(z.string()).length(1)]).meta({ description: 'A string, or an array holding one string.' }),
});

// ---- downloads ----

const sha256 = z
  .string()
  .regex(/^[0-9a-f]{64}$/)
  .nullable()
  .meta({ description: 'SHA-256 of the file, in hex. Given for the latest version; for others, see its checksums file.' });

export const ReleaseFile = z.strictObject({
  name: z.string().meta({ description: 'The file name.', examples: ['n-dexed-0.1.1-darwin-arm64'] }),
  path: z.string().meta({ description: 'Names the file to `GET /v1/downloads/link`.', examples: ['0.1.1/n-dexed-0.1.1-darwin-arm64'] }),
  kind: z.enum(['binary', 'checksums']).meta({ description: '`binary`: the program. `checksums`: SHA256SUMS of the version.' }),
  platform: z
    .string()
    .nullable()
    .meta({ description: 'For a binary, its operating system and CPU as `os-arch`.', examples: ['darwin-arm64'] }),
  label: z.string().meta({ description: 'For people.', examples: ['macOS (Apple Silicon)'] }),
  size: count.meta({ description: 'Bytes.' }),
  sha256,
});

export const Release = z.strictObject({
  version: z.string().meta({ examples: ['0.1.1'] }),
  published: timestamp.meta({ description: 'When the version was complete.' }),
  files: z.array(ReleaseFile).meta({ description: 'The binaries, in platform order, then the checksums.' }),
});

export const ReleaseCatalog = z.strictObject({
  latest: z.string().nullable().meta({ description: 'The newest version; null before the first is published.', examples: ['0.1.1'] }),
  releases: z.array(Release).meta({ description: 'Newest first.' }),
});

export const DownloadLink = z.strictObject({
  url: z.string().meta({ description: 'Downloads the file. It needs no credentials, and works until `expiresAt`.' }),
  expiresAt: timestamp,
  version: z.string().meta({ examples: ['0.1.1'] }),
  name: z.string().meta({ description: 'The name the file is saved under.', examples: ['n-dexed-0.1.1-darwin-arm64'] }),
  path: z.string().meta({ examples: ['0.1.1/n-dexed-0.1.1-darwin-arm64'] }),
  platform: z.string().nullable().meta({ examples: ['darwin-arm64'] }),
  size: count.meta({ description: 'Bytes.' }),
  sha256,
});

export const DownloadCode = z.strictObject({
  code: z.string().meta({ description: 'Lets `GET /v1/downloads/file` download without credentials, until `expiresAt`.', examples: ['tbqx3k.Xr3vN0aB4c5d6e7f8g9h0i'] }),
  expiresAt: timestamp,
  command: z.string().meta({
    description: 'The command that installs n-dexed on macOS or Linux with the code: it runs the install script, `/install.sh`.',
    examples: ['curl -fsSL https://example.com/install.sh | sh -s -- tbqx3k.Xr3vN0aB4c5d6e7f8g9h0i'],
  }),
});

// ---- private AI: routers and their customers ----

const machineCount = count.meta({ description: 'Machines enrolled in the routers that count: those that reported in the last 24 hours.', examples: [12] });

export const MachineCountReceipt = z.strictObject({
  object: z.literal('router_report'),
  routerId: z.string().meta({ examples: ['k3h8q2m4zt'] }),
  machines: count.meta({ description: 'What this router reported.', examples: [5] }),
  customerMachines: machineCount,
});

export const Customer = z.strictObject({
  id: z.string().meta({ examples: ['cust_7a1b2c3d4e5f60718293'] }),
  object: z.literal('customer'),
  name: z.string().meta({ examples: ['Analytical Engines Ltd'] }),
  contactEmail: z.string().nullable().meta({ examples: ['it@example.com'] }),
  notes: z.string().nullable().meta({ examples: ['Pilot: 40 machines in the London office.'] }),
  status: z.enum(['active', 'suspended']).meta({
    description: "suspended: the license key is refused, so the customer's routers can neither report nor download n-dexed.",
    examples: ['active'],
  }),
  licensePrefix: z.string().meta({ description: 'The first 12 characters of the license key, to recognise it.', examples: ['ndr_Qm9vX2Jh'] }),
  machines: machineCount,
  routers: count.meta({ description: 'Routers that reported in the last 24 hours.', examples: [1] }),
  lastReportAt: timestamp.nullable().meta({ description: 'The last report from any of its routers.' }),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const CreatedCustomer = z.strictObject({
  customer: Customer,
  licenseKey: z.string().meta({
    description: "The license key, for the customer's routers. It is shown only in this response: store it or pass it on now.",
    examples: ['ndr_Qm9vX2JhcmJhel9xdXV4X2NvcmdlX2dyYXVsdF9nYXJwbHk'],
  }),
});

export const CustomerResult = z.strictObject({ customer: Customer });

export const CustomerList = z.strictObject({
  object: z.literal('list'),
  data: z.array(Customer),
  totals: z.strictObject({
    customers: count,
    active: count.meta({ description: 'Customers that are not suspended.' }),
    routers: count.meta({ description: 'Routers that reported in the last 24 hours.' }),
    machines: machineCount,
  }),
});

export const CustomerRouter = z.strictObject({
  id: z.string().meta({ examples: ['k3h8q2m4zt'] }),
  machines: count.meta({ description: 'What it reported last.', examples: [5] }),
  version: z.string().nullable().meta({ description: "The router's n-dexed version.", examples: ['0.9.2'] }),
  counted: z.boolean().meta({ description: 'Whether it reported in the last 24 hours, and so counts toward the customer\'s machines.' }),
  firstReportAt: timestamp,
  lastReportAt: timestamp,
});

export const CustomerDay = z.strictObject({
  date: z.string().meta({ examples: ['2026-12-14'] }),
  machines: count.meta({ description: 'The most machines the customer had that day (UTC).', examples: [12] }),
});

export const CustomerDetail = z.strictObject({
  customer: Customer,
  routers: z.array(CustomerRouter).meta({ description: 'Every router that has reported with the key, most recent first.' }),
  days: z.array(CustomerDay).meta({ description: 'The last 30 days that had reports, oldest first.' }),
});

// ---- service ----

export const Health = z.strictObject({
  status: z.enum(['ok', 'draining']),
  activeLeases: count.optional().meta({ description: 'Requests this task is serving now.' }),
});

export const ServiceInfo = z.strictObject({
  name: z.string(),
  docs: z.string().meta({ examples: ['/docs'] }),
  signup: z.string().meta({ description: 'The sign-up page.', examples: ['/signup'] }),
  login: z.string().meta({ description: 'The log-in page.', examples: ['/login'] }),
  downloads: z.string().meta({ description: 'The download page.', examples: ['/downloads'] }),
  pricing: z.string().meta({ description: 'The pricing page.', examples: ['/pricing'] }),
  models: z.string().meta({ description: 'The models running on the network, with their servers and token capacity.', examples: ['/models'] }),
  terms: z.string().meta({ description: "The terms of service, including n-dexed's fee on every amount paid for requests.", examples: ['/terms'] }),
  openapi: z.string().meta({ examples: ['/docs/json'] }),
  endpoints: z.record(z.string(), z.array(z.string())),
});

// ---- billing ----

const signedDollars = z.string().regex(/^-?\d+\.\d{2,6}$/);

export const Billing = z.strictObject({
  object: z.literal('billing'),
  currency: z.literal('usd'),
  balance: signedDollars.meta({
    description:
      "Your credit, in dollars. Requests your own machines can't answer, served by other accounts' machines, are paid " +
      'from it. The last request before it runs out can take it a little below zero.',
    examples: ['24.871530'],
  }),
  balanceMicros: z.number().int().meta({ description: 'The same, in micros (millionths of a dollar).', examples: [24871530] }),
  methods: z
    .strictObject({ card: z.boolean(), bitcoin: z.boolean() })
    .meta({ description: 'The ways to pay that are set up on this server.' }),
  amounts: z.strictObject({
    minimum: count.meta({ examples: [5] }),
    maximum: count.meta({ examples: [1000] }),
    suggested: z.array(count).meta({ examples: [[10, 25, 50, 100]] }),
  }),
});

export const PaymentStatus = z.enum(['pending', 'processing', 'paid', 'expired', 'failed']).meta({
  description:
    'pending: waiting for the payment. processing: paid, waiting to clear, such as for Bitcoin confirmations. ' +
    'paid: added to your credit. expired: the checkout closed unpaid. failed: the payment did not go through.',
});

export const Payment = z.strictObject({
  id: z.string().meta({ examples: ['pay_0193f2a4b5c61a2b3c4d'] }),
  object: z.literal('payment'),
  method: z.enum(['card', 'bitcoin']),
  amount: z.string().regex(/^\d+\.\d{2}$/).meta({ description: 'Dollars added to your credit once paid.', examples: ['25.00'] }),
  amountMicros: count,
  currency: z.literal('usd'),
  status: PaymentStatus,
  checkoutUrl: z.string().nullable().meta({
    description: "While pending: the provider's page to pay on (Stripe Checkout, or a BTCPay Server invoice).",
  }),
  createdAt: timestamp,
  updatedAt: timestamp,
  paidAt: timestamp.nullable(),
});

export const PaymentList = z.strictObject({
  object: z.literal('list'),
  data: z.array(Payment),
  nextCursor: z.string().nullable().meta({ description: 'Pass as cursor for the next page. null on the last page.' }),
});

export const Checkout = z.strictObject({
  payment: Payment,
  url: z.string().meta({ description: 'Send the payer here to pay.', examples: ['https://checkout.stripe.com/c/pay/cs_live_…'] }),
});

export const WebhookReceived = z.strictObject({ received: z.literal(true) });

export type AccountView = z.infer<typeof Account>;
export type AdminUserListView = z.infer<typeof AdminUserList>;
export type AdminEmailListView = z.infer<typeof AdminEmailList>;
export type WelcomeEmailView = z.infer<typeof WelcomeEmail>;
export type WelcomeEmailSendView = z.infer<typeof WelcomeEmailSend>;
export type WelcomeEmailTestView = z.infer<typeof WelcomeEmailTest>;
export type EmailSubscriptionView = z.infer<typeof EmailSubscription>;
export type ConversationView = z.infer<typeof Conversation>;
export type ConversationMessageView = z.infer<typeof ConversationMessage>;
export type AdminConversationView = z.infer<typeof AdminConversation>;
export type AdminConversationMessageView = z.infer<typeof AdminConversationMessage>;
export type ApiKeyView = z.infer<typeof ApiKey>;
export type MemoryView = z.infer<typeof Memory>;
export type CustomerView = z.infer<typeof Customer>;
export type CustomerRouterView = z.infer<typeof CustomerRouter>;
export type MachineView = z.infer<typeof Machine>;
export type ModelListView = z.infer<typeof ModelList>;
export type PaymentView = z.infer<typeof Payment>;
export type BillingView = z.infer<typeof Billing>;
export type PayoutsView = z.infer<typeof Payouts>;
