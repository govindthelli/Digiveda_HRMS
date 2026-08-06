import { ConfigService } from '@nestjs/config';

const mockKmsSend = jest.fn();

jest.mock('@aws-sdk/client-kms', () => {
  class KMSClient {
    send = mockKmsSend;
  }

  class GenerateDataKeyCommand {
    constructor(readonly input: Record<string, unknown>) {}
  }

  class DecryptCommand {
    constructor(readonly input: Record<string, unknown>) {}
  }

  return { KMSClient, GenerateDataKeyCommand, DecryptCommand };
});

import { EncryptionService } from './encryption.util';

describe('EncryptionService', () => {
  function createService(overrides: Record<string, string | undefined> = {}) {
    const values: Record<string, string | undefined> = {
      ENCRYPTION_PROVIDER: 'local',
      ENCRYPTION_KEY: 'this-is-a-very-strong-encryption-key-12345',
      ENCRYPTION_SALT: 'strong-enterprise-salt-2026',
      AWS_REGION: 'us-east-1',
      ...overrides,
    };
    const configService = {
      get: jest.fn().mockImplementation((name: string) => values[name]),
    } as unknown as ConfigService;

    return new EncryptionService(configService);
  }

  beforeEach(() => {
    mockKmsSend.mockReset();
  });

  it('encrypts and decrypts text correctly with versioned local ciphertext', async () => {
    const service = createService();
    const encrypted = await service.encrypt('sensitive-text');
    const decrypted = await service.decrypt(encrypted);

    expect(encrypted.startsWith('local:v1:')).toBe(true);
    expect(decrypted).toBe('sensitive-text');
    expect(service.needsReencryption(encrypted)).toBe(false);
  });

  it('decrypts legacy local ciphertext and marks it for re-encryption', async () => {
    const service = createService();
    const versioned = await service.encrypt('legacy-text');
    const legacyCiphertext = versioned.split(':').slice(2).join(':');

    await expect(service.decrypt(legacyCiphertext)).resolves.toBe('legacy-text');
    expect(service.needsReencryption(legacyCiphertext)).toBe(true);
  });

  it('encrypts and decrypts objects correctly', async () => {
    const service = createService();
    const payload = { a: 1, b: 'two', nested: { c: true } };

    const encrypted = await service.encryptObject(payload);
    const decrypted = await service.decryptObject<typeof payload>(encrypted);

    expect(decrypted).toEqual(payload);
  });

  it('throws when encryption key or salt is missing for local provider', () => {
    expect(() => createService({ ENCRYPTION_KEY: undefined, ENCRYPTION_SALT: undefined })).toThrow(
      'FATAL: ENCRYPTION_KEY must be set in environment variables with minimum 32 characters for AES-256 encryption'
    );

    expect(() => createService({ ENCRYPTION_KEY: 'short-key' })).toThrow(
      'FATAL: ENCRYPTION_KEY must be set in environment variables with minimum 32 characters for AES-256 encryption'
    );

    expect(() => createService({ ENCRYPTION_SALT: undefined })).toThrow(
      'FATAL: ENCRYPTION_SALT must be set in environment variables with minimum 16 characters'
    );
  });

  it('throws when kms provider is configured without a key id', () => {
    expect(() =>
      createService({
        ENCRYPTION_PROVIDER: 'aws-kms',
        ENCRYPTION_KEY: undefined,
        ENCRYPTION_SALT: undefined,
        ENCRYPTION_KMS_KEY_ID: undefined,
      })
    ).toThrow('FATAL: ENCRYPTION_KMS_KEY_ID must be configured when ENCRYPTION_PROVIDER=aws-kms');
  });

  it('throws on invalid encrypt/decrypt inputs', async () => {
    const service = createService();

    await expect(service.encrypt('')).rejects.toThrow('Cannot encrypt empty text');
    await expect(service.decrypt('')).rejects.toThrow('Cannot decrypt empty data');
    await expect(service.decrypt('not:valid')).rejects.toThrow('Invalid encrypted data format');
  });

  it('throws when encrypted payload has been tampered', async () => {
    const service = createService();
    const encrypted = await service.encrypt('hello');
    const parts = encrypted.split(':');
    const tampered = `${parts[0]}:${parts[1]}:${parts[2]}:${parts[3]}:deadbeef`;

    await expect(service.decrypt(tampered)).rejects.toThrow();
  });

  it('supports aws kms envelope encryption and ciphertext rotation', async () => {
    const plaintextKey = Buffer.alloc(32, 7);
    mockKmsSend
      .mockResolvedValueOnce({
        Plaintext: plaintextKey,
        CiphertextBlob: Buffer.from('encrypted-data-key'),
      })
      .mockResolvedValueOnce({
        Plaintext: plaintextKey,
      });

    const service = createService({
      ENCRYPTION_PROVIDER: 'aws-kms',
      ENCRYPTION_KEY: undefined,
      ENCRYPTION_SALT: undefined,
      ENCRYPTION_KMS_KEY_ID: 'arn:aws:kms:us-east-1:123456789012:key/app-key',
    });

    const encrypted = await service.encrypt('kms-secret');
    const decrypted = await service.decrypt(encrypted);

    expect(encrypted.startsWith('aws-kms:v1:')).toBe(true);
    expect(decrypted).toBe('kms-secret');
    expect(service.needsReencryption(encrypted)).toBe(false);
    expect(mockKmsSend).toHaveBeenCalledTimes(2);
  });
});
