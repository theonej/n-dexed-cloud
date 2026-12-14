import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { KmsCipher, LocalCipher } from './crypto/cipher.js';
import { createDb } from './db/client.js';
import { SesMailer } from './email/mailer.js';
import { ReleaseStore, S3ReleaseSource } from './releases/store.js';

const config = loadConfig();
if (!config.emailFrom) throw new Error('EMAIL_FROM is required: verification and password-reset emails are sent from it, through SES');
if (!config.publicUrl) throw new Error('PUBLIC_URL is required: links in emails point to it, for example https://api.example.com');
const db = createDb({ tableName: config.tableName, region: config.awsRegion, endpoint: config.dynamoEndpoint });
const cipher = config.kmsKeyId ? new KmsCipher(config.kmsKeyId, config.awsRegion) : new LocalCipher(config.localSecretsKey!);
const mailer = new SesMailer({
  from: config.emailFrom,
  region: config.sesRegion ?? config.awsRegion,
  configurationSet: config.sesConfigurationSet,
});
const { app, services } = buildApp({ config, db, cipher, mailer, releases: releaseStore() });

/** The binaries people download, from BINARIES_BUCKET; without it, downloads are off. */
function releaseStore(): ReleaseStore | null {
  if (!config.binariesBucket) return null;
  return new ReleaseStore(new S3ReleaseSource(config.binariesBucket, config.binariesRegion ?? config.awsRegion), {
    linkTtlSeconds: config.downloadLinkTtlSeconds,
    onError: (err) => app.log.warn({ err }, 'could not read the binaries bucket'),
  });
}

await app.listen({ port: config.port, host: config.host });
if (config.healthCheckEnabled) services.health.start();
services.traffic.start();
services.report.start();
services.payoutJob.start();

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info({ signal, activeLeases: services.scheduler.activeLeases }, 'shutting down; letting requests finish');
  // Fail load balancer health checks; ECS has already started deregistering the task.
  services.state.draining = true;
  const deadline = setTimeout(() => {
    app.log.error('requests still running at the end of the grace period; exiting');
    void services.scheduler.releaseAll().finally(() => process.exit(1));
  }, config.shutdownGraceMs);
  deadline.unref();
  try {
    await services.health.stop();
    await services.report.stop();
    await services.payoutJob.stop();
    await app.close(); // waits for requests in flight, streams included
    await services.traffic.stop(); // the last page views
    await services.scheduler.releaseAll();
    await services.recorder.drain();
    await services.outbox.idle(); // emails still being sent
    process.exit(0);
  } catch (err) {
    app.log.error({ err }, 'shutdown failed');
    process.exit(1);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
