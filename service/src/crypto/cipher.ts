// Machine credentials (a bearer key or an mTLS private key) must be usable by
// the service, so they are encrypted rather than hashed. In AWS a KMS key does
// it; the encryption context binds each ciphertext to its machine and account,
// so a ciphertext copied onto another item fails to decrypt.

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { DecryptCommand, EncryptCommand, KMSClient } from '@aws-sdk/client-kms';

export type EncryptionContext = Record<string, string>;

export interface SecretCipher {
  encrypt(plaintext: string, context: EncryptionContext): Promise<string>;
  decrypt(ciphertext: string, context: EncryptionContext): Promise<string>;
}

export class KmsCipher implements SecretCipher {
  private readonly kms: KMSClient;

  constructor(
    private readonly keyId: string,
    region?: string,
  ) {
    this.kms = new KMSClient(region ? { region } : {});
  }

  async encrypt(plaintext: string, context: EncryptionContext): Promise<string> {
    const out = await this.kms.send(
      new EncryptCommand({ KeyId: this.keyId, Plaintext: Buffer.from(plaintext, 'utf8'), EncryptionContext: context }),
    );
    return 'kms:' + Buffer.from(out.CiphertextBlob!).toString('base64');
  }

  async decrypt(ciphertext: string, context: EncryptionContext): Promise<string> {
    if (!ciphertext.startsWith('kms:')) throw new Error('ciphertext was not produced by KMS');
    const out = await this.kms.send(
      new DecryptCommand({
        KeyId: this.keyId,
        CiphertextBlob: Buffer.from(ciphertext.slice(4), 'base64'),
        EncryptionContext: context,
      }),
    );
    return Buffer.from(out.Plaintext!).toString('utf8');
  }
}

/** AES-256-GCM with a key from the environment, for local development and tests. */
export class LocalCipher implements SecretCipher {
  constructor(private readonly key: Buffer) {
    if (key.length !== 32) throw new Error('LocalCipher needs a 32-byte key');
  }

  async encrypt(plaintext: string, context: EncryptionContext): Promise<string> {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv);
    c.setAAD(aad(context));
    const body = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
    return 'local:' + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
  }

  async decrypt(ciphertext: string, context: EncryptionContext): Promise<string> {
    if (!ciphertext.startsWith('local:')) throw new Error('ciphertext was not produced by LocalCipher');
    const raw = Buffer.from(ciphertext.slice(6), 'base64');
    const d = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
    d.setAAD(aad(context));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  }
}

function aad(context: EncryptionContext): Buffer {
  const sorted = Object.keys(context)
    .sort()
    .map((k) => [k, context[k]]);
  return Buffer.from(JSON.stringify(sorted), 'utf8');
}
