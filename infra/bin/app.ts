#!/usr/bin/env node
// Deploys the data and service stacks. GitHub Actions runs this on pushes to
// main (.github/workflows/deploy.yml); bin/github.ts sets up its AWS role.
//
// Context options (cdk deploy -c name=value):
//   emailFrom       required: sender of verification and password-reset emails, such as
//                   "n-dexed cloud <no-reply@example.com>"; its domain must be verified in SES
//   domainName      the API's DNS name, such as api.example.com, in a Route 53 hosted zone of
//                   this account: the stack creates its certificate and points it at the
//                   load balancer (strongly recommended)
//   hostedZoneName  hosted zone of domainName (default: domainName without its first label)
//   siteDomainName  the website's DNS name, such as example.com, in the same hosted zone; the
//                   stack serves it and www.<it> (redirected) with their own certificate
//   publicUrl       the address people use; links in emails point to it (default:
//                   https://<siteDomainName>, https://<domainName>, or the load balancer's DNS name)
//   sesRegion       region of the SES identity, when it is not the stack's region
//   sesConfigurationSet  SES configuration set to send with, for bounce and complaint events
//   reportEmailTo   addresses, separated by commas, that get a daily email of page views and
//                   sign-ups (default none: no report)
//   reportHourUtc   the hour (UTC, 0-23) after which the previous day's report is sent (default 13)
//   adminEmails     addresses, separated by commas, of the accounts that administer the service:
//                   signed in with one, verified, the /admin page lists every machine (default none)
//   salesEmailTo    the one address that messages from the contact form on /private-ai go to
//                   (default: the service's, sales@n-dexed.com)
//   messagesEmailTo addresses, separated by commas, that are emailed the messages accounts send
//                   the administrators from the Messages page (default: the adminEmails)
//   certificateArn  an existing ACM certificate for HTTPS, instead of the one domainName creates
//   binariesBucket  S3 bucket of n-dexed binaries that people download, laid out as
//                   n-dexed's scripts/publish.sh uploads them (default n-dexed-binaries;
//                   "none" turns downloads off)
//   binariesRegion  region of that bucket, when it is not the stack's region
//   paymentsSecretName  Secrets Manager secret, made outside the stack, holding the payment
//                   secrets as JSON (STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, BTCPAY_API_KEY,
//                   BTCPAY_WEBHOOK_SECRET); without it, payments are off
//   btcpayUrl       the BTCPay Server's address, for Bitcoin payments
//   btcpayStoreId   the BTCPay store's id, for Bitcoin payments
//   payoutsEnabled  "true" to pay machine owners their earnings once a month through Stripe
//                   Connect, with the Stripe key in paymentsSecretName (default off)
//   payoutDay       the day of the month (UTC, 1-28) payouts are made (default 1)
//   payoutMinimumUsd  the least a payout can be, in whole dollars (default 25)
//   payoutHoldDays  days earnings wait before they can be paid out (default 30)
//   natGateways     NAT gateways / fixed egress IPs, default 1 (2 for AZ redundancy)
//   minTasks        default 2
//   maxTasks        default 10
//   stackPrefix     default NdexedCloud

import { App, Tags } from 'aws-cdk-lib';
import { DataStack } from '../lib/data-stack.js';
import { ServiceStack } from '../lib/service-stack.js';

const app = new App();
const ctx = (key: string): string | undefined => app.node.tryGetContext(key) ?? undefined;
const num = (key: string, fallback: number): number => {
  const v = ctx(key);
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`context ${key} must be a non-negative integer`);
  return n;
};

const env = { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION };
const prefix = ctx('stackPrefix') ?? 'NdexedCloud';

const data = new DataStack(app, `${prefix}Data`, {
  env,
  terminationProtection: true,
  description: 'n-dexed cloud: DynamoDB table, credential encryption key, session signing secret',
});

const emailFrom = ctx('emailFrom');
if (!emailFrom) {
  throw new Error(
    'context emailFrom is required: the sender of verification and password-reset emails, on a domain verified in SES. ' +
      'Deploy with -c emailFrom="n-dexed cloud <no-reply@example.com>"',
  );
}

const natGateways = num('natGateways', 1);
if (natGateways < 1) throw new Error('natGateways must be at least 1: tasks reach machines through NAT');

const binariesBucket = ctx('binariesBucket') ?? 'n-dexed-binaries';

new ServiceStack(app, `${prefix}Service`, {
  env,
  description: 'n-dexed cloud: control plane API on Fargate behind an ALB',
  table: data.table,
  credentialsKey: data.credentialsKey,
  sessionSecret: data.sessionSecret,
  domainName: ctx('domainName'),
  hostedZoneName: ctx('hostedZoneName'),
  certificateArn: ctx('certificateArn'),
  siteDomainName: ctx('siteDomainName'),
  publicUrl: ctx('publicUrl'),
  email: { from: emailFrom, region: ctx('sesRegion'), configurationSet: ctx('sesConfigurationSet') },
  report: {
    to: (ctx('reportEmailTo') ?? '').split(','),
    hourUtc: ctx('reportHourUtc') === undefined ? undefined : num('reportHourUtc', 13),
  },
  adminEmails: (ctx('adminEmails') ?? '').split(','),
  salesEmailTo: ctx('salesEmailTo'),
  messagesEmailTo: (ctx('messagesEmailTo') ?? '').split(','),
  binaries: binariesBucket === 'none' ? undefined : { bucket: binariesBucket, region: ctx('binariesRegion') },
  payments: { secretName: ctx('paymentsSecretName'), btcpayUrl: ctx('btcpayUrl'), btcpayStoreId: ctx('btcpayStoreId') },
  payouts: {
    enabled: (() => {
      const v = ctx('payoutsEnabled');
      if (v === undefined || v === 'false') return false;
      if (v === 'true') return true;
      throw new Error(`context payoutsEnabled must be true or false; got ${JSON.stringify(v)}`);
    })(),
    day: ctx('payoutDay') === undefined ? undefined : num('payoutDay', 1),
    minimumUsd: ctx('payoutMinimumUsd') === undefined ? undefined : num('payoutMinimumUsd', 25),
    holdDays: ctx('payoutHoldDays') === undefined ? undefined : num('payoutHoldDays', 30),
  },
  natGateways,
  minTasks: num('minTasks', 2),
  maxTasks: num('maxTasks', 10),
});

Tags.of(app).add('project', 'n-dexed-cloud');
