import { ConfigService } from '@nestjs/config';
import { S3StorageProvider } from './s3-storage.provider';
import { StorageProvider } from '../interfaces/file-upload.interface';

const mockSend = jest.fn();
const mockGetSignedUrl = jest.fn();

jest.mock('@aws-sdk/client-s3', () => ({
  S3Client: jest.fn().mockImplementation(() => ({
    send: mockSend,
  })),
  PutObjectCommand: jest.fn().mockImplementation(input => ({ type: 'PutObjectCommand', input })),
  GetObjectCommand: jest.fn().mockImplementation(input => ({ type: 'GetObjectCommand', input })),
  DeleteObjectCommand: jest
    .fn()
    .mockImplementation(input => ({ type: 'DeleteObjectCommand', input })),
  HeadObjectCommand: jest.fn().mockImplementation(input => ({ type: 'HeadObjectCommand', input })),
}));

jest.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: (...args: unknown[]) => mockGetSignedUrl(...args),
}));

describe('S3StorageProvider', () => {
  let provider: S3StorageProvider;

  beforeEach(() => {
    jest.clearAllMocks();
    const configService = {
      get: jest.fn((key: string, defaultValue?: any) => {
        const map: Record<string, any> = {
          'fileUpload.s3.accessKeyId': 'ak',
          'fileUpload.s3.secretAccessKey': 'sk',
          'fileUpload.s3.region': 'us-east-1',
          'fileUpload.s3.bucket': 'my-bucket',
          'fileUpload.s3.endpoint': undefined,
          'fileUpload.s3.forcePathStyle': false,
        };
        return map[key] ?? defaultValue;
      }),
      getOrThrow: jest.fn((key: string) => {
        const map: Record<string, any> = {
          'fileUpload.s3.accessKeyId': 'ak',
          'fileUpload.s3.secretAccessKey': 'sk',
          'fileUpload.s3.region': 'us-east-1',
          'fileUpload.s3.bucket': 'my-bucket',
          'fileUpload.s3.forcePathStyle': false,
        };
        if (!(key in map)) {
          throw new Error(`Missing config value for ${key}`);
        }
        return map[key];
      }),
    } as unknown as ConfigService;

    provider = new S3StorageProvider(configService);
  });

  it('uploads file publicly and returns metadata', async () => {
    mockSend.mockResolvedValue({});
    const file = {
      originalname: 'My File.pdf',
      mimetype: 'application/pdf',
      size: 5,
      buffer: Buffer.from('hello'),
    } as Express.Multer.File;

    const result = await provider.upload(file, { folder: 'docs', isPublic: true });
    const storedKey = new URL(result.path).searchParams.get('key');

    expect(mockSend).toHaveBeenCalled();
    expect(result.provider).toBe(StorageProvider.S3);
    expect(result.path.startsWith('s3://asset?key=')).toBe(true);
    expect(storedKey?.startsWith('docs/')).toBe(true);
    expect(result.url).toContain('https://my-bucket.s3.us-east-1.amazonaws.com/docs/');
    expect(result.isPublic).toBe(true);
  });

  it('uploads private file and uses signed url', async () => {
    mockSend.mockResolvedValue({});
    mockGetSignedUrl.mockResolvedValue('https://signed-url');
    const file = {
      originalname: 'private.pdf',
      mimetype: 'application/pdf',
      size: 5,
      buffer: Buffer.from('hello'),
    } as Express.Multer.File;

    const result = await provider.upload(file, { folder: 'private', isPublic: false });

    expect(mockGetSignedUrl).toHaveBeenCalled();
    expect(result.url).toBe('https://signed-url');
    expect(result.isPublic).toBe(false);
  });

  it('downloads file content from streamed body', async () => {
    async function* streamBody() {
      yield Buffer.from('hello');
      yield Buffer.from(' world');
    }
    mockSend.mockResolvedValue({ Body: streamBody() });

    const content = await provider.download('docs/file.txt');

    expect(content.toString()).toBe('hello world');
  });

  it('deletes file and handles delete failure', async () => {
    mockSend.mockResolvedValueOnce({});
    await expect(provider.delete('docs/file.txt')).resolves.toEqual({ success: true });

    mockSend.mockRejectedValueOnce(new Error('delete failed'));
    await expect(provider.delete('docs/file.txt')).resolves.toEqual({
      success: false,
      error: 'Unable to delete file from object storage',
    });
  });

  it('generates signed url and throws when signing fails', async () => {
    mockGetSignedUrl.mockResolvedValueOnce('https://signed-url');
    await expect(provider.getSignedUrl('docs/file.txt', 900)).resolves.toBe('https://signed-url');

    mockGetSignedUrl.mockRejectedValueOnce(new Error('sign failed'));
    await expect(provider.getSignedUrl('docs/file.txt', 900)).rejects.toThrow('sign failed');
  });

  it('checks existence via head object and handles not found', async () => {
    mockSend.mockResolvedValueOnce({});
    await expect(provider.exists('docs/file.txt')).resolves.toBe(true);

    const notFoundError = new Error('not found') as any;
    notFoundError.name = 'NotFound';
    mockSend.mockRejectedValueOnce(notFoundError);
    await expect(provider.exists('docs/missing.txt')).resolves.toBe(false);

    mockSend.mockRejectedValueOnce(new Error('head failed'));
    await expect(provider.exists('docs/boom.txt')).rejects.toThrow('head failed');
  });

  it('gets metadata and throws on metadata errors', async () => {
    mockSend.mockResolvedValueOnce({
      ContentLength: 123,
      ContentType: 'application/pdf',
      LastModified: new Date('2026-01-01'),
    });

    const metadata = await provider.getMetadata('docs/file.pdf');

    expect(metadata).toEqual({
      filename: 'file.pdf',
      path: 's3://asset?key=docs%2Ffile.pdf',
      size: 123,
      mimeType: 'application/pdf',
      uploadedAt: new Date('2026-01-01'),
      bucket: 'my-bucket',
    });

    mockSend.mockRejectedValueOnce(new Error('metadata failed'));
    await expect(provider.getMetadata('docs/file.pdf')).rejects.toThrow('metadata failed');
  });
});
