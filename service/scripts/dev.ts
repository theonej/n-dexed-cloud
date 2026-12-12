// Runs the control plane locally with an in-process DynamoDB (dynalite), no
// AWS account needed. Data lives only as long as the process.
//
//   npm run dev
//
// Machine endpoints on this computer and plain http:// are allowed, so a
// local "n-dexed serve" can be registered. Emails (verification, password
// reset) are printed here instead of sent, so their links can be opened.

import { randomBytes } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { LocalCipher } from '../src/crypto/cipher.js';
import type { Mailer } from '../src/email/mailer.js';
import { startLocalDynamo } from '../test/support/dynamo.js';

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
const mailer: Mailer = {
  async send(email) {
    console.log(`\n──── email to ${email.to}: ${email.subject}\n${email.text}\n────\n`);
  },
};
const { app, services } = buildApp({
  config,
  db: dynamo.db,
  cipher: new LocalCipher(config.localSecretsKey!),
  mailer,
  logger: { level: config.logLevel, transport: undefined },
});
await app.listen({ port: config.port, host: config.host });
if (config.healthCheckEnabled) services.health.start();
console.log(`API documentation: ${config.publicUrl}/docs`);
console.log(`Sign up: ${config.publicUrl}/signup   Log in: ${config.publicUrl}/login`);

const stop = async () => {
  await services.health.stop();
  await app.close();
  await dynamo.close();
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
