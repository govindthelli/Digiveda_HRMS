import * as crypto from 'crypto';
import { DecryptCommand, GenerateDataKeyCommand, KMSClient } from '@aws-sdk/client-kms';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { assertStrongSecret } from '../../config/env.util';

type EncryptionProvider = 'local' | 'aws-kms';

/**
 * scrypt KDF cost parameters for deriving the local master key. Pinned to Node's documented
 * defaults (N=2^14, r=8, p=1) so the derived key is byte-stable across Node versions and the
 * cost is explicit/auditable rather than implicit. `maxmem` is sized to comfortably hold the
 * working set for these parameters (128 * N * r bytes ≈ 16 MiB, plus headroom).
 */
const SCRYPT_PARAMS = {
  N: 16384,
  r: 8,
  p: 1,
  maxmem: 64 * 1024 * 1024,
} as const;

/**
 * Bounds for the KMS plaintext data-key cache. In envelope mode every distinct ciphertext carries a
 * distinct encrypted data key, so without a cap/TTL decrypting many rows would retain one plaintext
 * AES key per row in memory for the process lifetime. A bounded entry count plus a short TTL evicts
 * plaintext keys while preserving the per-request decrypt savings.
 */
const DATA_KEY_CACHE_MAX_ENTRIES = 1000;
const DATA_KEY_CACHE_TTL_MS = 5 * 60 * 1000;

/**
 * Minimal bounded TTL cache with insertion-order (LRU-ish) eviction. Avoids pulling in an external
 * lru-cache dependency for this single small use-site. Entries expire after `ttlMs`; when capacity
 * is exceeded the oldest entry is evicted. Accessing an entry refreshes its recency.
 */
class BoundedTtlCache<V> {
  private readonly store = new Map<string, { value: V; expiresAt: number }>();

  constructor(
    private readonly maxEntries: number,
    private readonly ttlMs: number
  ) {}

  get(key: string): V | undefined {
    const entry = this.store.get(key);
    if (!entry) {
      return undefined;
    }
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh recency so frequently used keys survive eviction.
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }
}

type ParsedCiphertext =
  | { type: 'legacy-local'; iv: string; authTag: string; encrypted: string }
  | { type: 'local'; version: string; iv: string; authTag: string; encrypted: string }
  | {
      type: 'aws-kms';
      version: string;
      encryptedDataKey: string;
      iv: string;
      authTag: string;
      encrypted: string;
    };

/**
 * EncryptionService provides versioned encryption for sensitive data at rest.
 * New ciphertext can use either local AES-256-GCM or envelope encryption backed by AWS KMS.
 */
@Injectable()
export class EncryptionService {
  private readonly algorithm = 'aes-256-gcm';
  private readonly provider: EncryptionProvider;
  private readonly primaryLocalKey: Buffer | null;
  private readonly legacyLocalKey: Buffer | null;
  private readonly kmsClient: KMSClient | null;
  private readonly kmsKeyId: string | null;
  private readonly dataKeyCache = new BoundedTtlCache<Buffer>(
    DATA_KEY_CACHE_MAX_ENTRIES,
    DATA_KEY_CACHE_TTL_MS
  );

  constructor(private configService: ConfigService) {
    this.provider = this.resolveProvider(this.configService.get<string>('ENCRYPTION_PROVIDER'));
    this.primaryLocalKey = this.deriveLocalKey(
      this.configService.get<string>('ENCRYPTION_KEY'),
      this.configService.get<string>('ENCRYPTION_SALT'),
      'ENCRYPTION_KEY',
      'ENCRYPTION_SALT',
      this.provider === 'local'
    );

    const legacyKey =
      this.configService.get<string>('ENCRYPTION_LEGACY_KEY') ??
      this.configService.get<string>('ENCRYPTION_KEY');
    const legacySalt =
      this.configService.get<string>('ENCRYPTION_LEGACY_SALT') ??
      this.configService.get<string>('ENCRYPTION_SALT');
    const legacyKeyName = this.configService.get<string>('ENCRYPTION_LEGACY_KEY')
      ? 'ENCRYPTION_LEGACY_KEY'
      : 'ENCRYPTION_KEY';
    const legacySaltName = this.configService.get<string>('ENCRYPTION_LEGACY_SALT')
      ? 'ENCRYPTION_LEGACY_SALT'
      : 'ENCRYPTION_SALT';
    this.legacyLocalKey = this.deriveLocalKey(
      legacyKey,
      legacySalt,
      legacyKeyName,
      legacySaltName,
      false
    );

    if (this.provider === 'aws-kms') {
      this.kmsKeyId = this.requireString(
        this.configService.get<string>('ENCRYPTION_KMS_KEY_ID'),
        'ENCRYPTION_KMS_KEY_ID'
      );
      const region =
        this.configService.get<string>('AWS_REGION') ||
        this.configService.get<string>('FILE_UPLOAD_S3_REGION') ||
        'ap-south-1';
      this.kmsClient = new KMSClient({ region });
    } else {
      this.kmsKeyId = null;
      this.kmsClient = null;
    }
  }

  async encrypt(text: string): Promise<string> {
    if (!text) {
      throw new Error('Cannot encrypt empty text');
    }

    if (this.provider === 'aws-kms') {
      return this.encryptWithKms(text);
    }

    const payload = this.encryptWithKey(text, this.requirePrimaryLocalKey());
    return `local:v1:${payload.iv}:${payload.authTag}:${payload.encrypted}`;
  }

  async decrypt(encryptedData: string): Promise<string> {
    if (!encryptedData) {
      throw new Error('Cannot decrypt empty data');
    }

    const parsed = this.parseEncryptedData(encryptedData);
    if (parsed.type === 'legacy-local') {
      return this.decryptWithKey(
        parsed.iv,
        parsed.authTag,
        parsed.encrypted,
        this.requireLegacyLocalKey()
      );
    }

    if (parsed.type === 'local') {
      return this.decryptLocalWithFallback(parsed.iv, parsed.authTag, parsed.encrypted);
    }

    return this.decryptWithKms(parsed);
  }

  async encryptObject<T>(data: T): Promise<string> {
    return this.encrypt(JSON.stringify(data));
  }

  async decryptObject<T>(encryptedData: string): Promise<T> {
    return JSON.parse(await this.decrypt(encryptedData)) as T;
  }

  needsReencryption(encryptedData: string): boolean {
    const parsed = this.parseEncryptedData(encryptedData);
    if (this.provider === 'aws-kms') {
      return parsed.type !== 'aws-kms';
    }
    return parsed.type === 'legacy-local';
  }

  async reencrypt(encryptedData: string): Promise<string> {
    return this.encrypt(await this.decrypt(encryptedData));
  }

  private async encryptWithKms(text: string): Promise<string> {
    const response = await this.requireKmsClient().send(
      new GenerateDataKeyCommand({
        KeyId: this.requireString(this.kmsKeyId, 'ENCRYPTION_KMS_KEY_ID'),
        KeySpec: 'AES_256',
      })
    );
    const plaintext = response.Plaintext ? Buffer.from(response.Plaintext) : null;
    const encryptedDataKey = response.CiphertextBlob ? Buffer.from(response.CiphertextBlob) : null;
    if (!plaintext || !encryptedDataKey) {
      throw new Error('KMS did not return a data key for encryption');
    }

    const payload = this.encryptWithKey(text, plaintext);
    return `aws-kms:v1:${encryptedDataKey.toString('base64')}:${payload.iv}:${payload.authTag}:${payload.encrypted}`;
  }

  private async decryptWithKms(payload: Extract<ParsedCiphertext, { type: 'aws-kms' }>) {
    const cacheKey = payload.encryptedDataKey;
    let plaintextKey = this.dataKeyCache.get(cacheKey);

    if (!plaintextKey) {
      const response = await this.requireKmsClient().send(
        new DecryptCommand({
          CiphertextBlob: Buffer.from(payload.encryptedDataKey, 'base64'),
          KeyId: this.kmsKeyId ?? undefined,
        })
      );
      plaintextKey = response.Plaintext ? Buffer.from(response.Plaintext) : undefined;
      if (!plaintextKey) {
        throw new Error('KMS did not return a plaintext data key');
      }
      this.dataKeyCache.set(cacheKey, plaintextKey);
    }

    return this.decryptWithKey(payload.iv, payload.authTag, payload.encrypted, plaintextKey);
  }

  private encryptWithKey(text: string, key: Buffer) {
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv(this.algorithm, key, iv) as crypto.CipherGCM;

    let encrypted = cipher.update(text, 'utf8', 'hex');
    encrypted += cipher.final('hex');

    return {
      iv: iv.toString('hex'),
      authTag: cipher.getAuthTag().toString('hex'),
      encrypted,
    };
  }

  private decryptWithKey(ivHex: string, authTagHex: string, encrypted: string, key: Buffer) {
    const decipher = crypto.createDecipheriv(
      this.algorithm,
      key,
      Buffer.from(ivHex, 'hex')
    ) as crypto.DecipherGCM;
    decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));

    let decrypted = decipher.update(encrypted, 'hex', 'utf8');
    decrypted += decipher.final('utf8');

    return decrypted;
  }

  private parseEncryptedData(encryptedData: string): ParsedCiphertext {
    const parts = encryptedData.split(':');
    if (parts.length === 3) {
      return { type: 'legacy-local', iv: parts[0], authTag: parts[1], encrypted: parts[2] };
    }
    if (parts.length === 5 && parts[0] === 'local') {
      return {
        type: 'local',
        version: parts[1],
        iv: parts[2],
        authTag: parts[3],
        encrypted: parts[4],
      };
    }
    if (parts.length === 6 && parts[0] === 'aws-kms') {
      return {
        type: 'aws-kms',
        version: parts[1],
        encryptedDataKey: parts[2],
        iv: parts[3],
        authTag: parts[4],
        encrypted: parts[5],
      };
    }
    throw new Error('Invalid encrypted data format');
  }

  private deriveLocalKey(
    encryptionKey: string | undefined,
    encryptionSalt: string | undefined,
    keyName: string,
    saltName: string,
    required: boolean
  ) {
    if (!encryptionKey && !encryptionSalt && !required) {
      return null;
    }
    if (!encryptionKey || encryptionKey.length < 32) {
      throw new Error(
        `FATAL: ${keyName} must be set in environment variables with minimum 32 characters for AES-256 encryption`
      );
    }
    if (!encryptionSalt || encryptionSalt.trim().length < 16) {
      throw new Error(
        `FATAL: ${saltName} must be set in environment variables with minimum 16 characters`
      );
    }
    // Reject unreplaced placeholders / dev-example secrets so a CHANGE_ME or
    // LocalDev key can never boot (these are read via ConfigService and would
    // otherwise bypass getRequiredEnv's placeholder guard). CWE-798 / CWE-321.
    // assertStrongSecret also enforces a minimum-entropy floor in production, so a low-entropy
    // human-chosen passphrase cannot be used there — ENCRYPTION_KEY is expected to be a
    // high-entropy random value (generate with `openssl rand -base64 32`), for which scrypt's
    // default cost is sufficient.
    assertStrongSecret(encryptionKey, keyName);
    assertStrongSecret(encryptionSalt, saltName);
    // scrypt cost parameters are pinned explicitly (Node's defaults: N=2^14, r=8, p=1) so they are
    // under per-deployment control rather than relying on library defaults. They are NOT raised in
    // place because the versioned `local:v1` ciphertext carries no KDF-parameter header — changing
    // N/r/p would silently change the derived key and render existing local ciphertext unreadable.
    // Raising the cost therefore requires a versioned re-encryption migration (see F021), not an
    // in-place parameter bump. `maxmem` is set explicitly to accommodate these parameters.
    return crypto.scryptSync(encryptionKey, encryptionSalt, 32, {
      N: SCRYPT_PARAMS.N,
      r: SCRYPT_PARAMS.r,
      p: SCRYPT_PARAMS.p,
      maxmem: SCRYPT_PARAMS.maxmem,
    });
  }

  private requirePrimaryLocalKey() {
    return this.requireBuffer(this.primaryLocalKey, 'ENCRYPTION_KEY/ENCRYPTION_SALT');
  }

  /**
   * Decrypt versioned `local:v1` ciphertext. Because that format carries no key identifier, we
   * cannot tell which key produced it, so we attempt the current primary key first and, only if
   * its AES-GCM auth tag fails (e.g. the row was written under a now-rotated key whose old value
   * has been moved into ENCRYPTION_LEGACY_KEY/ENCRYPTION_LEGACY_SALT), transparently retry with
   * the legacy key. Without this fallback, rotating ENCRYPTION_KEY silently rendered pre-rotation
   * `local:v1` rows unreadable (auth-tag throw) rather than decrypting them under the old key.
   */
  private decryptLocalWithFallback(ivHex: string, authTagHex: string, encrypted: string): string {
    const candidateKeys: Buffer[] = [];
    if (this.primaryLocalKey) {
      candidateKeys.push(this.primaryLocalKey);
    }
    if (this.legacyLocalKey && this.legacyLocalKey !== this.primaryLocalKey) {
      candidateKeys.push(this.legacyLocalKey);
    }
    if (candidateKeys.length === 0) {
      // Surface the standard "key must be configured" error rather than a generic failure.
      this.requireLegacyLocalKey();
    }

    let lastError: unknown;
    for (const key of candidateKeys) {
      try {
        return this.decryptWithKey(ivHex, authTagHex, encrypted, key);
      } catch (error) {
        lastError = error;
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('Failed to decrypt local ciphertext with any configured key');
  }

  private requireLegacyLocalKey() {
    return this.requireBuffer(
      this.legacyLocalKey,
      'ENCRYPTION_LEGACY_KEY/ENCRYPTION_LEGACY_SALT or ENCRYPTION_KEY/ENCRYPTION_SALT'
    );
  }

  private requireKmsClient() {
    if (!this.kmsClient) {
      throw new Error('KMS client is not configured');
    }
    return this.kmsClient;
  }

  private requireBuffer(value: Buffer | null, name: string) {
    if (!value) {
      throw new Error(`FATAL: ${name} must be configured to decrypt local ciphertext`);
    }
    return value;
  }

  private requireString(value: string | null | undefined, name: string) {
    if (!value || !value.trim()) {
      throw new Error(`FATAL: ${name} must be configured when ENCRYPTION_PROVIDER=aws-kms`);
    }
    return value.trim();
  }

  private resolveProvider(value: string | undefined): EncryptionProvider {
    const normalized = String(value || 'local')
      .trim()
      .toLowerCase();
    return normalized === 'aws-kms' || normalized === 'kms' ? 'aws-kms' : 'local';
  }
}
