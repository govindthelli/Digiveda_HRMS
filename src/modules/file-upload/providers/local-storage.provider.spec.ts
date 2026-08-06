import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ConfigService } from '@nestjs/config';
import { LocalStorageProvider } from './local-storage.provider';
import { StorageProvider } from '../interfaces/file-upload.interface';

describe('LocalStorageProvider', () => {
  let tempRoot: string;
  let provider: LocalStorageProvider;
  const access = {
    userId: 'user-1',
    companyId: 'company-1',
    sessionId: 'session-1',
  };

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hrms-local-storage-'));
    const uploadPath = path.join(tempRoot, 'uploads');
    const configService = {
      get: jest.fn((key: string, defaultValue?: any) => {
        const map: Record<string, any> = {
          'fileUpload.local.uploadPath': uploadPath,
          'fileUpload.local.publicPath': '/uploads',
          'app.baseUrl': 'http://localhost:3000',
          API_PREFIX: 'api/v1',
          FILE_UPLOAD_LOCAL_SIGNING_SECRET: 'x'.repeat(40),
        };
        return map[key] ?? defaultValue;
      }),
      getOrThrow: jest.fn((key: string) => {
        const map: Record<string, any> = {
          'fileUpload.local.uploadPath': uploadPath,
          'fileUpload.local.publicPath': '/uploads',
          'app.baseUrl': 'http://localhost:3000',
          API_PREFIX: 'api/v1',
          FILE_UPLOAD_LOCAL_SIGNING_SECRET: 'x'.repeat(40),
        };
        if (!(key in map)) {
          throw new Error(`Missing config value for ${key}`);
        }
        return map[key];
      }),
    } as unknown as ConfigService;

    provider = new LocalStorageProvider(configService);
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
    jest.restoreAllMocks();
  });

  it('uploads a file and returns metadata', async () => {
    const file = {
      originalname: 'My File.pdf',
      mimetype: 'application/pdf',
      size: 5,
      buffer: Buffer.from('hello'),
    } as Express.Multer.File;

    const result = await provider.upload(file, { folder: 'docs', isPublic: false });
    const storedPath = new URL(result.path).searchParams.get('path');

    expect(result.provider).toBe(StorageProvider.LOCAL);
    expect(result.originalName).toBe('My File.pdf');
    expect(result.path.startsWith('local://asset?path=')).toBe(true);
    expect(storedPath?.startsWith('docs/')).toBe(true);
    expect(result.url).toBe(storedPath);
    expect(result.isPublic).toBe(false);
    expect(result.checksum).toHaveLength(64);
    const fullPath = path.join(tempRoot, 'uploads', storedPath || '');
    expect(fs.existsSync(fullPath)).toBe(true);
  });

  it('propagates upload error when upload path is invalid', async () => {
    const file = {
      originalname: 'Broken.pdf',
      mimetype: 'application/pdf',
      size: 5,
      buffer: Buffer.from('hello'),
    } as Express.Multer.File;

    const invalidUploadPath = path.join(tempRoot, 'not-a-directory.txt');
    fs.writeFileSync(invalidUploadPath, 'x');
    const badConfigService = {
      get: jest.fn((key: string, defaultValue?: any) => {
        const map: Record<string, any> = {
          'fileUpload.local.uploadPath': invalidUploadPath,
          'fileUpload.local.publicPath': '/uploads',
          'app.baseUrl': 'http://localhost:3000',
          API_PREFIX: 'api/v1',
          FILE_UPLOAD_LOCAL_SIGNING_SECRET: 'x'.repeat(40),
        };
        return map[key] ?? defaultValue;
      }),
      getOrThrow: jest.fn((key: string) => {
        const map: Record<string, any> = {
          'fileUpload.local.uploadPath': invalidUploadPath,
          'fileUpload.local.publicPath': '/uploads',
          'app.baseUrl': 'http://localhost:3000',
          API_PREFIX: 'api/v1',
          FILE_UPLOAD_LOCAL_SIGNING_SECRET: 'x'.repeat(40),
        };
        if (!(key in map)) {
          throw new Error(`Missing config value for ${key}`);
        }
        return map[key];
      }),
    } as unknown as ConfigService;
    const badProvider = new LocalStorageProvider(badConfigService);

    await expect(badProvider.upload(file, { folder: 'docs' })).rejects.toThrow();
  });

  it('downloads an existing file and throws for missing file', async () => {
    const folder = path.join(tempRoot, 'uploads', 'docs');
    fs.mkdirSync(folder, { recursive: true });
    const filePath = path.join(folder, 'a.txt');
    fs.writeFileSync(filePath, 'content');

    await expect(provider.download('docs/a.txt')).resolves.toEqual(Buffer.from('content'));
    await expect(provider.download('docs/missing.txt')).rejects.toThrow(
      'File not found: docs/missing.txt'
    );
    await expect(provider.download('../outside.txt')).rejects.toThrow('Invalid file path');
  });

  it('deletes existing file and returns not found for missing file', async () => {
    const folder = path.join(tempRoot, 'uploads', 'docs');
    fs.mkdirSync(folder, { recursive: true });
    const filePath = path.join(folder, 'b.txt');
    fs.writeFileSync(filePath, 'content');

    await expect(provider.delete('docs/b.txt')).resolves.toEqual({ success: true });
    await expect(provider.delete('docs/b.txt')).resolves.toEqual({
      success: false,
      error: 'File not found',
    });
  });

  it('returns failure when delete targets a directory path', async () => {
    const folder = path.join(tempRoot, 'uploads', 'docs');
    fs.mkdirSync(folder, { recursive: true });
    const nestedDir = path.join(folder, 'nested');
    fs.mkdirSync(nestedDir, { recursive: true });

    await expect(provider.delete('docs/nested')).resolves.toEqual({
      success: false,
      error: 'Unable to delete file from local storage',
    });
  });

  it('returns signed url, existence and metadata', async () => {
    const folder = path.join(tempRoot, 'uploads', 'docs');
    fs.mkdirSync(folder, { recursive: true });
    const filePath = path.join(folder, 'c.txt');
    fs.writeFileSync(filePath, 'content');

    const signedUrl = await provider.getSignedUrl('docs/c.txt', 3600, access);
    expect(signedUrl).toContain('http://localhost:3000/api/v1/files/local/signed/');
    const token = signedUrl.split('/').pop() || '';
    await expect(provider.resolveSignedDownloadToken(token, access)).resolves.toEqual(
      expect.objectContaining({
        path: 'docs/c.txt',
        expiresAt: expect.any(Date),
      })
    );
    await expect(provider.resolveSignedDownloadToken(token, access)).rejects.toThrow(
      'File token has already been used or was revoked'
    );
    await expect(provider.exists('docs/c.txt')).resolves.toBe(true);
    await expect(provider.exists('docs/missing.txt')).resolves.toBe(false);

    const metadata = await provider.getMetadata('docs/c.txt');
    expect(metadata).toEqual(
      expect.objectContaining({
        filename: 'c.txt',
        path: 'local://asset?path=docs%2Fc.txt',
        size: 7,
      })
    );
    await expect(provider.getMetadata('docs/missing.txt')).rejects.toThrow(
      'File not found: docs/missing.txt'
    );
    await expect(provider.getSignedUrl('../../outside.txt', 3600, access)).rejects.toThrow(
      'Invalid file path'
    );
    await expect(provider.resolveSignedDownloadToken('bad-token', access)).rejects.toThrow(
      'Invalid file token'
    );
  });

  it('binds signed download tokens to the authenticated access context', async () => {
    const folder = path.join(tempRoot, 'uploads', 'docs');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'bound.txt'), 'content');

    const signedUrl = await provider.getSignedUrl('docs/bound.txt', 3600, access);
    const token = signedUrl.split('/').pop() || '';

    await expect(
      provider.resolveSignedDownloadToken(token, { ...access, userId: 'user-2' })
    ).rejects.toThrow('File token is not valid for this user');
  });

  it('rejects path traversal in upload folder', async () => {
    const file = {
      originalname: 'Safe.pdf',
      mimetype: 'application/pdf',
      size: 5,
      buffer: Buffer.from('hello'),
    } as Express.Multer.File;

    await expect(provider.upload(file, { folder: '../evil' })).rejects.toThrow(
      'Invalid upload folder'
    );
  });

  it('requires a dedicated local signing secret', () => {
    const configService = {
      get: jest.fn((key: string, defaultValue?: any) => {
        const map: Record<string, any> = {
          'fileUpload.local.uploadPath': path.join(tempRoot, 'uploads'),
          'fileUpload.local.publicPath': '/uploads',
          'app.baseUrl': 'http://localhost:3000',
          API_PREFIX: 'api/v1',
        };
        return map[key] ?? defaultValue;
      }),
      getOrThrow: jest.fn((key: string) => {
        const map: Record<string, any> = {
          'fileUpload.local.uploadPath': path.join(tempRoot, 'uploads'),
          'fileUpload.local.publicPath': '/uploads',
          'app.baseUrl': 'http://localhost:3000',
        };
        if (!(key in map)) {
          throw new Error(`Missing config value for ${key}`);
        }
        return map[key];
      }),
    } as unknown as ConfigService;

    expect(() => new LocalStorageProvider(configService)).toThrow(
      'Missing FILE_UPLOAD_LOCAL_SIGNING_SECRET for local file downloads'
    );
  });
});
