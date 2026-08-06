import { ConfigService } from '@nestjs/config';
import { AzureBlobStorageProvider } from './azure-blob-storage.provider';
import { StorageProvider } from '../interfaces/file-upload.interface';

const mockUploadData = jest.fn();
const mockGenerateSasUrl = jest.fn();
const mockGetProperties = jest.fn();
const mockDeleteIfExists = jest.fn();
const mockDownloadToBuffer = jest.fn();
const mockGetBlobClient = jest.fn();
const mockGetBlockBlobClient = jest.fn();
const mockGetContainerClient = jest.fn();
const mockFromConnectionString = jest.fn();
const mockPermissionParse = jest.fn();

jest.mock('@azure/storage-blob', () => ({
  BlobServiceClient: {
    fromConnectionString: (...args: unknown[]) => mockFromConnectionString(...args),
  },
  BlobSASPermissions: {
    parse: (...args: unknown[]) => mockPermissionParse(...args),
  },
  StorageSharedKeyCredential: jest.fn(),
  RestError: class RestError extends Error {
    statusCode?: number;

    constructor(message: string, statusCode?: number) {
      super(message);
      this.statusCode = statusCode;
    }
  },
}));

describe('AzureBlobStorageProvider', () => {
  let provider: AzureBlobStorageProvider;

  beforeEach(() => {
    jest.clearAllMocks();
    const blobClient = {
      url: 'https://account.blob.core.windows.net/hrms/documents/file.pdf',
      generateSasUrl: mockGenerateSasUrl,
      getProperties: mockGetProperties,
      deleteIfExists: mockDeleteIfExists,
      downloadToBuffer: mockDownloadToBuffer,
    };
    mockGetBlockBlobClient.mockReturnValue({
      ...blobClient,
      uploadData: mockUploadData,
    });
    mockGetBlobClient.mockReturnValue(blobClient);
    mockGetContainerClient.mockReturnValue({
      getBlockBlobClient: mockGetBlockBlobClient,
      getBlobClient: mockGetBlobClient,
    });
    mockFromConnectionString.mockReturnValue({
      getContainerClient: mockGetContainerClient,
    });
    mockGenerateSasUrl.mockResolvedValue('https://signed.azure.test/file.pdf');
    mockGetProperties.mockResolvedValue({
      contentLength: 5,
      contentType: 'application/pdf',
      lastModified: new Date('2026-01-01T00:00:00.000Z'),
    });
    mockDeleteIfExists.mockResolvedValue({ succeeded: true });
    mockDownloadToBuffer.mockResolvedValue(Buffer.from('hello'));
    mockUploadData.mockResolvedValue({});
    mockPermissionParse.mockReturnValue('r');

    const configService = {
      get: jest.fn((key: string, defaultValue?: any) => {
        const map: Record<string, any> = {
          'fileUpload.azureBlob.connectionString': 'UseDevelopmentStorage=true',
          'fileUpload.azureBlob.containerName': 'hrms',
          'fileUpload.azureBlob.accountUrl': undefined,
          'fileUpload.azureBlob.accountName': undefined,
          'fileUpload.azureBlob.accountKey': undefined,
        };
        return map[key] ?? defaultValue;
      }),
    } as unknown as ConfigService;

    provider = new AzureBlobStorageProvider(configService);
  });

  it('uploads a private file and returns an Azure Blob locator', async () => {
    const file = {
      originalname: 'Offer Letter.pdf',
      mimetype: 'application/pdf',
      size: 5,
      buffer: Buffer.from('hello'),
    } as Express.Multer.File;

    const result = await provider.upload(file, { folder: 'letters', isPublic: false });

    expect(result.provider).toBe(StorageProvider.AZURE_BLOB);
    expect(result.path.startsWith('azure-blob://asset?container=hrms&blob=letters%2F')).toBe(true);
    expect(result.url).toBe('https://signed.azure.test/file.pdf');
    expect(mockUploadData).toHaveBeenCalled();
  });

  it('checks existence and reads metadata from a provider-qualified locator', async () => {
    const locator = 'azure-blob://asset?container=hrms&blob=letters%2Foffer-letter-1.pdf';

    await expect(provider.exists(locator)).resolves.toBe(true);
    await expect(provider.getMetadata(locator)).resolves.toEqual(
      expect.objectContaining({
        filename: 'offer-letter-1.pdf',
        path: locator,
        size: 5,
        mimeType: 'application/pdf',
        container: 'hrms',
      })
    );
  });

  it('returns false when Azure Blob reports a 404', async () => {
    mockGetProperties.mockRejectedValue(Object.assign(new Error('not found'), { statusCode: 404 }));

    await expect(
      provider.exists('azure-blob://asset?container=hrms&blob=letters%2Fmissing.pdf')
    ).resolves.toBe(false);
  });
});
