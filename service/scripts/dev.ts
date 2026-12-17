// Runs the control plane locally with an in-process DynamoDB (dynalite), no
// AWS account needed. Data lives only as long as the process.
//
//   npm run dev
//
// Machine endpoints on this computer and plain http:// are allowed, so a
// local "n-dexed serve" can be registered. Emails (verification, password
// reset, welcome) are printed here instead of sent, so their links can be
// opened, and kept for /dev/emails, which shows each as its recipient would
// see it (scripts/devEmails.ts).
// Downloads are off unless BINARIES_BUCKET names the bucket of n-dexed
// binaries; they then use this computer's AWS credentials to list it.

import { randomBytes } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { LocalCipher } from '../src/crypto/cipher.js';
import { ReleaseStore, S3ReleaseSource } from '../src/releases/store.js';
import { startLocalDynamo } from '../test/support/dynamo.js';
import { DevMailbox, devEmailRoutes } from './devEmails.js';

const dynamo = await startLocalDynamo('ndexed-dev');
const config = loadConfig({
  JWT_SECRET: randomBytes(32).toString('hex'),
  LOCAL_SECRETS_KEY: randomBytes(32).toString('base64'),
  TABLE_NAME: dynamo.db.table,
  ALLOW_PRIVATE_UPSTREAMS: 'true',
  ALLOW_PLAINTEXT_UPSTREAMS: 'true',
  HOST: '127.0.0.1',
  PUBLIC_URL: `http://127.0.0.1:${process.env.PORT ?? 8080}`,
  ...process.env,
});
const mailer = new DevMailbox(config.publicUrl!);
const { app, services } = buildApp({
  config,
  db: dynamo.db,
  cipher: new LocalCipher(config.localSecretsKey!),
  mailer,
  releases: config.binariesBucket
    ? new ReleaseStore(new S3ReleaseSource(config.binariesBucket, config.binariesRegion ?? config.awsRegion), {
        linkTtlSeconds: config.downloadLinkTtlSeconds,
        onError: (err) => console.error('could not read the binaries bucket:', err),
      })
    : null,
  logger: { level: config.logLevel, transport: undefined },
});
devEmailRoutes(app, mailer, (to) => services.welcome.email({ accountId: 'acct_preview', email: to }));
await app.listen({ port: config.port, host: config.host });
if (config.healthCheckEnabled) services.health.start();
services.traffic.start();
services.report.start();
console.log(`API documentation: ${config.publicUrl}/docs`);
console.log(`Sign up: ${config.publicUrl}/signup   Log in: ${config.publicUrl}/login`);
console.log(`Emails, instead of sending them: ${config.publicUrl}/dev/emails   The welcome email: ${config.publicUrl}/dev/emails/welcome`);
console.log(
  config.binariesBucket
    ? `Downloads: ${config.publicUrl}/downloads, from s3://${config.binariesBucket}`
    : 'Downloads are off: set BINARIES_BUCKET to the bucket of n-dexed binaries to turn them on.',
);

const stop = async () => {
  await services.health.stop();
  await services.report.stop();
  await app.close();
  await services.traffic.stop();
  await dynamo.close();
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
