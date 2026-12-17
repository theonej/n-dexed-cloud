// The OpenAPI 3.1 document served at /docs.
//
// Operations are listed here by hand. Their request schemas are the zod
// schemas the handlers validate with, and their response schemas come from
// docs/schemas.ts. test/docs.test.ts checks that every route is documented,
// that every operation is, and that real responses match their schemas.

import type { OpenAPIV3 } from 'openapi-types';
import { z } from 'zod';
import { FormTokenField } from '../auth/forms.js';
import type { Config } from '../config.js';
import {
  PLAYGROUND_MAX_DOCUMENT_BYTES,
  PLAYGROUND_MAX_FILE_BYTES,
  PLAYGROUND_MAX_FILE_BYTES_PER_REQUEST,
  PLAYGROUND_MAX_FILES_PER_MESSAGE,
  PLAYGROUND_REQUESTS_PER_MINUTE,
  PlaygroundInput,
} from '../playground/playground.js';
import {
  AuthInput,
  BearerAuthInput,
  MAX_PUBLISHED_MODELS,
  MtlsAuthInput,
  NetworkInput,
  PublishModelsInput,
  RegisterInput,
  RouterInput,
  UpdateInput,
} from '../machines/service.js';
import {
  ChangePasswordInput,
  CreateKeyInput,
  DeleteAccountInput,
  LoginInput,
  PasswordResetConfirmInput,
  PasswordResetInput,
  SignupInput,
  UpdateAccountInput,
  VerifyEmailInput,
} from '../routes/account.js';
import { CREDIT_MAX_USD, CREDIT_MIN_USD, CheckoutInput } from '../billing/service.js';
import { BTCPAY_INVOICE_MINUTES } from '../billing/btcpay.js';
import { STRIPE_CHECKOUT_MINUTES } from '../billing/stripe.js';
import { CONVERSATION_LIST_MAX, CONVERSATION_MAX_MESSAGES } from '../db/conversations.js';
import { MAX_ROUTERS_PER_CUSTOMER } from '../db/customers.js';
import { EMAIL_LOG_DAYS } from '../db/emails.js';
import { AdminEmailsQuery, AdminMachinesQuery, CUSTOMER_DAYS, CreateCustomerInput, NOTES_MAX_LENGTH, UpdateCustomerInput } from '../routes/admin.js';
import { PaymentsQuery } from '../routes/billing.js';
import { CONTACTS_PER_HOUR_PER_IP, ContactInput } from '../routes/contact.js';
import { UnsubscribeInput, UnsubscribeQuery } from '../routes/unsubscribe.js';
import { ConversationMessageInput, StartConversationInput } from '../routes/conversations.js';
import { DownloadFileQuery, DownloadLinkQuery } from '../routes/downloads.js';
import { AccountUsageQuery, ReportUsageInput, RequestsQuery, UsageQuery } from '../routes/machines.js';
import { EarningsQuery, MAX_EARNINGS_MONTHS } from '../routes/earnings.js';
import { NETWORK_FEE_PERCENT, OWNER_SHARE_PERCENT, TIERS, dollars as usd } from '../pricing/rates.js';
import { RouterReportInput } from '../routes/routerReports.js';
import { MemoriesQuery } from '../routes/memories.js';
import {
  CHECKOUTS_PER_ACCOUNT,
  LOGIN_ATTEMPTS_PER_EMAIL,
  MESSAGES_PER_ACCOUNT,
  PAYOUT_LINKS_PER_ACCOUNT,
  PASSWORD_RESETS_PER_EMAIL,
  ROUTER_REPORTS_PER_HOUR,
  VERIFICATION_EMAILS_PER_ACCOUNT,
} from '../services.js';
import * as S from './schemas.js';

type Schema = OpenAPIV3.SchemaObject;
type Header = OpenAPIV3.HeaderObject;

// The forms' requests, which carry a form token (auth/forms.ts) that the
// routes read before the form itself.
const SignupRequest = SignupInput.extend(FormTokenField);
const PasswordResetRequest = PasswordResetInput.extend(FormTokenField);
const ContactRequest = ContactInput.extend(FormTokenField);

/** Components shown as clients send them: fields with defaults are optional. */
const REQUEST_SCHEMAS = {
  SignupRequest,
  LoginRequest: LoginInput,
  VerifyEmailRequest: VerifyEmailInput,
  UnsubscribeRequest: UnsubscribeInput,
  PasswordResetRequest,
  PasswordResetConfirmRequest: PasswordResetConfirmInput,
  UpdateAccountRequest: UpdateAccountInput,
  ChangePasswordRequest: ChangePasswordInput,
  DeleteAccountRequest: DeleteAccountInput,
  CreateApiKeyRequest: CreateKeyInput,
  ContactRequest,
  StartConversationRequest: StartConversationInput,
  ConversationMessageRequest: ConversationMessageInput,
  CheckoutRequest: CheckoutInput,
  ReportUsageRequest: ReportUsageInput,
  RegisterMachineRequest: RegisterInput,
  UpdateMachineRequest: UpdateInput,
  PublishModelsRequest: PublishModelsInput,
  MachineAuth: AuthInput,
  MtlsAuth: MtlsAuthInput,
  BearerAuth: BearerAuthInput,
  MachineNetworkReport: NetworkInput,
  RouterReport: RouterInput,
  ChatCompletionRequest: S.ChatCompletionRequest,
  CompletionRequest: S.CompletionRequest,
  ChatMessage: S.ChatMessage,
  PlaygroundRequest: PlaygroundInput,
  MachineCountReport: RouterReportInput,
  CreateCustomerRequest: CreateCustomerInput,
  UpdateCustomerRequest: UpdateCustomerInput,
} satisfies Record<string, z.ZodType>;

/** Components shown as the API sends them. */
const RESPONSE_SCHEMAS = {
  Error: S.ErrorBody,
  Account: S.Account,
  VerificationEmailSent: S.VerificationEmailSent,
  PasswordResetAccepted: S.PasswordResetAccepted,
  ContactSent: S.ContactSent,
  FormToken: S.FormToken,
  Session: S.Session,
  AuthResult: S.AuthResult,
  AccountResult: S.AccountResult,
  ApiKey: S.ApiKey,
  CreatedApiKey: S.CreatedApiKey,
  ApiKeyList: S.ApiKeyList,
  Memory: S.Memory,
  MemoryList: S.MemoryList,
  DeletedMemory: S.DeletedMemory,
  DeletedMemories: S.DeletedMemories,
  Machine: S.Machine,
  PublishedModel: S.PublishedModel,
  MachineStatus: S.MachineStatus,
  Certificate: S.Certificate,
  MachineNetwork: S.MachineNetwork,
  MachineRouter: S.MachineRouter,
  MachineList: S.MachineList,
  RegisteredMachine: S.RegisteredMachine,
  UpdatedMachine: S.UpdatedMachine,
  UsageTotals: S.UsageTotals,
  UsageBucket: S.UsageBucket,
  MachineUsage: S.MachineUsage,
  RequestOutcome: S.RequestOutcome,
  RequestRecord: S.RequestRecord,
  RequestList: S.RequestList,
  MachineUsageShare: S.MachineUsageShare,
  AccountUsage: S.AccountUsage,
  MachineEarnings: S.MachineEarnings,
  MonthEarnings: S.MonthEarnings,
  Earnings: S.Earnings,
  Model: S.Model,
  ModelList: S.ModelList,
  ChatCompletion: S.ChatCompletion,
  ChatCompletionChunk: S.ChatCompletionChunk,
  Completion: S.Completion,
  ReleaseFile: S.ReleaseFile,
  Release: S.Release,
  ReleaseCatalog: S.ReleaseCatalog,
  DownloadLink: S.DownloadLink,
  DownloadCode: S.DownloadCode,
  MachineCountReceipt: S.MachineCountReceipt,
  Customer: S.Customer,
  CreatedCustomer: S.CreatedCustomer,
  CustomerResult: S.CustomerResult,
  CustomerList: S.CustomerList,
  CustomerRouter: S.CustomerRouter,
  CustomerDay: S.CustomerDay,
  CustomerDetail: S.CustomerDetail,
  Health: S.Health,
  ServiceInfo: S.ServiceInfo,
  Billing: S.Billing,
  PaymentStatus: S.PaymentStatus,
  Payment: S.Payment,
  PaymentList: S.PaymentList,
  Checkout: S.Checkout,
  WebhookReceived: S.WebhookReceived,
  PayoutStatus: S.PayoutStatus,
  Payout: S.Payout,
  PayoutSetupStatus: S.PayoutSetupStatus,
  Payouts: S.Payouts,
  PayoutLink: S.PayoutLink,
  AdminMachine: S.AdminMachine,
  AdminMachineList: S.AdminMachineList,
  AdminUser: S.AdminUser,
  AdminUserList: S.AdminUserList,
  AdminEmail: S.AdminEmail,
  AdminEmailList: S.AdminEmailList,
  WelcomeEmail: S.WelcomeEmail,
  WelcomeEmailSend: S.WelcomeEmailSend,
  WelcomeEmailTest: S.WelcomeEmailTest,
  EmailSubscription: S.EmailSubscription,
  Conversation: S.Conversation,
  ConversationMessage: S.ConversationMessage,
  ConversationList: S.ConversationList,
  ConversationDetail: S.ConversationDetail,
  ConversationMessageResult: S.ConversationMessageResult,
  AdminConversation: S.AdminConversation,
  AdminConversationMessage: S.AdminConversationMessage,
  AdminConversationList: S.AdminConversationList,
  AdminConversationDetail: S.AdminConversationDetail,
  AdminConversationMessageResult: S.AdminConversationMessageResult,
} satisfies Record<string, z.ZodType>;

// ---- operations ----

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

const TAGS = [
  {
    name: 'Auth',
    description:
      'Create an account, log in, verify an email address, reset a password, unsubscribe from emails. These endpoints need no credentials. ' +
      'Signing up and asking for a password reset also need a form token, from `GET /v1/forms/token`.',
  },
  { name: 'Account', description: 'Your account settings. These endpoints need a session token.' },
  {
    name: 'API keys',
    description: 'Long-lived credentials for programs and OpenAI SDKs. Managing them needs a session token.',
  },
  {
    name: 'Memory',
    description:
      "What the models remember about the people your apps talk to: facts they learned in the account's chat completions, such as a name, a job or how someone likes answers, " +
      "which they get with later requests (see `memory` and `user` under Create a chat completion). Session token or API key, so apps can show their users what is remembered, and forget it.",
  },
  { name: 'Machines', description: 'Register the machines that run `n-dexed serve`, and watch their status.' },
  { name: 'Usage', description: 'Token usage per machine and per account. Days and hours are UTC.' },
  {
    name: 'Inference',
    description:
      "OpenAI-compatible endpoints. Each request runs on one of your machines, or, when none of them can answer it, on another account's machine on the network, paid from your credit.",
  },
  {
    name: 'Playground',
    description:
      'For the [playground](/playground) page: try one of your machines. Its requests are counted as usage, marked non-billable, and earn nothing. Needs a session token.',
  },
  {
    name: 'Downloads',
    description:
      "The n-dexed program, for each operating system and CPU. These endpoints need a session token, an API key, or a private AI customer's license key; the install script downloads with a download code instead.",
  },
  {
    name: 'Private AI',
    description:
      "For the n-dexed router, which runs [private AI](/private-ai) on a company's own network: it reports how many machines are enrolled. " +
      'It needs the license key n-dexed gave the company.',
  },
  {
    name: 'Billing',
    description:
      "Prepaid credit, which pays for requests other accounts' machines serve over the network. Add to it by card (Stripe) or with Bitcoin (BTCPay Server). " +
      'Checkouts need a session token; the balance and payments can also be read with an API key. The webhooks are called by the payment providers.',
  },
  {
    name: 'Payouts',
    description:
      'What your machines earn, paid out once a month through Stripe, where this server makes payouts. ' +
      "Setting them up, and Stripe's dashboard, need a session token: they lead to Stripe's pages, which are for people. What is owed can also be read with an API key.",
  },
  {
    name: 'Contact',
    description:
      'For the form on the [page for companies](/private-ai): a message to n-dexed\'s sales team. Needs no credentials, but a form token, ' +
      'from `GET /v1/forms/token`.',
  },
  {
    name: 'Messages',
    description:
      'Write to the people who run this service, and read their answers: the [messages page](/messages). ' +
      'Each message is emailed to them; an answer emails you a link to it, not the answer, which shows only here. Needs a session token.',
  },
  {
    name: 'Admin',
    description:
      'For the administrators of this service, whose accounts are named in its settings: the whole network at once, ' +
      'the companies that run [private AI](/private-ai) with the n-dexed router, with their license keys and the machines their routers report, ' +
      'the messages accounts send them, and the welcome email. ' +
      'Needs a session token of such an account; anyone else gets 403. [/admin](/admin), [/customers](/customers) and [/inbox](/inbox) are some of the pages for people.',
  },
  { name: 'Service', description: 'Health and metadata of the control plane itself.' },
] as const;

type Tag = (typeof TAGS)[number]['name'];

export interface DocumentedResponse {
  description: string;
  /** Schema of a JSON body. */
  schema?: z.ZodType;
  headers?: Record<string, Header>;
  /** Other media types, such as an event stream. */
  content?: Record<string, OpenAPIV3.MediaTypeObject>;
}

export interface Operation {
  method: Method;
  /** OpenAPI path template: /v1/machines/{id}. */
  path: string;
  operationId: string;
  tag: Tag;
  summary: string;
  description?: string;
  /**
   * none, session token only, session token or API key, either of those or a
   * license key, or a license key only.
   */
  auth: 'none' | 'session' | 'any' | 'download' | 'license';
  pathParams?: Record<string, string>;
  query?: OpenAPIV3.ParameterObject[];
  body?: {
    schema: z.ZodType;
    required?: boolean;
    examples: Record<string, { summary?: string; value: unknown }>;
  };
  /** By status code, or "default" for errors relayed from a machine. */
  responses: Record<string, DocumentedResponse>;
}

const retryAfter: Header = { description: 'Seconds to wait before trying again.', schema: { type: 'integer' } };

function error(description: string, headers?: Record<string, Header>): DocumentedResponse {
  return { description, schema: S.ErrorBody, ...(headers ? { headers } : {}) };
}

const invalid = error('The request is invalid. `error.message` names the field and the problem.');
/** What a form token looks like, for the examples. */
const FORM_TOKEN = 'mj9x2k1a.Xr3vN0aB4c5d6e7f8g9h0i';
/** For the forms that need a form token. */
const invalidForm = error(
  'The request is invalid: `error.message` names the field and the problem. Or the form token is missing, made up or has run out ' +
    '(`invalid_form_token`), or the form was sent less than its `waitSeconds` after getting it (`form_too_soon`).',
);
const unauthenticated = error('The credentials are missing, invalid or expired (`invalid_credentials`).', {
  'WWW-Authenticate': { description: 'Bearer realm="n-dexed-cloud"', schema: { type: 'string' } },
});
const sessionOnly = error('An API key was sent, but this endpoint needs a session token.');
const emailUnavailable = error('The email could not be sent (`email_unavailable`). Try again after `Retry-After` seconds.', {
  'retry-after': { description: 'Seconds to wait.', schema: { type: 'integer' } },
});
const machineNotFound = error('No machine with this id in your account (`not_found`).');
const rateLimited = error('Too many attempts (`rate_limited`). Try again after `Retry-After` seconds.', {
  'Retry-After': retryAfter,
});

const PEM_CA = '-----BEGIN CERTIFICATE-----\nMIIB…\n-----END CERTIFICATE-----';
const machineParam = { id: 'The machine id, such as `mach_3f9c0a1b7d2e4c5f6a7b`.' };
const requestId = 'The request id, from the `x-request-id` response header, such as `req_8e7d6c5b4a3928170615`.';
const downloadsUnavailable = error(
  'Downloads are not set up on this server, or its store of binaries cannot be read right now (`downloads_unavailable`).',
  { 'Retry-After': retryAfter },
);
const requestNotFound = error('No request with this id in your account (`not_found`). Records are kept for a limited time.');
const notAdmin = error('An API key was sent, or the account is not an administrator of this service (`admin_only`).');
const customerNotFound = error('No customer with this id (`not_found`).');
const customerParam = { id: 'The customer id, such as `cust_7a1b2c3d4e5f60718293`.' };
const conversationParam = { id: 'The conversation id, such as `conv_4e5f60718293a4b5c6d7`.' };
const conversationFull = error(`The conversation holds ${CONVERSATION_MAX_MESSAGES} messages already (\`conversation_full\`): start a new one.`);
const notVerifiedOrKey = error('An API key was sent instead of a session token, or the email address is not verified yet (`email_not_verified`).');
const MESSAGE_EXAMPLE = 'Can my earnings be paid to a bank in Canada?';

/** 30000 → "30 seconds", 600000 → "10 minutes". */
function duration(ms: number): string {
  return ms >= 60_000 && ms % 60_000 === 0 ? `${ms / 60_000} minutes` : `${Math.round(ms / 1000)} seconds`;
}

/** Builds query parameters from a zod schema; every field needs a description. */
function queryParams<T extends z.ZodObject>(
  schema: T,
  descriptions: Record<keyof T['shape'] & string, string>,
): OpenAPIV3.ParameterObject[] {
  const json = toJsonSchema(schema, 'input');
  const required = new Set(json.required ?? []);
  return Object.entries(json.properties ?? {}).map(([name, s]) => ({
    name,
    in: 'query',
    required: required.has(name),
    description: (descriptions as Record<string, string>)[name],
    schema: s as Schema,
  }));
}

export function buildOperations(config: Config): Operation[] {
  const proxied: Record<string, Header> = {
    'x-ndexed-machine-id': {
      description: "The machine that answered: one of yours. Left out when another account's machine answered over the network.",
      required: false,
      schema: { type: 'string' },
    },
    'x-ndexed-network': {
      description: "`true` when another account's machine answered, over the network; otherwise left out.",
      required: false,
      schema: { type: 'string' },
    },
    'x-ndexed-model': { description: 'Over the network: the model that answered.', required: false, schema: { type: 'string' } },
    'x-ndexed-tier': { description: "Over the network: the model's size, which sets the price.", required: false, schema: { type: 'string' } },
    'x-request-id': { description: 'The request id, as in its usage record.', schema: { type: 'string' } },
  };
  const inferenceErrors: Record<string, DocumentedResponse> = {
    '401': unauthenticated,
    '402': error(
      "None of your machines can answer, machines on the network can, but you have no credit (`insufficient_credit`). Add credit on the [billing page](/billing).",
    ),
    '404': error(
      'No machine serves the requested model or size, of yours or on the network (`model_not_found`). The message lists what is available.',
    ),
    '502': error(
      `No machine could complete the request after ${config.maxUpstreamAttempts} tries (\`machine_failed\`), ` +
        'or the machine\'s answer could not be read (`upstream_error`). The message has the last machine\'s error.',
    ),
    '503': error(
      'No machine can take the request: `no_machines` (none registered and enabled), `no_machine_online`, ' +
        `\`machines_busy\` (all busy for ${duration(config.queueTimeoutMs)}), or \`credentials_unavailable\`.`,
      { 'Retry-After': retryAfter },
    ),
    '504': error(`The machine did not finish within ${duration(config.upstreamTimeoutMs)} (\`machine_timeout\`).`),
    default: error(
      'An error from the machine itself, passed on with its status code: for example 400 when `messages` is empty.',
    ),
  };
  const sse = (example: string): OpenAPIV3.MediaTypeObject => ({
    schema: {
      type: 'string',
      description: 'Server-sent events. Each `data:` line holds one JSON chunk; the stream ends with `data: [DONE]`.',
    },
    example,
  });

  return [
    // ---- auth ----
    {
      method: 'get',
      path: '/v1/forms/token',
      operationId: 'getFormToken',
      tag: 'Auth',
      summary: 'Get a form token',
      description:
        'Signing up, asking for a password reset and writing to the sales team need one, as `formToken`: it shows that a person filled in the form. ' +
        `The pages get one when they open, and send the form no sooner than \`waitSeconds\` (${config.formWaitSeconds}) after that. ` +
        `A token works for ${duration(config.formTokenTtlSeconds * 1000)}, for as many forms as the rate limits allow.`,
      auth: 'none',
      responses: {
        '200': { description: 'A token, and how long to wait before sending the form with it.', schema: S.FormToken },
      },
    },
    {
      method: 'post',
      path: '/v1/auth/signup',
      operationId: 'signup',
      tag: 'Auth',
      summary: 'Create an account',
      description:
        'Creates an account and returns a session token for it, so there is no need to log in after. A link to verify ' +
        'the address is emailed to it: creating API keys and registering machines need a verified address.',
      auth: 'none',
      body: {
        schema: SignupRequest,
        examples: { signup: { value: { email: 'ada@example.com', password: 'correct horse battery', name: 'Ada', formToken: FORM_TOKEN } } },
      },
      responses: {
        '201': { description: 'The account, and a session token.', schema: S.AuthResult },
        '400': invalidForm,
        '409': error('An account with this email exists (`email_taken`).'),
        '429': rateLimited,
      },
    },
    {
      method: 'post',
      path: '/v1/auth/login',
      operationId: 'login',
      tag: 'Auth',
      summary: 'Log in',
      description:
        `Returns a new session token, valid for ${config.sessionTtlSeconds / 3600} hours. Limited to ` +
        `${config.loginsPerMinutePerIp} attempts per minute per IP address and ${LOGIN_ATTEMPTS_PER_EMAIL.limit} per ` +
        `${LOGIN_ATTEMPTS_PER_EMAIL.windowMs / 60_000} minutes per email.`,
      auth: 'none',
      body: { schema: LoginInput, examples: { login: { value: { email: 'ada@example.com', password: 'correct horse battery' } } } },
      responses: {
        '200': { description: 'The account, and a session token.', schema: S.AuthResult },
        '400': invalid,
        '401': error('Wrong email or password.'),
        '429': rateLimited,
      },
    },
    {
      method: 'post',
      path: '/v1/auth/verify-email',
      operationId: 'verifyEmail',
      tag: 'Auth',
      summary: 'Verify an email address',
      description:
        'Confirms the address an emailed link was sent to: the account\'s own address, or the new one it is changing ' +
        `to (which then replaces the old one, and the old address is told). Links work once, for ` +
        `${config.emailVerificationTtlHours} hours. The page at \`/verify-email\` sends this request when the link is opened.`,
      auth: 'none',
      body: { schema: VerifyEmailInput, examples: { verify: { value: { token: 'Zm9vYmFyYmF6cXV1eGNvcmdlZ3JhdWx0Z2FycGx5d2Fs' } } } },
      responses: {
        '200': { description: 'The account, now verified.', schema: S.AccountResult },
        '400': error('The link is invalid, has expired or was already used (`invalid_token`), or the body is invalid.'),
        '409': error('Another account has taken the new address since the link was sent (`email_taken`).'),
        '429': rateLimited,
      },
    },
    {
      method: 'post',
      path: '/v1/auth/password-reset',
      operationId: 'requestPasswordReset',
      tag: 'Auth',
      summary: 'Ask for a password reset',
      description:
        'Emails a link to choose a new password, if an account uses the address. The answer is the same either way. ' +
        `The link works once, for ${duration(config.passwordResetTtlMinutes * 60_000)}. Limited to ` +
        `${config.passwordResetsPerHourPerIp} requests per hour per IP address and ${PASSWORD_RESETS_PER_EMAIL.limit} per hour per address.`,
      auth: 'none',
      body: { schema: PasswordResetRequest, examples: { reset: { value: { email: 'ada@example.com', formToken: FORM_TOKEN } } } },
      responses: {
        '202': { description: 'Accepted: if an account uses the address, the email is on its way.', schema: S.PasswordResetAccepted },
        '400': invalidForm,
        '429': rateLimited,
      },
    },
    {
      method: 'post',
      path: '/v1/auth/password-reset/confirm',
      operationId: 'confirmPasswordReset',
      tag: 'Auth',
      summary: 'Choose a new password',
      description:
        'Sets a new password with the token from a reset link, ends every session of the account, and returns a new ' +
        'one. It also verifies the address, since the link reached it. The link stops working if the password or the ' +
        'address changes first. A notice is emailed to the account.',
      auth: 'none',
      body: {
        schema: PasswordResetConfirmInput,
        examples: { confirm: { value: { token: 'Zm9vYmFyYmF6cXV1eGNvcmdlZ3JhdWx0Z2FycGx5d2Fs', password: 'battery staple horse correct' } } },
      },
      responses: {
        '200': { description: 'The account, and a new session token.', schema: S.AuthResult },
        '400': error('The link is invalid, has expired or was already used (`invalid_token`), or the password is too short.'),
        '429': rateLimited,
      },
    },
    {
      method: 'post',
      path: '/v1/email/unsubscribe',
      operationId: 'unsubscribe',
      tag: 'Auth',
      summary: 'Unsubscribe from emails',
      description:
        'Stops the emails an account can do without, such as the welcome email, with the token from the link in one of them. ' +
        'Emails about the account, such as password resets and answers to its messages, still go out. ' +
        'Mail programs call it from their Unsubscribe button, as the email\'s `List-Unsubscribe` and `List-Unsubscribe-Post` headers ask ' +
        '(RFC 8058): with the token in the query and the form body `List-Unsubscribe=One-Click`, which is set aside. ' +
        'The page at `/unsubscribe`, which the link at the foot of the email opens, sends the token in a JSON body instead. ' +
        'Links do not expire, and calling it again changes nothing.',
      auth: 'none',
      query: queryParams(UnsubscribeQuery, { token: 'The token, as the `List-Unsubscribe` header gives it. Without it, the body must have it.' }),
      body: { schema: UnsubscribeInput, required: false, examples: { page: { summary: 'From the /unsubscribe page', value: { token: 'acct_0f3c9a1e2b7d4c5a6e8f.Qm9vYmFyYmF6cXV1eGNvcmdlZ3JhdWx0' } } } },
      responses: {
        '200': { description: 'Unsubscribed.', schema: S.EmailSubscription },
        '400': error('The token is missing, or not one of the service\'s, or its account is gone (`invalid_token`).'),
      },
    },
    {
      method: 'post',
      path: '/v1/email/resubscribe',
      operationId: 'resubscribe',
      tag: 'Auth',
      summary: 'Subscribe to emails again',
      description: 'Undoes [unsubscribing](#unsubscribe), with the same token: the account gets the emails it can do without again. The `/unsubscribe` page offers it.',
      auth: 'none',
      body: { schema: UnsubscribeInput, examples: { page: { value: { token: 'acct_0f3c9a1e2b7d4c5a6e8f.Qm9vYmFyYmF6cXV1eGNvcmdlZ3JhdWx0' } } } },
      responses: {
        '200': { description: 'Subscribed again.', schema: S.EmailSubscription },
        '400': error('The token is missing, or not one of the service\'s, or its account is gone (`invalid_token`).'),
      },
    },

    // ---- account ----
    {
      method: 'get',
      path: '/v1/account',
      operationId: 'getAccount',
      tag: 'Account',
      summary: 'Get your account',
      auth: 'session',
      responses: { '200': { description: 'The account.', schema: S.Account }, '401': unauthenticated, '403': sessionOnly },
    },
    {
      method: 'patch',
      path: '/v1/account',
      operationId: 'updateAccount',
      tag: 'Account',
      summary: 'Change your name, email or memory',
      description:
        'Send the fields to change. Changing the email needs the current password, as `currentPassword`. The new ' +
        'address is emailed a link and shows as `pendingEmail`; the account keeps its current address until the link ' +
        'is opened. Sending the current address cancels a change in progress. `memory: false` turns memory off.',
      auth: 'session',
      body: {
        schema: UpdateAccountInput,
        examples: {
          name: { summary: 'Change the name', value: { name: 'Ada Lovelace' } },
          email: { summary: 'Change the email', value: { email: 'ada@lovelace.dev', currentPassword: 'correct horse battery' } },
          memory: { summary: 'Turn memory off', value: { memory: false } },
        },
      },
      responses: {
        '200': { description: 'The updated account.', schema: S.Account },
        '400': error('Nothing to change, or a field is invalid.'),
        '401': error('The credentials are invalid, or `currentPassword` is missing or wrong.'),
        '403': sessionOnly,
        '409': error('Another account has this email (`email_taken`).'),
        '503': emailUnavailable,
      },
    },
    {
      method: 'post',
      path: '/v1/account/verification-email',
      operationId: 'resendVerificationEmail',
      tag: 'Account',
      summary: 'Send the verification email again',
      description:
        'Sends a new link to the address waiting to be confirmed: `pendingEmail` if there is one, otherwise `email`. ' +
        `Earlier links keep working until they expire. Up to ${VERIFICATION_EMAILS_PER_ACCOUNT.limit} per hour.`,
      auth: 'session',
      responses: {
        '202': { description: 'Sent.', schema: S.VerificationEmailSent },
        '401': unauthenticated,
        '403': sessionOnly,
        '409': error('The address is verified and no change is waiting (`already_verified`).'),
        '429': rateLimited,
        '503': emailUnavailable,
      },
    },
    {
      method: 'post',
      path: '/v1/account/password',
      operationId: 'changePassword',
      tag: 'Account',
      summary: 'Change your password',
      description:
        'Ends every other session of the account. Use the session token in the response from now on. A notice is ' +
        'emailed to the account.',
      auth: 'session',
      body: {
        schema: ChangePasswordInput,
        examples: {
          change: { value: { currentPassword: 'correct horse battery', newPassword: 'battery staple horse correct' } },
        },
      },
      responses: {
        '200': { description: 'The account, and a new session token.', schema: S.AuthResult },
        '400': invalid,
        '401': error('The credentials are invalid, or `currentPassword` is wrong.'),
        '403': sessionOnly,
      },
    },
    {
      method: 'delete',
      path: '/v1/account',
      operationId: 'deleteAccount',
      tag: 'Account',
      summary: 'Delete your account',
      description:
        'Deletes the account with its API keys, machines, machine credentials and usage history. This cannot be undone.',
      auth: 'session',
      body: { schema: DeleteAccountInput, examples: { confirm: { value: { password: 'correct horse battery' } } } },
      responses: {
        '204': { description: 'Deleted.' },
        '400': invalid,
        '401': error('The credentials are invalid, or the password is wrong.'),
        '403': sessionOnly,
      },
    },

    // ---- API keys ----
    {
      method: 'post',
      path: '/v1/account/api-keys',
      operationId: 'createApiKey',
      tag: 'API keys',
      summary: 'Create an API key',
      description:
        'The key is in `key`, and is shown only in this response. An API key can call the machine, usage and ' +
        `inference endpoints. An account can have up to ${config.maxApiKeysPerAccount} keys. Needs a verified email address.`,
      auth: 'session',
      body: { schema: CreateKeyInput, examples: { create: { value: { name: 'ci-pipeline' } } } },
      responses: {
        '201': { description: 'The new key.', schema: S.CreatedApiKey },
        '400': error(`A field is invalid, or the account has ${config.maxApiKeysPerAccount} keys already (\`api_key_limit\`).`),
        '401': unauthenticated,
        '403': error('An API key was sent instead of a session token, or the email address is not verified yet (`email_not_verified`).'),
      },
    },
    {
      method: 'get',
      path: '/v1/account/api-keys',
      operationId: 'listApiKeys',
      tag: 'API keys',
      summary: 'List API keys',
      description: 'Oldest first. Only the first characters of each key are shown.',
      auth: 'session',
      responses: { '200': { description: 'The keys.', schema: S.ApiKeyList }, '401': unauthenticated, '403': sessionOnly },
    },
    {
      method: 'delete',
      path: '/v1/account/api-keys/{keyId}',
      operationId: 'deleteApiKey',
      tag: 'API keys',
      summary: 'Delete an API key',
      description: 'The key stops working at once on this server, and within 30 seconds everywhere.',
      auth: 'session',
      pathParams: { keyId: 'The key id, such as `key_0a1b2c3d4e5f60718293`.' },
      responses: {
        '204': { description: 'Deleted.' },
        '401': unauthenticated,
        '403': sessionOnly,
        '404': error('No API key with this id in your account (`not_found`).'),
      },
    },

    // ---- memory ----
    {
      method: 'get',
      path: '/v1/memories',
      operationId: 'listMemories',
      tag: 'Memory',
      summary: 'List what the models remember',
      description:
        "The facts the models learned about one user of your apps (a request's `user`), or about the people in requests without a user, oldest first. " +
        "With `all=true`, every fact of the account. `enabled` says whether memory is on.",
      auth: 'any',
      query: queryParams(MemoriesQuery, {
        user: "Whose facts: a request's `user`. Without it, those of requests without a user.",
        all: '`true`: every fact of the account, whoever it is about.',
      }),
      responses: { '200': { description: 'The facts.', schema: S.MemoryList }, '400': invalid, '401': unauthenticated },
    },
    {
      method: 'delete',
      path: '/v1/memories/{memoryId}',
      operationId: 'deleteMemory',
      tag: 'Memory',
      summary: 'Forget a fact',
      auth: 'any',
      pathParams: { memoryId: 'The fact id, such as `mem_0a1b2c3d4e5f60718293`.' },
      responses: {
        '200': { description: 'Forgotten.', schema: S.DeletedMemory },
        '401': unauthenticated,
        '404': error('No fact with this id in your account (`not_found`).'),
      },
    },
    {
      method: 'delete',
      path: '/v1/memories',
      operationId: 'deleteMemories',
      tag: 'Memory',
      summary: 'Forget the facts about a user',
      description: 'Every fact about one user, or about the people in requests without a user. With `all=true`, every fact of the account.',
      auth: 'any',
      query: queryParams(MemoriesQuery, {
        user: "Whose facts: a request's `user`. Without it, those of requests without a user.",
        all: '`true`: every fact of the account.',
      }),
      responses: { '200': { description: 'How many were forgotten.', schema: S.DeletedMemories }, '400': invalid, '401': unauthenticated },
    },

    // ---- machines ----
    {
      method: 'post',
      path: '/v1/machines',
      operationId: 'registerMachine',
      tag: 'Machines',
      summary: 'Register a machine',
      description:
        'Registers a machine running `n-dexed serve` and checks it at once. If the check passes, `status` is `online` and ' +
        '`models` lists what it serves; if not, `health.lastError` says why, and the machine is checked again in the background.\n\n' +
        'The control plane connects to the machine, so it must be reachable from the internet over HTTPS. ' +
        'Authenticate with a client certificate (what `n-dexed install` and `n-dexed keys add n-dexed-cloud` set up) ' +
        'or with a bearer key. Secrets are stored encrypted and never returned.\n\n' +
        `An account can register up to ${config.maxMachinesPerAccount} machines.`,
      auth: 'any',
      body: {
        schema: RegisterInput,
        examples: {
          mtls: {
            summary: 'Client certificate (recommended)',
            value: {
              name: 'studio',
              endpoint: 'https://gpu.example.com:9001',
              auth: {
                type: 'mtls',
                caCert: PEM_CA,
                clientCert: '-----BEGIN CERTIFICATE-----\nMIIB…\n-----END CERTIFICATE-----',
                clientKey: '-----BEGIN PRIVATE KEY-----\nMIGH…\n-----END PRIVATE KEY-----',
              },
            },
          },
          bearer: {
            summary: 'Bearer key, generated',
            value: { name: 'laptop', endpoint: 'https://laptop.example.com:9001', auth: { type: 'bearer', caCert: PEM_CA } },
          },
        },
      },
      responses: {
        '201': {
          description:
            'The machine, after its first check. With a generated bearer key, also `machineApiKey`: start n-dexed with ' +
            '`NDEXED_API_KEY` set to it.',
          schema: S.RegisteredMachine,
        },
        '400': error(
          'A field is invalid: for example, the endpoint is not https or not public (`invalid_endpoint`), ' +
            'or a certificate or key cannot be read, has expired, or does not match.',
        ),
        '401': unauthenticated,
        '403': error('Sent with a session token, and the email address is not verified yet (`email_not_verified`).'),
        '409': error(`The account has ${config.maxMachinesPerAccount} machines already (\`machine_limit\`).`),
      },
    },
    {
      method: 'get',
      path: '/v1/machines',
      operationId: 'listMachines',
      tag: 'Machines',
      summary: 'List machines',
      description: 'Oldest first. Deleted machines are left out.',
      auth: 'any',
      responses: { '200': { description: 'The machines.', schema: S.MachineList }, '401': unauthenticated },
    },
    {
      method: 'get',
      path: '/v1/machines/{id}',
      operationId: 'getMachine',
      tag: 'Machines',
      summary: 'Get a machine',
      auth: 'any',
      pathParams: machineParam,
      responses: { '200': { description: 'The machine.', schema: S.Machine }, '401': unauthenticated, '404': machineNotFound },
    },
    {
      method: 'patch',
      path: '/v1/machines/{id}',
      operationId: 'updateMachine',
      tag: 'Machines',
      summary: 'Change a machine',
      description:
        'Send the fields to change. A new endpoint or new credentials take the machine out of rotation until a check ' +
        'with them passes; the check runs at once.',
      auth: 'any',
      pathParams: machineParam,
      body: {
        schema: UpdateInput,
        examples: {
          disable: { summary: 'Take out of rotation', value: { enabled: false } },
          network: { summary: 'Serve the network', value: { serveNetwork: true } },
          move: { summary: 'New address', value: { endpoint: 'https://gpu2.example.com:9001' } },
        },
      },
      responses: {
        '200': { description: 'The machine, checked again if it was reconnected.', schema: S.UpdatedMachine },
        '400': error('Nothing to change, or a field is invalid.'),
        '401': unauthenticated,
        '404': machineNotFound,
      },
    },
    {
      method: 'delete',
      path: '/v1/machines/{id}',
      operationId: 'deleteMachine',
      tag: 'Machines',
      summary: 'Delete a machine',
      description:
        'The machine receives no more requests and its credentials are erased. Its usage history stays readable. ' +
        'To also cut it off on the machine, run `n-dexed keys revoke n-dexed-cloud` there.',
      auth: 'any',
      pathParams: machineParam,
      responses: { '204': { description: 'Deleted.' }, '401': unauthenticated, '404': machineNotFound },
    },
    {
      method: 'post',
      path: '/v1/machines/{id}/check',
      operationId: 'checkMachine',
      tag: 'Machines',
      summary: 'Check a machine now',
      description:
        'Runs a health check (`GET /v1/models` on the machine) and returns the result. Use it to bring a machine back ' +
        `online at once after fixing it, instead of waiting for the background check (every ${duration(config.healthCheckIntervalMs)} ` +
        'while online, backing off to every 5 minutes while offline).',
      auth: 'any',
      pathParams: machineParam,
      responses: {
        '200': { description: 'The machine after the check.', schema: S.Machine },
        '401': unauthenticated,
        '404': machineNotFound,
      },
    },
    {
      method: 'put',
      path: '/v1/machines/{id}/models',
      operationId: 'publishMachineModels',
      tag: 'Machines',
      summary: 'Publish the models a machine runs',
      description:
        'For the machine itself to call, with an API key of its account: when n-dexed starts, and whenever the models ' +
        'it runs change. Send every model it runs now; the list replaces the one published before. It appears as ' +
        '`published` on the machine, with the details given.\n\n' +
        'Requests are routed by `models`, what the control plane finds on the machine (`GET /v1/models` there), never ' +
        'by what is published. So publishing checks the machine at once: a machine that switched models gets requests ' +
        'for the new one now rather than at its next check, and in the answer each published model is `confirmed` ' +
        `or not. A machine can publish up to ${MAX_PUBLISHED_MODELS} models.`,
      auth: 'any',
      pathParams: machineParam,
      body: {
        schema: PublishModelsInput,
        examples: {
          serving: {
            summary: 'The model n-dexed serves',
            value: { models: [{ id: 'qwen2.5-0.5b', parameters: 494032768, contextLength: 32768, quantization: 'Q8_0' }] },
          },
          idOnly: { summary: 'Only its id', value: { models: [{ id: 'llama3.2-1b' }] } },
          none: { summary: 'No model running', value: { models: [] } },
        },
      },
      responses: {
        '200': { description: 'The machine after the check, with what it published.', schema: S.Machine },
        '400': error(`A field is invalid, a model is listed twice, or there are more than ${MAX_PUBLISHED_MODELS} models.`),
        '401': unauthenticated,
        '404': machineNotFound,
      },
    },

    // ---- usage ----
    {
      method: 'get',
      path: '/v1/machines/{id}/usage',
      operationId: 'getMachineUsage',
      tag: 'Usage',
      summary: 'Usage of a machine',
      description: 'Totals for the range, and one bucket per day or hour that had requests. Works for deleted machines too.',
      auth: 'any',
      pathParams: machineParam,
      query: queryParams(UsageQuery, {
        granularity: 'Bucket size.',
        from: 'First UTC day, inclusive. Default: 30 days before `to` by day, or the day before `to` by hour.',
        to: 'Last UTC day, inclusive. Default: today. The range can span up to 400 days by day, or 31 by hour.',
      }),
      responses: {
        '200': { description: 'The usage.', schema: S.MachineUsage },
        '400': error('A date is invalid, `from` is after `to`, or the range is too long.'),
        '401': unauthenticated,
        '404': machineNotFound,
      },
    },
    {
      method: 'get',
      path: '/v1/machines/{id}/requests',
      operationId: 'listMachineRequests',
      tag: 'Usage',
      summary: 'Requests served by a machine',
      description: `One record per request, newest first. Records are kept for ${config.usageRecordTtlDays} days.`,
      auth: 'any',
      pathParams: machineParam,
      query: queryParams(RequestsQuery, {
        limit: 'Records per page.',
        cursor: 'The `nextCursor` of the previous page.',
      }),
      responses: {
        '200': { description: 'A page of records.', schema: S.RequestList },
        '400': invalid,
        '401': unauthenticated,
        '404': machineNotFound,
      },
    },
    {
      method: 'get',
      path: '/v1/requests/{requestId}',
      operationId: 'getRequest',
      tag: 'Usage',
      summary: 'Get a request',
      description:
        'The usage record of one proxied request. Its id is in the `x-request-id` header of the response. The record is ' +
        'written as the request ends; a lookup made at once waits briefly for it. A network request\'s record has what it cost.',
      auth: 'any',
      pathParams: { requestId },
      responses: {
        '200': { description: 'The record.', schema: S.RequestRecord },
        '401': unauthenticated,
        '404': requestNotFound,
      },
    },
    {
      method: 'post',
      path: '/v1/requests/{requestId}/usage',
      operationId: 'reportRequestUsage',
      tag: 'Usage',
      summary: 'Report the tokens a request used',
      description:
        'Records how many tokens a request used, when the machine did not say: for example, a stream that the client ' +
        'left early is recorded with `usageReported: false`, no prompt tokens and an estimate of the completion tokens. ' +
        'The reported counts replace those in the record, and every total that included them is corrected: the ' +
        'machine\'s hourly, daily and lifetime totals and the account\'s daily totals.\n\n' +
        'Reporting again replaces the previous report, and repeating it changes nothing. Counts that the machine sent ' +
        'in its response cannot be replaced (`409`). The machine receives the request id in the `x-request-id` header, ' +
        'so software beside it can report for it.',
      auth: 'any',
      pathParams: { requestId },
      body: {
        schema: ReportUsageInput,
        examples: { report: { value: { promptTokens: 412, completionTokens: 37 } } },
      },
      responses: {
        '200': { description: 'The record, with the reported counts.', schema: S.RequestRecord },
        '400': invalid,
        '401': unauthenticated,
        '404': requestNotFound,
        '409': error(
          'The machine reported different counts for this request itself (`usage_already_reported`), other ' +
            'reports for it kept changing it (`concurrent_update`), or another account\'s machine served it over the ' +
            'network, whose counts stand (`network_request`).',
        ),
      },
    },
    {
      method: 'get',
      path: '/v1/usage',
      operationId: 'getAccountUsage',
      tag: 'Usage',
      summary: 'Usage of your account',
      description: "Daily totals for all your machines, and each machine's share of the range.",
      auth: 'any',
      query: queryParams(AccountUsageQuery, {
        from: 'First UTC day, inclusive. Default: 30 days before `to`.',
        to: 'Last UTC day, inclusive. Default: today. The range can span up to 400 days.',
      }),
      responses: {
        '200': { description: 'The usage.', schema: S.AccountUsage },
        '400': error('A date is invalid, `from` is after `to`, or the range is too long.'),
        '401': unauthenticated,
      },
    },
    {
      method: 'get',
      path: '/v1/earnings',
      operationId: 'getEarnings',
      tag: 'Usage',
      summary: 'Earnings by month',
      description:
        `What your machines earned in each calendar month (UTC), machine by machine: ${OWNER_SHARE_PERCENT}% of what other accounts paid for the requests ` +
        `your machines served them over the network. n-dexed keeps the other ${NETWORK_FEE_PERCENT}%. Requests your own account sends cost nothing and earn nothing. ` +
        'Deleted machines are listed in the months they served requests.',
      auth: 'any',
      query: queryParams(EarningsQuery, {
        from: 'First month, inclusive. Default: 11 months before `to`.',
        to: `Last month, inclusive. Default: this month. The range can span up to ${MAX_EARNINGS_MONTHS} months.`,
      }),
      responses: {
        '200': { description: 'The earnings.', schema: S.Earnings },
        '400': error('A month is invalid, `from` is after `to`, or the range is too long.'),
        '401': unauthenticated,
      },
    },

    // ---- inference ----
    {
      method: 'post',
      path: '/v1/chat/completions',
      operationId: 'createChatCompletion',
      tag: 'Inference',
      summary: 'Create a chat completion',
      description:
        'OpenAI-compatible. The request goes to one of your machines that is online, serves `model` and is idle; ' +
        `if all are busy, it waits up to ${duration(config.queueTimeoutMs)}. The body is passed to the machine as is, ` +
        'and the machine (n-dexed) validates it.\n\n' +
        'With `"stream": true` the answer arrives as server-sent events while it is generated.\n\n' +
        "The request gets the account's memory, unless it sends `memory` itself or the account turned memory off: see `memory`, `user` and the Memory endpoints.",
      auth: 'any',
      body: {
        schema: S.ChatCompletionRequest,
        examples: {
          chat: {
            summary: 'Answer at once',
            value: { model: 'auto', messages: [{ role: 'user', content: 'Write a haiku about GPUs.' }], max_tokens: 128 },
          },
          stream: {
            summary: 'Stream the answer',
            value: {
              messages: [
                { role: 'system', content: 'You are terse.' },
                { role: 'user', content: 'Name three prime numbers.' },
              ],
              stream: true,
              stream_options: { include_usage: true },
            },
          },
          file: {
            summary: 'Read a text file',
            value: {
              messages: [
                {
                  role: 'user',
                  content: [
                    {
                      type: 'file',
                      file: {
                        filename: 'notes.txt',
                        file_data: `data:text/plain;base64,${Buffer.from('Dana will finish the billing export by Friday.\n').toString('base64')}`,
                      },
                    },
                    { type: 'text', text: 'List the action items.' },
                  ],
                },
              ],
            },
          },
          fileOut: {
            summary: 'Get the reply as a PDF',
            value: {
              messages: [{ role: 'user', content: 'Write a one-page report on our Q4 sales.' }],
              output_file: { format: 'pdf' },
            },
          },
          memory: {
            summary: "Remember each of your app's users",
            value: {
              messages: [{ role: 'user', content: "I'm a nurse on night shifts. How should I plan my sleep?" }],
              user: 'user-1842',
            },
          },
        },
      },
      responses: {
        '200': {
          description: 'The completion, as JSON, or as an event stream of `ChatCompletionChunk` objects with `stream: true`.',
          schema: S.ChatCompletion,
          headers: proxied,
          content: {
            'text/event-stream': sse(
              'data: {"id":"chatcmpl-4f1c","object":"chat.completion.chunk","created":1765540800,"model":"qwen2.5-0.5b","choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}]}\n\n' +
                'data: {"id":"chatcmpl-4f1c","object":"chat.completion.chunk","created":1765540800,"model":"qwen2.5-0.5b","choices":[{"index":0,"delta":{"content":"2, 3, 5"},"finish_reason":null}]}\n\n' +
                'data: {"id":"chatcmpl-4f1c","object":"chat.completion.chunk","created":1765540800,"model":"qwen2.5-0.5b","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n' +
                'data: [DONE]\n\n',
            ),
          },
        },
        '400': error('The body is not a JSON object, or the machine rejected it: for example `messages` is empty.'),
        ...inferenceErrors,
      },
    },
    {
      method: 'post',
      path: '/v1/completions',
      operationId: 'createCompletion',
      tag: 'Inference',
      summary: 'Create a text completion',
      description:
        'OpenAI-compatible, for a raw prompt without a chat template. Routed like chat completions. ' +
        'With `"stream": true` the answer arrives as server-sent events.',
      auth: 'any',
      body: {
        schema: S.CompletionRequest,
        examples: { complete: { value: { prompt: 'The capital of France is', max_tokens: 8 } } },
      },
      responses: {
        '200': {
          description: 'The completion, as JSON, or as an event stream with `stream: true`.',
          schema: S.Completion,
          headers: proxied,
          content: {
            'text/event-stream': sse(
              'data: {"id":"cmpl-9a2b","object":"text_completion","created":1765540800,"model":"qwen2.5-0.5b","choices":[{"index":0,"text":" Paris","logprobs":null,"finish_reason":null}]}\n\n' +
                'data: [DONE]\n\n',
            ),
          },
        },
        '400': error('The body is not a JSON object, or the machine rejected it: for example `prompt` is missing.'),
        ...inferenceErrors,
      },
    },
    {
      method: 'get',
      path: '/v1/models',
      operationId: 'listModels',
      tag: 'Inference',
      summary: 'List models',
      description:
        "The models your enabled, online machines serve, and those other accounts' machines serve on the network, with how " +
        'many machines serve each and its size. Send a model id, or a size (`small`, `medium`, `large`, `frontier`), in `model`.',
      auth: 'any',
      responses: { '200': { description: 'The models.', schema: S.ModelList }, '401': unauthenticated },
    },

    // ---- playground ----
    {
      method: 'post',
      path: '/v1/playground/chat/completions',
      operationId: 'playgroundChat',
      tag: 'Playground',
      summary: 'Try a machine',
      description:
        'Sends a conversation to the machine you name and streams its answer back, as `/v1/chat/completions` ' +
        'does with `"stream": true` and `stream_options.include_usage`. The machine may be paused; if it is ' +
        `serving another request, this waits up to ${duration(config.queueTimeoutMs)} for it.\n\n` +
        'Each request is counted as usage like any other, with a request record and its tokens in every total, ' +
        'but it runs on your own machine, so it is marked non-billable: its record has `source: "playground"` and ' +
        '`billable: false`, the totals count it in their `nonBillable` figures too, and earnings leave it out. ' +
        'A usage report for it keeps it non-billable. Programs cannot use this endpoint: it takes a session token, ' +
        `not an API key. Up to ${PLAYGROUND_REQUESTS_PER_MINUTE} requests a minute.\n\n` +
        'A message can carry text files, PDFs and spreadsheets as `file` content parts, as on `/v1/chat/completions`: ' +
        `up to ${PLAYGROUND_MAX_FILES_PER_MESSAGE} a message, ${PLAYGROUND_MAX_FILE_BYTES >> 20} MB each for text files and ${PLAYGROUND_MAX_DOCUMENT_BYTES >> 20} MB for a PDF or spreadsheet, ` +
        `and ${PLAYGROUND_MAX_FILE_BYTES_PER_REQUEST >> 20} MB in all. ` +
        'The machine reads them into the prompt, so their tokens count toward the context window and the prompt tokens.\n\n' +
        'When the last message asks for a document, as in "make it a Word document", the answer comes as a file to download: ' +
        'the machine gets `output_file` with format `auto` (see `/v1/chat/completions`). While it writes the file, `delta.file_progress` chunks ' +
        'say how far it has got; the file comes in a `delta.file` chunk, and the answer\'s text is a few sentences about it. ' +
        'Send the file\'s `text` back as the assistant\'s message, so the model has the document to change. Send `documents: false` to leave all that out.',
      auth: 'session',
      body: {
        schema: PlaygroundInput,
        examples: {
          ask: {
            value: {
              machine: 'mach_3f9c0a1b7d2e4c5f6a7b',
              messages: [{ role: 'user', content: 'Name three prime numbers.' }],
              max_tokens: 256,
            },
          },
          file: {
            summary: 'Ask about a text file',
            value: {
              machine: 'mach_3f9c0a1b7d2e4c5f6a7b',
              messages: [
                {
                  role: 'user',
                  content: [
                    {
                      type: 'file',
                      file: {
                        filename: 'notes.txt',
                        file_data: `data:text/plain;base64,${Buffer.from('Dana will finish the billing export by Friday.\n').toString('base64')}`,
                      },
                    },
                    { type: 'text', text: 'List the action items.' },
                  ],
                },
              ],
            },
          },
        },
      },
      responses: {
        '200': {
          description: 'The answer, as an event stream of `ChatCompletionChunk` objects.',
          headers: proxied,
          content: {
            'text/event-stream': sse(
              'data: {"id":"chatcmpl-4f1c","object":"chat.completion.chunk","created":1765540800,"model":"qwen2.5-0.5b","choices":[{"index":0,"delta":{"content":"2, 3, 5"},"finish_reason":null}]}\n\n' +
                'data: {"id":"chatcmpl-4f1c","object":"chat.completion.chunk","created":1765540800,"model":"qwen2.5-0.5b","choices":[],"usage":{"prompt_tokens":14,"completion_tokens":7,"total_tokens":21}}\n\n' +
                'data: [DONE]\n\n',
            ),
          },
        },
        '400': error('The body is invalid, or the machine rejected the conversation: for example, it is too long for its model.'),
        '401': unauthenticated,
        '403': sessionOnly,
        '404': machineNotFound,
        '429': rateLimited,
        '502': error(
          'The machine could not be reached (`machine_unreachable`), refused the credentials or broke the connection ' +
            '(`machine_failed`), or its answer could not be read (`upstream_error`).',
        ),
        '503': error(
          'The machine is not online (`machine_offline`), is busy with another request ' +
            `for ${duration(config.queueTimeoutMs)} or with requests from elsewhere (\`machine_busy\`), or its credentials ` +
            'cannot be loaded (`credentials_unavailable`).',
          { 'Retry-After': retryAfter },
        ),
        '504': error(`The machine did not finish within ${duration(config.upstreamTimeoutMs)} (\`machine_timeout\`).`),
        default: error('An error from the machine itself, passed on with its status code.'),
      },
    },

    // ---- downloads ----
    {
      method: 'get',
      path: '/v1/downloads',
      operationId: 'listDownloads',
      tag: 'Downloads',
      summary: 'List versions of n-dexed',
      description:
        'Every published version, newest first, with a binary for each platform and a checksums file. ' +
        '[/downloads](/downloads) shows the same list to people.',
      auth: 'download',
      responses: {
        '200': { description: 'The versions.', schema: S.ReleaseCatalog },
        '401': unauthenticated,
        '503': downloadsUnavailable,
      },
    },
    {
      method: 'get',
      path: '/v1/downloads/link',
      operationId: 'getDownloadLink',
      tag: 'Downloads',
      summary: 'Get a download link',
      description:
        `A link that downloads one file, without credentials, for ${duration(config.downloadLinkTtlSeconds * 1000)}. ` +
        'Name the file by `platform`, for the latest version or the given `version`, or by its `path` from the list.\n\n' +
        'For example, to download the latest build for Linux on x86-64:\n\n' +
        '```sh\ncurl -fLo n-dexed "$(curl -fsH "Authorization: Bearer $NDEXED_API_KEY" \\\n' +
        '  "https://<this host>/v1/downloads/link?platform=linux-amd64" | jq -r .url)"\n```',
      auth: 'download',
      query: queryParams(DownloadLinkQuery, {
        platform: 'The operating system and CPU, as `os-arch`: `darwin-arm64`, `darwin-amd64`, `linux-amd64`, `linux-arm64`, `windows-amd64` or `windows-arm64`.',
        version: 'With `platform`: the version, such as `0.1.1`. Default: the latest.',
        path: 'Instead of `platform`: a file by its `path` from the list, such as a version\'s checksums.',
      }),
      responses: {
        '200': { description: 'The link, and the file it downloads.', schema: S.DownloadLink },
        '400': error('Neither `platform` nor `path` was given, or both were, or a value is malformed.'),
        '401': unauthenticated,
        '404': error('No such version (`release_not_found`), or no such file in it (`file_not_found`).'),
        '503': downloadsUnavailable,
      },
    },
    {
      method: 'get',
      path: '/v1/downloads/file',
      operationId: 'downloadFile',
      tag: 'Downloads',
      summary: 'Download a file',
      description:
        'Redirects to the link that downloads one file, named as for a link. ' +
        'In place of credentials, it takes a download code from `POST /v1/downloads/code`: the install script downloads n-dexed this way.\n\n' +
        'For example, to download the latest build for Linux on x86-64:\n\n' +
        '```sh\ncurl -fLo n-dexed.tar.gz -H "Authorization: Bearer $NDEXED_API_KEY" \\\n' +
        '  "https://<this host>/v1/downloads/file?platform=linux-amd64"\n```',
      auth: 'download',
      query: queryParams(DownloadFileQuery, {
        platform: 'The operating system and CPU, as `os-arch`, such as `linux-amd64`.',
        version: 'With `platform`: the version, such as `0.1.1`. Default: the latest.',
        path: "Instead of `platform`: a file by its `path` from the list, such as a version's checksums.",
        code: 'A download code, in place of a session token or an API key.',
      }),
      responses: {
        '302': {
          description: 'To the link that downloads the file.',
          headers: {
            Location: { description: 'The link. It needs no credentials and works for a few minutes.', schema: { type: 'string' } },
            'x-n-dexed-file': { description: 'The name of the file, such as `n-dexed-0.1.5-linux-amd64.tar.gz`.', schema: { type: 'string' } },
            'x-n-dexed-version': { description: 'Its version, such as `0.1.5`.', schema: { type: 'string' } },
            'x-n-dexed-sha256': { description: 'Its SHA-256, in hex, when it is known: for the latest version.', schema: { type: 'string' } },
          },
        },
        '400': error('Neither `platform` nor `path` was given, or both were, or a value is malformed.'),
        '401': error('The credentials or the download code are missing, invalid or expired (`invalid_credentials`).', {
          'WWW-Authenticate': { description: 'Bearer realm="n-dexed-cloud"', schema: { type: 'string' } },
        }),
        '404': error('No such version (`release_not_found`), or no such file in it (`file_not_found`).'),
        '503': downloadsUnavailable,
      },
    },
    {
      method: 'post',
      path: '/v1/downloads/code',
      operationId: 'createDownloadCode',
      tag: 'Downloads',
      summary: 'Get a download code',
      description:
        `A code that lets \`GET /v1/downloads/file\` download without credentials, for ${duration(config.downloadCodeTtlSeconds * 1000)}, ` +
        'and the command that installs n-dexed on macOS or Linux with it. ' +
        '[/downloads](/downloads) and [/account](/account) show the command. It runs the install script, [/install.sh](/install.sh), which downloads ' +
        "the latest version for the computer it runs on, unpacks it, puts the program in `~/.local/bin` and adds that folder to the shell's `PATH`.",
      auth: 'download',
      responses: {
        '200': { description: 'The code, and the command.', schema: S.DownloadCode },
        '401': unauthenticated,
        '503': downloadsUnavailable,
      },
    },

    // ---- private AI ----
    {
      method: 'post',
      path: '/v1/router/report',
      operationId: 'reportRouterMachines',
      tag: 'Private AI',
      summary: 'Report the machines of a router',
      description:
        'How many machines are enrolled in the router. The router sends this hourly, and a few seconds after machines join or leave, with nothing else ' +
        "about the network or its machines. The customer's machine count is the sum of the latest reports of its routers that reported in the " +
        `last 24 hours. One license key can report from up to ${MAX_ROUTERS_PER_CUSTOMER} routers, ${ROUTER_REPORTS_PER_HOUR} times an hour in all.`,
      auth: 'license',
      body: { schema: RouterReportInput, examples: { report: { value: { router_id: 'k3h8q2m4zt', machines: 5 } } } },
      responses: {
        '200': { description: 'Recorded.', schema: S.MachineCountReceipt },
        '400': invalid,
        '401': unauthenticated,
        '403': error('The license key is suspended (`license_suspended`).'),
        '409': error(`The key has reported from ${MAX_ROUTERS_PER_CUSTOMER} other routers already (\`router_limit\`).`),
        '429': rateLimited,
      },
    },

    // ---- admin ----
    {
      method: 'get',
      path: '/v1/admin/customers',
      operationId: 'listCustomers',
      tag: 'Admin',
      summary: 'List private AI customers',
      description: 'Every customer, oldest first, with the machines its routers report, and the totals.',
      auth: 'session',
      responses: {
        '200': { description: 'The customers.', schema: S.CustomerList },
        '401': unauthenticated,
        '403': notAdmin,
      },
    },
    {
      method: 'post',
      path: '/v1/admin/customers',
      operationId: 'createCustomer',
      tag: 'Admin',
      summary: 'Add a customer',
      description:
        "Adds a company that runs private AI, and makes its license key. The key is shown only in this response: give it to the company, whose admins enter it in their router's settings.",
      auth: 'session',
      body: {
        schema: CreateCustomerInput,
        examples: { customer: { value: { name: 'Analytical Engines Ltd', contactEmail: 'it@example.com', notes: 'Pilot: 40 machines.' } } },
      },
      responses: {
        '201': { description: 'Added.', schema: S.CreatedCustomer },
        '400': invalid,
        '401': unauthenticated,
        '403': notAdmin,
      },
    },
    {
      method: 'get',
      path: '/v1/admin/customers/{id}',
      operationId: 'getCustomer',
      tag: 'Admin',
      summary: 'Get a customer',
      description: `The customer, each router that has reported with its key, and the most machines it had on each of the last ${CUSTOMER_DAYS} days.`,
      auth: 'session',
      pathParams: customerParam,
      responses: {
        '200': { description: 'The customer.', schema: S.CustomerDetail },
        '401': unauthenticated,
        '403': notAdmin,
        '404': customerNotFound,
      },
    },
    {
      method: 'patch',
      path: '/v1/admin/customers/{id}',
      operationId: 'updateCustomer',
      tag: 'Admin',
      summary: 'Change a customer',
      description: `Its name, contact, notes (up to ${NOTES_MAX_LENGTH} characters) or status. A suspended customer's license key is refused until it is active again.`,
      auth: 'session',
      pathParams: customerParam,
      body: {
        schema: UpdateCustomerInput,
        examples: { suspend: { summary: 'Suspend', value: { status: 'suspended' } }, rename: { summary: 'Rename', value: { name: 'Analytical Engines plc' } } },
      },
      responses: {
        '200': { description: 'Changed.', schema: S.CustomerResult },
        '400': invalid,
        '401': unauthenticated,
        '403': notAdmin,
        '404': customerNotFound,
      },
    },
    {
      method: 'post',
      path: '/v1/admin/customers/{id}/license',
      operationId: 'replaceCustomerLicense',
      tag: 'Admin',
      summary: 'Replace the license key',
      description:
        "Makes a new license key for the customer. The old one stops working at once, so its routers stop reporting until they are given the new one. The key is shown only in this response.",
      auth: 'session',
      pathParams: customerParam,
      responses: {
        '200': { description: 'The new key.', schema: S.CreatedCustomer },
        '401': unauthenticated,
        '403': notAdmin,
        '404': customerNotFound,
      },
    },
    {
      method: 'delete',
      path: '/v1/admin/customers/{id}',
      operationId: 'deleteCustomer',
      tag: 'Admin',
      summary: 'Delete a customer',
      description: 'Deletes the customer, its license key, and the reports of its routers. This cannot be undone: to stop a customer for now, suspend it.',
      auth: 'session',
      pathParams: customerParam,
      responses: {
        '204': { description: 'Deleted.' },
        '401': unauthenticated,
        '403': notAdmin,
        '404': customerNotFound,
      },
    },

    // ---- contact ----
    {
      method: 'post',
      path: '/v1/contact',
      operationId: 'contactSales',
      tag: 'Contact',
      summary: 'Write to the sales team',
      description:
        `Emails the message to n-dexed's sales team, with replies going to \`email\`. Nothing is stored. The answer comes once ` +
        `the email is sent, so a \`503\` means it was not: send it again later. Limited to ${CONTACTS_PER_HOUR_PER_IP} messages per hour per IP address.`,
      auth: 'none',
      body: {
        schema: ContactRequest,
        examples: {
          contact: {
            value: {
              name: 'Ada Lovelace',
              email: 'ada@example.com',
              company: 'Analytical Engines Ltd',
              machines: 40,
              message: 'We want our engineers to use AI without code leaving the company.',
              formToken: FORM_TOKEN,
            },
          },
        },
      },
      responses: {
        '200': { description: 'Sent to the sales team.', schema: S.ContactSent },
        '400': invalidForm,
        '429': rateLimited,
        '503': emailUnavailable,
      },
    },

    // ---- messages ----
    {
      method: 'get',
      path: '/v1/conversations',
      operationId: 'listConversations',
      tag: 'Messages',
      summary: 'Your conversations',
      description: 'Your conversations with the people who run this service, latest message first.',
      auth: 'session',
      responses: {
        '200': { description: 'The conversations.', schema: S.ConversationList },
        '401': unauthenticated,
        '403': sessionOnly,
      },
    },
    {
      method: 'post',
      path: '/v1/conversations',
      operationId: 'startConversation',
      tag: 'Messages',
      summary: 'Write to the team',
      description:
        'Starts a conversation with the people who run this service, who are emailed the message. Their answer comes here, and you are emailed a link to it. ' +
        `Needs a verified email address. ${MESSAGES_PER_ACCOUNT.limit} messages an hour, with those written in conversations.`,
      auth: 'session',
      body: {
        schema: StartConversationInput,
        examples: { question: { value: { subject: 'Payouts to a bank in Canada', message: MESSAGE_EXAMPLE } } },
      },
      responses: {
        '201': { description: 'Sent: the conversation and its first message.', schema: S.ConversationDetail },
        '400': invalid,
        '401': unauthenticated,
        '403': notVerifiedOrKey,
        '429': rateLimited,
      },
    },
    {
      method: 'get',
      path: '/v1/conversations/{id}',
      operationId: 'getConversation',
      tag: 'Messages',
      summary: 'A conversation',
      description: 'A conversation of yours and its messages. Getting it marks its answers read.',
      auth: 'session',
      pathParams: conversationParam,
      responses: {
        '200': { description: 'The conversation.', schema: S.ConversationDetail },
        '401': unauthenticated,
        '403': sessionOnly,
        '404': error('No conversation of yours with this id (`not_found`).'),
      },
    },
    {
      method: 'post',
      path: '/v1/conversations/{id}/messages',
      operationId: 'writeInConversation',
      tag: 'Messages',
      summary: 'Write back',
      description: `Adds a message to a conversation of yours, and emails it to the people who run this service. ${MESSAGES_PER_ACCOUNT.limit} messages an hour, with new conversations.`,
      auth: 'session',
      pathParams: conversationParam,
      body: { schema: ConversationMessageInput, examples: { reply: { value: { message: 'Thanks, that works.' } } } },
      responses: {
        '201': { description: 'Sent.', schema: S.ConversationMessageResult },
        '400': invalid,
        '401': unauthenticated,
        '403': notVerifiedOrKey,
        '404': error('No conversation of yours with this id (`not_found`).'),
        '409': conversationFull,
        '429': rateLimited,
      },
    },

    // ---- billing ----
    {
      method: 'get',
      path: '/v1/billing',
      operationId: 'getBilling',
      tag: 'Billing',
      summary: 'Your credit',
      description: 'The balance of your prepaid credit, and the ways to add to it that are set up on this server.',
      auth: 'any',
      responses: { '200': { description: 'Your credit.', schema: S.Billing }, '401': unauthenticated },
    },
    {
      method: 'post',
      path: '/v1/billing/checkout',
      operationId: 'createCheckout',
      tag: 'Billing',
      summary: 'Add credit',
      description:
        'Starts a payment and returns the page to pay on: Stripe Checkout for `card`, open for ' +
        `${STRIPE_CHECKOUT_MINUTES} minutes, or a BTCPay Server invoice for \`bitcoin\`, open for ${BTCPAY_INVOICE_MINUTES} minutes. ` +
        'After paying, the payer comes back to the billing page. The credit is added once the provider confirms the ' +
        'payment: at once for most cards, after confirmations for Bitcoin. ' +
        `From $${CREDIT_MIN_USD} to $${CREDIT_MAX_USD.toLocaleString('en-US')}; ${CHECKOUTS_PER_ACCOUNT.limit} checkouts per hour per account. Needs a verified email address.`,
      auth: 'session',
      body: { schema: CheckoutInput, examples: { card: { value: { method: 'card', amount: 25 } }, bitcoin: { value: { method: 'bitcoin', amount: 50 } } } },
      responses: {
        '201': { description: 'The pending payment, and where to pay.', schema: S.Checkout },
        '400': invalid,
        '401': unauthenticated,
        '403': error('An API key was sent, or the email address is not verified yet (`email_not_verified`).'),
        '429': rateLimited,
        '503': error(
          'That way to pay is not set up on this server, or its provider could not be reached (`payments_unavailable`).',
          { 'Retry-After': retryAfter },
        ),
      },
    },
    {
      method: 'get',
      path: '/v1/billing/payments',
      operationId: 'listPayments',
      tag: 'Billing',
      summary: 'Your payments',
      description: 'Payments to add credit, newest first: those waiting, paid, and those that expired or failed.',
      auth: 'any',
      query: queryParams(PaymentsQuery, { limit: 'How many to return, up to 100.', cursor: 'nextCursor from the previous page.' }),
      responses: { '200': { description: 'A page of payments.', schema: S.PaymentList }, '400': invalid, '401': unauthenticated },
    },
    {
      method: 'get',
      path: '/v1/billing/payments/{id}',
      operationId: 'getPayment',
      tag: 'Billing',
      summary: 'Get a payment',
      description: 'One payment. One still waiting is first checked with its provider, so it shows as paid as soon as it is.',
      auth: 'any',
      pathParams: { id: 'The payment id, such as `pay_0193f2a4b5c61a2b3c4d`.' },
      responses: {
        '200': { description: 'The payment.', schema: S.Payment },
        '401': unauthenticated,
        '404': error('No payment with this id in your account (`not_found`).'),
      },
    },
    {
      method: 'post',
      path: '/v1/billing/webhooks/stripe',
      operationId: 'stripeWebhook',
      tag: 'Billing',
      summary: 'Stripe webhook',
      description:
        'For Stripe, not for you: Checkout Session events (`checkout.session.completed`, `.async_payment_succeeded`, ' +
        '`.async_payment_failed`, `.expired`), checked by their `Stripe-Signature` header.',
      auth: 'none',
      responses: {
        '200': { description: 'Received.', schema: S.WebhookReceived },
        '400': error('The signature is missing, wrong or too old (`invalid_signature`).'),
        '503': error('Card payments are not set up on this server (`payments_unavailable`).'),
      },
    },
    {
      method: 'post',
      path: '/v1/billing/webhooks/btcpay',
      operationId: 'btcpayWebhook',
      tag: 'Billing',
      summary: 'BTCPay Server webhook',
      description:
        "For BTCPay Server, not for you: invoice events, checked by their `BTCPay-Sig` header. The invoice is then read from the store, whose word stands.",
      auth: 'none',
      responses: {
        '200': { description: 'Received.', schema: S.WebhookReceived },
        '400': error('The signature is missing or wrong (`invalid_signature`).'),
        '503': error('Bitcoin payments are not set up on this server, or the store could not be reached (`payments_unavailable`).'),
      },
    },

    // ---- payouts ----
    {
      method: 'get',
      path: '/v1/payouts',
      operationId: 'getPayouts',
      tag: 'Payouts',
      summary: 'Your payouts',
      description: config.payouts
        ? 'Where your payout setup stands with Stripe, what you have earned, what is held and what can be paid out, and the payouts made. ' +
          `Payouts are made on day ${config.payouts.day} of each month (UTC), to Stripe accounts in the United States, of earnings at least ` +
          `${config.payouts.holdDays} days old, once they reach $${config.payouts.minimumUsd}.`
        : 'This server does not make payouts: `enabled` is false.',
      auth: 'any',
      responses: { '200': { description: 'Your payouts.', schema: S.Payouts }, '401': unauthenticated },
    },
    {
      method: 'post',
      path: '/v1/payouts/onboarding',
      operationId: 'startPayoutOnboarding',
      tag: 'Payouts',
      summary: 'Set up payouts',
      description:
        "A link to Stripe's pages, where you give Stripe your identity, tax and bank details; n-dexed never sees them. " +
        'The first call makes your Stripe account. When you are done, Stripe sends you back to the [earnings page](/earnings). ' +
        `Needs a verified email address. ${PAYOUT_LINKS_PER_ACCOUNT.limit} links an hour.`,
      auth: 'session',
      responses: {
        '200': { description: "Where to send you: Stripe's onboarding.", schema: S.PayoutLink },
        '401': unauthenticated,
        '403': error('An API key was sent, or the email address is not verified yet (`email_not_verified`).'),
        '409': error('Stripe refused to set up payouts for the account (`stripe_refused`).'),
        '429': rateLimited,
        '503': error('This server does not make payouts, or Stripe could not be reached (`payouts_unavailable`).', { 'Retry-After': retryAfter }),
      },
    },
    {
      method: 'post',
      path: '/v1/payouts/dashboard',
      operationId: 'openPayoutDashboard',
      tag: 'Payouts',
      summary: 'Open the Stripe dashboard',
      description: `A link into your Stripe Express dashboard: your payouts into your bank, and your bank and tax details. ${PAYOUT_LINKS_PER_ACCOUNT.limit} links an hour, with the onboarding links.`,
      auth: 'session',
      responses: {
        '200': { description: 'Where to send you.', schema: S.PayoutLink },
        '401': unauthenticated,
        '403': error('An API key was sent.'),
        '409': error('Payouts are not set up yet (`payouts_not_set_up`), or Stripe refused (`stripe_refused`).'),
        '429': rateLimited,
        '503': error('This server does not make payouts, or Stripe could not be reached (`payouts_unavailable`).', { 'Retry-After': retryAfter }),
      },
    },

    // ---- admin ----
    {
      method: 'get',
      path: '/v1/admin/machines',
      operationId: 'listAllMachines',
      tag: 'Admin',
      summary: 'Every machine',
      description:
        'Every machine enrolled in the network, from every account, newest first, each with its owner. ' +
        'For the [admin page](/admin). It reads the whole fleet, so it is not for polling.',
      auth: 'session',
      query: queryParams(AdminMachinesQuery, {
        includeRemoved: 'Also list machines their owners removed, with `status` `deleted`.',
      }),
      responses: {
        '200': { description: 'The machines.', schema: S.AdminMachineList },
        '400': invalid,
        '401': unauthenticated,
        '403': error('An API key was sent, or the account is not an administrator of this service (`admin_only`).'),
      },
    },
    {
      method: 'get',
      path: '/v1/admin/users',
      operationId: 'listUsers',
      tag: 'Admin',
      summary: 'Every account',
      description:
        'Every account that has signed up, newest first, with how many machines it has and its credit. ' +
        'For the [users page](/users). It reads the whole table, so it is not for polling.',
      auth: 'session',
      responses: {
        '200': { description: 'The accounts.', schema: S.AdminUserList },
        '401': unauthenticated,
        '403': error('An API key was sent, or the account is not an administrator of this service (`admin_only`).'),
      },
    },
    {
      method: 'get',
      path: '/v1/admin/emails',
      operationId: 'listEmails',
      tag: 'Admin',
      summary: 'Emails sent',
      description:
        'The emails the service sent, or failed to send, newest first: what each was, its address, the account it was about and whether the mail service accepted it. ' +
        `Never the message itself, whose links sign people in. Each is kept for ${EMAIL_LOG_DAYS} days, and deleting an account deletes its emails. For the [emails page](/emails).`,
      auth: 'session',
      query: queryParams(AdminEmailsQuery, { days: `The emails of the last this many days, 1 to ${EMAIL_LOG_DAYS}.` }),
      responses: {
        '200': { description: 'The emails.', schema: S.AdminEmailList },
        '400': invalid,
        '401': unauthenticated,
        '403': error('An API key was sent, or the account is not an administrator of this service (`admin_only`).'),
      },
    },
    {
      method: 'get',
      path: '/v1/admin/welcome-email',
      operationId: 'getWelcomeEmail',
      tag: 'Admin',
      summary: 'The welcome email',
      description:
        'How many accounts have a confirmed address, and how many of them have had the welcome email, which each gets once, as soon as its address is confirmed: ' +
        'it shows their address and links to the FAQ and to their messages page, and to [unsubscribe](#unsubscribe). ' +
        'It reads every account, so it is for the [emails page](/emails), not for polling often.',
      auth: 'session',
      responses: {
        '200': { description: 'The counts.', schema: S.WelcomeEmail },
        '401': unauthenticated,
        '403': notAdmin,
      },
    },
    {
      method: 'post',
      path: '/v1/admin/welcome-email/test',
      operationId: 'testWelcomeEmail',
      tag: 'Admin',
      summary: 'Send yourself the welcome email',
      description:
        'Sends the welcome email to your own address, to see it as accounts will. It does not count as your welcome. ' +
        'Its unsubscribe links are for your own account.',
      auth: 'session',
      responses: {
        '200': { description: 'Sent.', schema: S.WelcomeEmailTest },
        '401': unauthenticated,
        '403': notAdmin,
        '503': emailUnavailable,
      },
    },
    {
      method: 'post',
      path: '/v1/admin/welcome-email/send',
      operationId: 'sendWelcomeEmail',
      tag: 'Admin',
      summary: 'Send the welcome email',
      description:
        'Starts sending the welcome email to every account with a confirmed address that has not had it, and has not [unsubscribed](#unsubscribe), one at a time in the background, and answers at once. ' +
        'Accounts get it when their address is confirmed, so these are the ones confirmed before that, and any whose email failed. ' +
        'No account gets it twice, even when this is called again while it runs, or while an account confirms its address. An email that fails is tried again the next time. ' +
        'Each email shows on [the list of emails sent](#listEmails) as it goes out.',
      auth: 'session',
      responses: {
        '202': { description: 'Started, or nothing to send (`queued` 0).', schema: S.WelcomeEmailSend },
        '401': unauthenticated,
        '403': notAdmin,
      },
    },

    {
      method: 'get',
      path: '/v1/admin/conversations',
      operationId: 'listAllConversations',
      tag: 'Admin',
      summary: 'Messages from accounts',
      description:
        `Every account's conversations with the administrators, latest message first: at most ${CONVERSATION_LIST_MAX.toLocaleString('en-US')}. ` +
        '`lastFrom` `user` means the account wrote last and waits for an answer. For the [inbox](/inbox).',
      auth: 'session',
      responses: {
        '200': { description: 'The conversations.', schema: S.AdminConversationList },
        '401': unauthenticated,
        '403': notAdmin,
      },
    },
    {
      method: 'get',
      path: '/v1/admin/conversations/{id}',
      operationId: 'getAnyConversation',
      tag: 'Admin',
      summary: 'A conversation with an account',
      description: "Any account's conversation and its messages. Unlike the account's own, it does not mark anything read.",
      auth: 'session',
      pathParams: conversationParam,
      responses: {
        '200': { description: 'The conversation.', schema: S.AdminConversationDetail },
        '401': unauthenticated,
        '403': notAdmin,
        '404': error('No conversation with this id (`not_found`).'),
      },
    },
    {
      method: 'post',
      path: '/v1/admin/conversations/{id}/messages',
      operationId: 'answerConversation',
      tag: 'Admin',
      summary: 'Answer an account',
      description:
        "Adds your answer to an account's conversation, and emails the account's address a link to it. The email does not hold the answer: " +
        'the account reads it on its messages page, signed in.',
      auth: 'session',
      pathParams: conversationParam,
      body: { schema: ConversationMessageInput, examples: { answer: { value: { message: 'Yes: Stripe pays out to Canadian banks. Set it up on the Earnings page.' } } } },
      responses: {
        '201': { description: 'Answered.', schema: S.AdminConversationMessageResult },
        '400': invalid,
        '401': unauthenticated,
        '403': notAdmin,
        '404': error('No conversation with this id (`not_found`).'),
        '409': conversationFull,
      },
    },

    // ---- service ----
    {
      method: 'get',
      path: '/healthz',
      operationId: 'health',
      tag: 'Service',
      summary: 'Health check',
      description: 'For the load balancer. It does not touch the database.',
      auth: 'none',
      responses: {
        '200': { description: 'Serving.', schema: S.Health },
        '503': { description: 'Shutting down: requests in progress are finishing.', schema: S.Health },
      },
    },
    {
      method: 'get',
      path: '/',
      operationId: 'serviceInfo',
      tag: 'Service',
      summary: 'Service information',
      description:
        'The service name, where the documentation is, and a list of endpoints. A browser, whose `Accept` header prefers `text/html`, gets the website instead.',
      auth: 'none',
      responses: { '200': { description: 'About the service.', schema: S.ServiceInfo } },
    },
  ];
}

// ---- the document ----

function overview(config: Config): string {
  const mib = config.maxBodyBytes / 1024 / 1024;
  return `Run a language model on your own machine with \`n-dexed serve\`, register the machine here, and send \
OpenAI-compatible requests to this API. Each request runs on one of your machines that is online, serves the \
requested model and is idle. Token usage is recorded per machine.

## Quick start

1. Create an account at [/signup](/signup), or with \`POST /v1/auth/signup\`. The response has a session token. \
Open the link emailed to you to verify the address.
2. Create an API key with \`POST /v1/account/api-keys\`, for programs and SDKs. It is shown once.
3. Register a machine with \`POST /v1/machines\`. It must be reachable from the internet over HTTPS. \
\`"status": "online"\` means it is ready; otherwise \`health.lastError\` says why.
4. Send requests to \`POST /v1/chat/completions\`, or use an OpenAI SDK:

\`\`\`python
from openai import OpenAI

client = OpenAI(base_url="https://<this host>/v1", api_key="ndx_...")
client.chat.completions.create(
    model="auto",
    messages=[{"role": "user", "content": "Hi"}],
)
\`\`\`

## Authentication

Send \`Authorization: Bearer <credential>\`.

| Credential | Lasts | Can call |
| --- | --- | --- |
| Session token, from sign-up or login | ${config.sessionTtlSeconds / 3600} hours, or until the password changes | Everything |
| API key (\`ndx_…\`) | Until deleted | Machines, usage and inference |
| License key (\`ndr_…\`), for the n-dexed router of a private AI customer | Until replaced | Router reports and downloads |

## Accounts

- Sign-up emails a link to verify the address. API keys and machines need a verified address. The link works for \
${config.emailVerificationTtlHours} hours; \`POST /v1/account/verification-email\` sends a new one.
- A new address takes effect when the link sent to it is opened. Until then it shows as \`pendingEmail\`.
- \`POST /v1/auth/password-reset\` emails a link to choose a new password. It works once, for \
${duration(config.passwordResetTtlMinutes * 60_000)}, and ends every session.
- People can do all of this in a browser: [sign up](/signup), [log in](/login), [reset a password](/reset-password).

## Routing

- A machine runs one request at a time. When every suitable machine is busy, a request waits up to \
${duration(config.queueTimeoutMs)}, then fails with \`503 machines_busy\`.
- \`model\` picks machines that serve it: a model id, or a size, \`small\`, \`medium\`, \`large\` or \`frontier\`, \
which any model of that size answers. \`"auto"\`, or no \`model\`, means any of your machines.
- If a machine fails before answering, the request moves to another, up to ${config.maxUpstreamAttempts} in all.
- A request can run for up to ${duration(config.upstreamTimeoutMs)}.
- Responses name the machine and the request: \`x-ndexed-machine-id\` and \`x-request-id\`.
- Machines with a recent n-dexed, yours and those on the network, let the model read the web for your requests: the \
pages a message links to, or a web search when it asks about something current. The reply lists the pages in \
\`message.sources\`. \`"web": false\` answers without it.

## The network

When none of your machines can answer a request (you have none, none serves the model or size, or they are \
offline), it goes to a machine another account runs and has opened to the network, if one serves it. You pay for \
those requests from prepaid credit, which you add on the [billing page](/billing) by card or with Bitcoin.

- A request costs its prompt and completion tokens at the price of the answering model's size, per million tokens:

| Size | Parameters | Prompt | Completion |
| --- | --- | --- | --- |
${TIERS.map((t) => `| \`${t.id}\` | ${t.size} | ${usd(t.input)} | ${usd(t.output)} |`).join('\n')}

- The size comes from the parameter count the machine published for the model. Only models with one are offered.
- A machine's error or failure costs nothing. If you leave a stream early, you pay for what was generated, with the \
prompt estimated at a token for every 4 bytes of the request when the machine sent no counts.
- With no credit left, such requests fail with \`402 insufficient_credit\`. The last request before the credit runs \
out can take it a little below zero.
- Responses say \`x-ndexed-network: true\` and name the model and its size in \`x-ndexed-model\` and \
\`x-ndexed-tier\`, not the machine. The machine's owner is not told who sent the request.
- **Machines on the network belong to other people, and they process your prompts and answers.** Don't send what \
you would not share with them.
- To serve the network with a machine of yours, turn on its switch on the [Machines](/machines) page, or send \
\`{"serveNetwork": true}\` to \`PATCH /v1/machines/{id}\`.

## Usage

- Each request is recorded with the token counts its machine reports.
- If you leave a stream early, completion tokens are estimated and \`usageReported\` is \`false\`. Report the real \
counts with \`POST /v1/requests/{requestId}/usage\`.
- Request records are kept ${config.usageRecordTtlDays} days, hourly totals ${config.usageRecordTtlDays * 4} days and \
daily totals indefinitely. Times are UTC.
- Machines earn ${OWNER_SHARE_PERCENT}% of what other accounts pay for the requests they serve them. \
\`GET /v1/earnings\` adds it up by month${config.payouts ? ', and `GET /v1/payouts` shows what is owed and paid out' : ''}.

## Errors

Errors have OpenAI's shape, so OpenAI SDKs raise them as usual:

\`\`\`json
{
  "error": {
    "message": "machine not found",
    "type": "not_found_error",
    "code": "not_found"
  }
}
\`\`\`

| Status | Meaning | Code |
| --- | --- | --- |
| 400 | Invalid input. The message names the field. | \`invalid_endpoint\`, \`api_key_limit\`, \`invalid_token\` |
| 401 | Missing, invalid or expired credentials, or a wrong password | \`invalid_credentials\` |
| 402 | No credit for a request only the network can answer | \`insufficient_credit\` |
| 403 | An API key where a session token is needed, an email address not verified yet, a suspended license key, or an administrator's endpoint | \`email_not_verified\`, \`license_suspended\`, \`admin_only\` |
| 404 | Not found | \`not_found\`, \`model_not_found\`, \`route_not_found\` |
| 409 | Conflict | \`email_taken\`, \`already_verified\`, \`machine_limit\`, \`usage_already_reported\`, \`concurrent_update\`, \`network_request\`, \`router_limit\`, \`conversation_full\` |
| 413, 415 | The body is over ${mib} MiB, or is not JSON | |
| 429 | Too many attempts or emails. Wait \`Retry-After\` seconds. | \`rate_limited\` |
| 502 | No machine could complete the request | \`machine_failed\`, \`upstream_error\` |
| 503 | No machine can take the request now, an email could not be sent, or a payment provider could not be reached. Wait \`Retry-After\` seconds. | \`no_machines\`, \`no_machine_online\`, \`machines_busy\`, \`credentials_unavailable\`, \`email_unavailable\`, \`payments_unavailable\` |
| 504 | The machine took too long | \`machine_timeout\` |

Errors from the machine itself, such as \`400\` for an empty \`messages\`, are passed on unchanged.

## Limits

- ${config.signupsPerHourPerIp} sign-ups per hour and ${config.loginsPerMinutePerIp} logins per minute from one IP \
address, and ${LOGIN_ATTEMPTS_PER_EMAIL.limit} logins per ${LOGIN_ATTEMPTS_PER_EMAIL.windowMs / 60_000} minutes for \
one email.
- ${config.passwordResetsPerHourPerIp} password-reset requests per hour from one IP address, and \
${PASSWORD_RESETS_PER_EMAIL.limit} per hour for one email. ${VERIFICATION_EMAILS_PER_ACCOUNT.limit} verification \
emails per hour for one account.
- ${config.maxMachinesPerAccount} machines and ${config.maxApiKeysPerAccount} API keys per account.
- Request bodies up to ${mib} MiB.`;
}

const SECURITY: Record<Operation['auth'], OpenAPIV3.SecurityRequirementObject[]> = {
  none: [],
  session: [{ session: [] }],
  any: [{ session: [] }, { apiKey: [] }],
  download: [{ session: [] }, { apiKey: [] }, { license: [] }],
  license: [{ license: [] }],
};

export function buildOpenApiDocument(config: Config): OpenAPIV3.Document {
  const requests = components(REQUEST_SCHEMAS, 'input');
  const responses = components(RESPONSE_SCHEMAS, 'output');
  const clash = Object.keys(requests.schemas).filter((id) => id in responses.schemas);
  if (clash.length) throw new Error(`schema ids used twice: ${clash.join(', ')}`);

  const ref = (schema: z.ZodType, from: typeof requests): OpenAPIV3.ReferenceObject => {
    const id = from.ids.get(schema);
    if (!id) throw new Error('a documented schema is not listed in REQUEST_SCHEMAS or RESPONSE_SCHEMAS');
    return { $ref: `#/components/schemas/${id}` };
  };

  const paths: OpenAPIV3.PathsObject = {};
  for (const op of buildOperations(config)) {
    const names = [...op.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);
    const parameters: OpenAPIV3.ParameterObject[] = names.map((name) => {
      const description = op.pathParams?.[name];
      if (!description) throw new Error(`${op.operationId}: path parameter ${name} is not described`);
      return { name, in: 'path', required: true, description, schema: { type: 'string' } };
    });
    parameters.push(...(op.query ?? []));

    const operation: OpenAPIV3.OperationObject = {
      operationId: op.operationId,
      tags: [op.tag],
      summary: op.summary,
      ...(op.description ? { description: op.description } : {}),
      security: SECURITY[op.auth],
      ...(parameters.length ? { parameters } : {}),
      ...(op.body
        ? {
            requestBody: {
              required: op.body.required ?? true,
              content: { 'application/json': { schema: ref(op.body.schema, requests), examples: op.body.examples } },
            },
          }
        : {}),
      responses: Object.fromEntries(
        Object.entries(op.responses).map(([status, r]) => {
          const content = {
            ...(r.schema ? { 'application/json': { schema: ref(r.schema, responses) } } : {}),
            ...r.content,
          };
          return [
            status,
            {
              description: r.description,
              ...(r.headers ? { headers: r.headers } : {}),
              ...(Object.keys(content).length ? { content } : {}),
            },
          ];
        }),
      ),
    };
    (paths[op.path] ??= {})[op.method] = operation;
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'n-dexed cloud API',
      version: '1.0',
      description: overview(config),
    },
    tags: TAGS.map((t) => ({ ...t })),
    paths,
    components: {
      schemas: { ...requests.schemas, ...responses.schemas },
      securitySchemes: {
        session: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description:
            `A session token from sign-up, login or a password change. It lasts ${config.sessionTtlSeconds / 3600} hours, ` +
            'or until the password changes, and can call every endpoint.',
        },
        apiKey: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'ndx_…',
          description:
            'An API key from POST /v1/account/api-keys. It can call the machine, usage and inference endpoints, ' +
            'but not account settings or API keys.',
        },
        license: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'ndr_…',
          description:
            "A private AI customer's license key, which the administrators of this service make. The customer's n-dexed routers use it to report " +
            'their machines and to download n-dexed.',
        },
      },
    },
  };
}

// ---- zod to JSON Schema ----

/** Removes noise from generated schemas: regexes behind formats, and the safe-integer bounds of int(). */
function tidy(ctx: { jsonSchema: Record<string, unknown> }) {
  const s = ctx.jsonSchema;
  if (s.format && s.pattern) delete s.pattern;
  if (s.maximum === Number.MAX_SAFE_INTEGER) delete s.maximum;
  if (s.minimum === Number.MIN_SAFE_INTEGER) delete s.minimum;
}

function toJsonSchema(schema: z.ZodType, io: 'input' | 'output') {
  const { $schema: _, ...json } = z.toJSONSchema(schema, { io, override: tidy });
  return json as { properties?: Record<string, unknown>; required?: string[] };
}

/** Converts named zod schemas to components that refer to each other by $ref. */
function components(named: Record<string, z.ZodType>, io: 'input' | 'output') {
  const registry = z.registry<{ id: string }>();
  const ids = new Map<z.ZodType, string>();
  for (const [id, schema] of Object.entries(named)) {
    registry.add(schema, { id });
    ids.set(schema, id);
  }
  const { schemas: generated } = z.toJSONSchema(registry, {
    io,
    uri: (id) => `#/components/schemas/${id}`,
    override: tidy,
  });
  const schemas: Record<string, Schema> = {};
  for (const [id, s] of Object.entries(generated)) {
    // Each one is generated as a standalone document; inside OpenAPI it is not.
    const { $schema: _s, $id: _i, ...rest } = s as Record<string, unknown>;
    schemas[id] = rest as Schema;
  }
  return { ids, schemas };
}
