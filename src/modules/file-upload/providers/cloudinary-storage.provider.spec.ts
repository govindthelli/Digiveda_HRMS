import { PassThrough } from 'stream';
import { ConfigService } from '@nestjs/config';
import { CloudinaryStorageProvider } from './cloudinary-storage.provider';
import { StorageProvider } from '../interfaces/file-upload.interface';

const mockConfig = jest.fn();
const mockUploadStream = jest.fn();
const mockDestroy = jest.fn();
const mockResource = jest.fn();
const mockUrl = jest.fn();
const mockPrivateDownloadUrl = jest.fn();

jest.mock('cloudinary', () => ({
  v2: {
    config: (...args: unknown[]) => mockConfig(...args),
    uploader: {
      upload_stream: (...args: unknown[]) => mockUploadStream(...args),
      destroy: (...args: unknown[]) => mockDestroy(...args),
    },
    api: {
      resource: (...args: unknown[]) => mockResource(...args),
    },
    url: (...args: unknown[]) => mockUrl(...args),
    utils: {
      private_download_url: (...args: unknown[]) => mockPrivateDownloadUrl(...args),
    },
  },
}));

describe('CloudinaryStorageProvider', () => {
  let provider: CloudinaryStorageProvider;
  let uploadResponse: Record<string, any>;

  beforeEach(() => {
    jest.clearAllMocks();
    uploadResponse = {
      public_id: 'documents/test-document',
      resource_type: 'raw',
      format: 'pdf',
      type: 'private',
      bytes: 5,
      secure_url: 'https://res.cloudinary.com/demo/raw/upload/documents/test-document.pdf',
      created_at: '2026-01-01T00:00:00.000Z',
      version: 123,
    };
    mockUploadStream.mockImplementation(
      (_options: unknown, callback: (...args: unknown[]) => void) => {
        const stream = new PassThrough();
        stream.on('finish', () => callback(null, uploadResponse));
        return stream;
      }
    );
    mockPrivateDownloadUrl.mockReturnValue('https://signed.cloudinary.test/file.pdf');
    mockUrl.mockReturnValue('https://cdn.cloudinary.test/file.pdf');
    mockDestroy.mockResolvedValue({ result: 'ok' });
    mockResource.mockResolvedValue({
      public_id: 'documents/test-document',
      resource_type: 'raw',
      format: 'pdf',
      bytes: 7,
      secure_url: 'https://cdn.cloudinary.test/file.pdf',
      created_at: '2026-01-01T00:00:00.000Z',
      version: 123,
    });

    const configService = {
      get: jest.fn((key: string, defaultValue?: any) => {
        const map: Record<string, any> = {
          'fileUpload.cloudinary.cloudName': 'demo-cloud',
          'fileUpload.cloudinary.apiKey': 'demo-key',
          'fileUpload.cloudinary.apiSecret': 'demo-secret',
          'fileUpload.cloudinary.secure': true,
        };
        return map[key] ?? defaultValue;
      }),
    } as unknown as ConfigService;

    provider = new CloudinaryStorageProvider(configService);
  });

  it('uploads a private file and returns a Cloudinary locator', async () => {
    const file = {
      originalname: 'Test Document.pdf',
      mimetype: 'application/pdf',
      size: 5,
      buffer: Buffer.from('hello'),
    } as Express.Multer.File;

    const result = await provider.upload(file, { folder: 'documents', isPublic: false });

    expect(result.provider).toBe(StorageProvider.CLOUDINARY);
    expect(result.path).toBe(
      'cloudinary://asset?publicId=documents%2Ftest-document&resourceType=raw&deliveryType=private&format=pdf&version=123'
    );
    expect(result.url).toBe('https://signed.cloudinary.test/file.pdf');
    expect(mockPrivateDownloadUrl).toHaveBeenCalled();
  });

  it('returns public delivery URLs for public assets', async () => {
    uploadResponse.type = 'upload';
    const file = {
      originalname: 'image.png',
      mimetype: 'image/png',
      size: 5,
      buffer: Buffer.from('hello'),
    } as Express.Multer.File;

    const result = await provider.upload(file, { folder: 'images', isPublic: true });

    expect(result.url).toBe(
      'https://res.cloudinary.com/demo/raw/upload/documents/test-document.pdf'
    );
    expect(mockPrivateDownloadUrl).not.toHaveBeenCalled();
  });

  it('checks existence and reads metadata via provider-qualified locators', async () => {
    const locator =
      'cloudinary://asset?publicId=documents%2Ftest-document&resourceType=raw&deliveryType=private&format=pdf&version=123';

    await expect(provider.exists(locator)).resolves.toBe(true);
    await expect(provider.getMetadata(locator)).resolves.toEqual(
      expect.objectContaining({
        filename: 'test-document.pdf',
        path: locator,
        size: 7,
        mimeType: 'application/pdf',
      })
    );
  });
});
