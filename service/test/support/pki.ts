// Test certificates made with the openssl command: an authority, a server
// certificate for localhost and 127.0.0.1, and client certificates, like the
// ones "n-dexed install" creates (ECDSA P-256).

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface Pki {
  caCert: string;
  serverCert: string;
  serverKey: string;
  issueClient(name: string): { cert: string; key: string };
  dir: string;
  cleanup(): void;
}

export function opensslAvailable(): boolean {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export function createPki(): Pki {
  const dir = mkdtempSync(join(tmpdir(), 'ndexed-pki-'));
  const run = (...args: string[]) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
  const file = (name: string) => readFileSync(join(dir, name), 'utf8');
  const key = (name: string) => run('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', name);

  writeFileSync(
    join(dir, 'ext.cnf'),
    [
      '[ca]',
      'basicConstraints=critical,CA:TRUE',
      'keyUsage=critical,keyCertSign,cRLSign',
      '[server]',
      'basicConstraints=CA:FALSE',
      'keyUsage=critical,digitalSignature',
      'extendedKeyUsage=serverAuth',
      'subjectAltName=DNS:localhost,IP:127.0.0.1',
      '[client]',
      'basicConstraints=CA:FALSE',
      'keyUsage=critical,digitalSignature',
      'extendedKeyUsage=clientAuth',
      '',
    ].join('\n'),
  );

  key('ca.key');
  run('req', '-new', '-key', 'ca.key', '-subj', '/CN=test authority', '-out', 'ca.csr');
  run('x509', '-req', '-sha256', '-in', 'ca.csr', '-signkey', 'ca.key', '-days', '30', '-extfile', 'ext.cnf', '-extensions', 'ca', '-out', 'ca.crt');

  let serial = 1;
  const issue = (name: string, profile: 'server' | 'client', cn: string) => {
    key(`${name}.key`);
    run('req', '-new', '-key', `${name}.key`, '-subj', `/CN=${cn}`, '-out', `${name}.csr`);
    run(
      'x509', '-req', '-sha256', '-in', `${name}.csr`, '-CA', 'ca.crt', '-CAkey', 'ca.key', '-set_serial', String(++serial),
      '-days', '30', '-extfile', 'ext.cnf', '-extensions', profile, '-out', `${name}.crt`,
    );
    return { cert: file(`${name}.crt`), key: file(`${name}.key`) };
  };

  const server = issue('server', 'server', 'localhost');
  return {
    caCert: file('ca.crt'),
    serverCert: server.cert,
    serverKey: server.key,
    issueClient: (name) => issue(`client-${name}`, 'client', name),
    dir,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}
