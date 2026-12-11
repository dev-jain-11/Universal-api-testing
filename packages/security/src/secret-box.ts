import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Authenticated encryption (AES-256-GCM) for credentials at rest.
 * The key comes from the environment and never leaves this object. Callers pass
 * associated data (e.g. the record id) so a ciphertext cannot be moved to another record.
 */

export interface EncryptedSecret {
  /** Format version, for future key rotation / algorithm changes. */
  v: 1;
  alg: 'aes-256-gcm';
  iv: string;
  tag: string;
  ct: string;
}

export class SecretKeyError extends Error {
  override name = 'SecretKeyError';
}

export class SecretDecryptError extends Error {
  override name = 'SecretDecryptError';
  constructor() {
    super('Stored credential could not be decrypted (wrong key or tampered data)');
  }
}

const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Accepts 32 bytes as base64 (44 chars) or hex (64 chars). */
export function parseSecretKey(raw: string): Buffer {
  const value = raw.trim();
  let key: Buffer | null = null;
  if (/^[0-9a-fA-F]{64}$/.test(value)) key = Buffer.from(value, 'hex');
  else if (/^[A-Za-z0-9+/_-]{43}=?$/.test(value)) key = Buffer.from(value, value.includes('-') || value.includes('_') ? 'base64url' : 'base64');
  if (!key || key.length !== 32) {
    throw new SecretKeyError('DB_CREDENTIALS_KEY must be 32 random bytes encoded as base64 or hex (generate with: openssl rand -base64 32)');
  }
  return key;
}

export class SecretBox {
  readonly #key: Buffer;

  constructor(key: Buffer) {
    if (key.length !== 32) throw new SecretKeyError('AES-256-GCM requires a 32-byte key');
    this.#key = Buffer.from(key);
  }

  encrypt(plaintext: string, associatedData: string): EncryptedSecret {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.#key, iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(Buffer.from(associatedData, 'utf8'));
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return { v: 1, alg: 'aes-256-gcm', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ct: ct.toString('base64') };
  }

  decrypt(secret: EncryptedSecret, associatedData: string): string {
    try {
      if (secret.v !== 1 || secret.alg !== 'aes-256-gcm') throw new Error('unsupported');
      const iv = Buffer.from(secret.iv, 'base64');
      const tag = Buffer.from(secret.tag, 'base64');
      if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error('malformed');
      const decipher = createDecipheriv('aes-256-gcm', this.#key, iv, { authTagLength: TAG_BYTES });
      decipher.setAAD(Buffer.from(associatedData, 'utf8'));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(Buffer.from(secret.ct, 'base64')), decipher.final()]).toString('utf8');
    } catch {
      throw new SecretDecryptError();
    }
  }
}
