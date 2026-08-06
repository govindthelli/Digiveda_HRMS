import { execFile } from 'child_process';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { BadRequestException } from '@nestjs/common';
import { FileUploadService } from './file-upload.service';
import { AzureBlobStorageProvider } from './providers/azure-blob-storage.provider';
import { CloudinaryStorageProvider } from './providers/cloudinary-storage.provider';
import { LocalStorageProvider } from './providers/local-storage.provider';
import { S3StorageProvider } from './providers/s3-storage.provider';
import {
  StorageProvider,
  FileType,
  SignedFileAccessContext,
} from './interfaces/file-upload.interface';

jest.mock('child_process', () => ({
  execFile: jest.fn(),
  execFileSync: jest.fn(),
}));

const mockedExecFile = execFile as jest.MockedFunction<typeof execFile>;

const CLAMAV_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const CLAMAV_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const buildClamAvVersionLine = (ageHours: number) => {
  const publishedAt = new Date(Date.now() - ageHours * 3_600_000);
  const weekday = CLAMAV_WEEKDAYS[publishedAt.getUTCDay()];
  const month = CLAMAV_MONTHS[publishedAt.getUTCMonth()];
  const day = String(publishedAt.getUTCDate()).padStart(2, '0');
  const hour = String(publishedAt.getUTCHours()).padStart(2, '0');
  const minute = String(publishedAt.getUTCMinutes()).padStart(2, '0');
  const second = String(publishedAt.getUTCSeconds()).padStart(2, '0');
  const year = publishedAt.getUTCFullYear();
  return `ClamAV 1.4.2/27315/${weekday} ${month} ${day} ${hour}:${minute}:${second} ${year}`;
};

describe('FileUploadService', () => {
  let service: FileUploadService;
  const signedAccess: SignedFileAccessContext = {
    userId: 'user-1',
    companyId: 'company-1',
    sessionId: 'session-1',
  };
  const configValues: Record<string, any> = {
    'fileUpload.defaultProvider': StorageProvider.LOCAL,
    'fileUpload.enableVirusScan': false,
    'fileUpload.clamav.signatureMaxAgeHours': 24,
    'fileUpload.local.uploadPath': './uploads',
    'fileUpload.local.publicPath': '/uploads',
    'app.baseUrl': 'http://localhost:3000',
    NODE_ENV: 'development',
  };

  const mockConfigService = {
    get: jest.fn((key: string, defaultValue?: any) => {
      return configValues[key] ?? defaultValue;
    }),
    getOrThrow: jest.fn((key: string) => {
      const value = configValues[key];
      if (value === undefined) {
        throw new Error(`Missing config value for ${key}`);
      }
      return value;
    }),
  };

  const mockLocalStorageProvider = {
    upload: jest.fn(),
    download: jest.fn(),
    delete: jest.fn(),
    getSignedUrl: jest.fn(),
    exists: jest.fn(),
    getMetadata: jest.fn(),
  };

  const mockS3StorageProvider = {
    upload: jest.fn(),
    download: jest.fn(),
    delete: jest.fn(),
    getSignedUrl: jest.fn(),
    exists: jest.fn(),
    getMetadata: jest.fn(),
  };

  const mockCloudinaryStorageProvider = {
    upload: jest.fn(),
    download: jest.fn(),
    delete: jest.fn(),
    getSignedUrl: jest.fn(),
    exists: jest.fn(),
    getMetadata: jest.fn(),
  };

  const mockAzureBlobStorageProvider = {
    upload: jest.fn(),
    download: jest.fn(),
    delete: jest.fn(),
    getSignedUrl: jest.fn(),
    exists: jest.fn(),
    getMetadata: jest.fn(),
  };

  beforeEach(async () => {
    configValues['fileUpload.defaultProvider'] = StorageProvider.LOCAL;
    configValues['fileUpload.enableVirusScan'] = false;
    configValues['fileUpload.clamav.signatureMaxAgeHours'] = 24;
    configValues.NODE_ENV = 'development';
    mockLocalStorageProvider.exists.mockResolvedValue(true);
    mockS3StorageProvider.exists.mockResolvedValue(false);
    mockCloudinaryStorageProvider.exists.mockResolvedValue(false);
    mockAzureBlobStorageProvider.exists.mockResolvedValue(false);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FileUploadService,
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
        {
          provide: LocalStorageProvider,
          useValue: mockLocalStorageProvider,
        },
        {
          provide: CloudinaryStorageProvider,
          useValue: mockCloudinaryStorageProvider,
        },
        {
          provide: S3StorageProvider,
          useValue: mockS3StorageProvider,
        },
        {
          provide: AzureBlobStorageProvider,
          useValue: mockAzureBlobStorageProvider,
        },
      ],
    }).compile();

    service = module.get<FileUploadService>(FileUploadService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('File Upload', () => {
    const mockFile: Express.Multer.File = {
      fieldname: 'file',
      originalname: 'test-document.pdf',
      encoding: '7bit',
      mimetype: 'application/pdf',
      buffer: Buffer.from('test file content'),
      size: 1024,
      stream: null,
      destination: '',
      filename: '',
      path: '',
    };

    const mockUploadedMetadata = {
      id: 'file-123',
      originalName: 'test-document.pdf',
      filename: 'test-document-123456.pdf',
      mimeType: 'application/pdf',
      size: 1024,
      extension: '.pdf',
      path: 'documents/test-document-123456.pdf',
      url: 'http://localhost:3000/uploads/documents/test-document-123456.pdf',
      provider: StorageProvider.LOCAL,
      uploadedAt: new Date(),
      isPublic: false,
    };

    it('should upload file to local storage successfully', async () => {
      mockLocalStorageProvider.upload.mockResolvedValue(mockUploadedMetadata);

      const result = await service.uploadFile(mockFile, {
        provider: StorageProvider.LOCAL,
        folder: 'documents',
      });

      expect(result.success).toBe(true);
      expect(result.file).toEqual(mockUploadedMetadata);
      expect(mockLocalStorageProvider.upload).toHaveBeenCalledWith(mockFile, {
        folder: 'documents',
        isPublic: undefined,
      });
    });

    it('should upload file to S3 successfully', async () => {
      const s3Metadata = { ...mockUploadedMetadata, provider: StorageProvider.S3 };
      mockS3StorageProvider.upload.mockResolvedValue(s3Metadata);

      const result = await service.uploadFile(mockFile, {
        provider: StorageProvider.S3,
        folder: 'documents',
        isPublic: true,
      });

      expect(result.success).toBe(true);
      expect(result.file.provider).toBe(StorageProvider.S3);
      expect(mockS3StorageProvider.upload).toHaveBeenCalledWith(mockFile, {
        folder: 'documents',
        isPublic: true,
      });
    });

    it('falls back to Cloudinary when S3 upload fails', async () => {
      const cloudinaryMetadata = {
        ...mockUploadedMetadata,
        path: 'cloudinary://asset?publicId=documents%2Ftest-document&resourceType=raw&deliveryType=private&format=pdf',
        provider: StorageProvider.CLOUDINARY,
      };
      mockS3StorageProvider.upload.mockRejectedValue(new Error('InvalidAccessKeyId'));
      mockCloudinaryStorageProvider.upload.mockResolvedValue(cloudinaryMetadata);

      const result = await service.uploadFile(mockFile, {
        provider: StorageProvider.S3,
        folder: 'documents',
      });

      expect(result.success).toBe(true);
      expect(result.file).toEqual(cloudinaryMetadata);
      expect(mockS3StorageProvider.upload).toHaveBeenCalledTimes(1);
      expect(mockCloudinaryStorageProvider.upload).toHaveBeenCalledWith(mockFile, {
        folder: 'documents',
        isPublic: undefined,
      });
    });

    it('falls back to Cloudinary when Azure Blob upload fails', async () => {
      const cloudinaryMetadata = {
        ...mockUploadedMetadata,
        path: 'cloudinary://asset?publicId=documents%2Ftest-document&resourceType=raw&deliveryType=private&format=pdf',
        provider: StorageProvider.CLOUDINARY,
      };
      mockAzureBlobStorageProvider.upload.mockRejectedValue(new Error('AuthenticationFailed'));
      mockCloudinaryStorageProvider.upload.mockResolvedValue(cloudinaryMetadata);

      const result = await service.uploadFile(mockFile, {
        provider: StorageProvider.AZURE_BLOB,
        folder: 'documents',
      });

      expect(result.success).toBe(true);
      expect(result.file?.provider).toBe(StorageProvider.CLOUDINARY);
      expect(mockAzureBlobStorageProvider.upload).toHaveBeenCalledTimes(1);
      expect(mockCloudinaryStorageProvider.upload).toHaveBeenCalledWith(mockFile, {
        folder: 'documents',
        isPublic: undefined,
      });
    });

    it('uses Cloudinary when it is configured as the default provider', async () => {
      const cloudinaryMetadata = {
        ...mockUploadedMetadata,
        path: 'cloudinary://asset?publicId=documents%2Ftest-document&resourceType=raw&deliveryType=private&format=pdf',
        provider: StorageProvider.CLOUDINARY,
      };
      configValues['fileUpload.defaultProvider'] = StorageProvider.CLOUDINARY;
      mockLocalStorageProvider.exists.mockResolvedValue(false);
      mockCloudinaryStorageProvider.upload.mockResolvedValue(cloudinaryMetadata);

      const result = await service.uploadFile(mockFile, {
        folder: 'documents',
      });

      expect(result.success).toBe(true);
      expect(result.file?.provider).toBe(StorageProvider.CLOUDINARY);
      expect(mockCloudinaryStorageProvider.upload).toHaveBeenCalledWith(mockFile, {
        folder: 'documents',
        isPublic: undefined,
      });
    });

    it('should validate file size', async () => {
      const largeFile = {
        ...mockFile,
        size: 100 * 1024 * 1024, // 100MB
      };

      const result = await service.uploadFile(largeFile, {
        maxSize: 10 * 1024 * 1024, // 10MB limit
      });

      expect(result.success).toBe(false);
      expect(result.validationErrors).toContainEqual(
        expect.stringContaining('File size exceeds limit')
      );
    });

    it('should validate file type', async () => {
      const result = await service.uploadFile(mockFile, {
        allowedTypes: [FileType.IMAGE],
      });

      expect(result.success).toBe(false);
      expect(result.validationErrors).toContainEqual(
        expect.stringContaining('File type not allowed')
      );
    });

    it('should reject dangerous file extensions', async () => {
      const dangerousFile = {
        ...mockFile,
        originalname: 'malware.exe',
      };

      const result = await service.uploadFile(dangerousFile);

      expect(result.success).toBe(false);
      expect(result.validationErrors).toContain('File extension not allowed for security reasons');
    });

    it('should reject files with path traversal in name', async () => {
      const maliciousFile = {
        ...mockFile,
        originalname: '../../../etc/passwd',
      };

      const result = await service.uploadFile(maliciousFile);

      expect(result.success).toBe(false);
      expect(result.validationErrors).toContain(
        'Invalid filename. Filename contains illegal characters'
      );
    });

    it('should handle upload errors gracefully', async () => {
      mockLocalStorageProvider.upload.mockRejectedValue(new Error('Disk full'));

      const result = await service.uploadFile(mockFile);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Unable to upload file at this time.');
    });

    it('should reject executable file signatures even when MIME type looks safe', async () => {
      const disguisedExecutable = {
        ...mockFile,
        originalname: 'resume.pdf',
        mimetype: 'application/pdf',
        buffer: Buffer.from('4d5a9000', 'hex'),
      };

      const result = await service.uploadFile(disguisedExecutable, {
        allowedTypes: [FileType.PDF],
      });

      expect(result.success).toBe(false);
      expect(result.validationErrors).toContain('Executable or script file content is not allowed');
    });

    it('should reject MIME type mismatches for spoofed uploads', async () => {
      const spoofedFile = {
        ...mockFile,
        originalname: 'report.pdf',
        mimetype: 'application/pdf',
        buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00]),
      };

      const result = await service.uploadFile(spoofedFile, {
        allowedTypes: [FileType.PDF],
      });

      expect(result.success).toBe(false);
      expect(result.validationErrors).toContain(
        'Declared MIME type does not match the uploaded file content'
      );
    });
  });

  describe('Virus Scan Health', () => {
    it('reports skipped health when virus scanning is disabled', async () => {
      configValues['fileUpload.enableVirusScan'] = false;

      await expect(service.getVirusScanHealth()).resolves.toEqual(
        expect.objectContaining({
          enabled: false,
          scanner: 'disabled',
          defaultProvider: StorageProvider.LOCAL,
        })
      );
    });

    it('reports ClamAV health when the scanner is available', async () => {
      const childProcess = jest.requireMock('child_process') as {
        execFile: jest.Mock;
      };
      configValues['fileUpload.enableVirusScan'] = true;
      childProcess.execFile.mockImplementation(
        (
          _command: string,
          _args: string[],
          _options: unknown,
          callback: (...args: unknown[]) => void
        ) => {
          callback(null, buildClamAvVersionLine(1), '');
        }
      );

      await expect(service.getVirusScanHealth()).resolves.toEqual(
        expect.objectContaining({
          enabled: true,
          scanner: 'clamav',
          signaturesFresh: true,
          signatureMaxAgeHours: 24,
          version: expect.stringContaining('ClamAV 1.4.2/27315/'),
        })
      );
    });

    it('reports stale ClamAV signatures when the database is too old', async () => {
      const childProcess = jest.requireMock('child_process') as {
        execFile: jest.Mock;
      };
      configValues['fileUpload.enableVirusScan'] = true;
      childProcess.execFile.mockImplementation(
        (
          _command: string,
          _args: string[],
          _options: unknown,
          callback: (...args: unknown[]) => void
        ) => {
          callback(null, buildClamAvVersionLine(72), '');
        }
      );

      await expect(service.getVirusScanHealth()).resolves.toEqual(
        expect.objectContaining({
          enabled: true,
          scanner: 'clamav-error',
          signaturesFresh: false,
          signatureMaxAgeHours: 24,
          details: expect.stringContaining('ClamAV signatures are stale'),
        })
      );
    });
  });

  describe('Multiple File Upload', () => {
    const mockFiles: Express.Multer.File[] = [
      {
        fieldname: 'files',
        originalname: 'file1.pdf',
        encoding: '7bit',
        mimetype: 'application/pdf',
        buffer: Buffer.from('file 1'),
        size: 1024,
        stream: null,
        destination: '',
        filename: '',
        path: '',
      },
      {
        fieldname: 'files',
        originalname: 'file2.pdf',
        encoding: '7bit',
        mimetype: 'application/pdf',
        buffer: Buffer.from('file 2'),
        size: 2048,
        stream: null,
        destination: '',
        filename: '',
        path: '',
      },
    ];

    it('should upload multiple files successfully', async () => {
      mockLocalStorageProvider.upload.mockResolvedValue({
        id: 'file-123',
        originalName: 'file.pdf',
        filename: 'file-123.pdf',
        mimeType: 'application/pdf',
        size: 1024,
        extension: '.pdf',
        path: 'documents/file-123.pdf',
        url: 'http://localhost:3000/uploads/documents/file-123.pdf',
        provider: StorageProvider.LOCAL,
        uploadedAt: new Date(),
        isPublic: false,
      });

      const results = await service.uploadMultipleFiles(mockFiles, {
        folder: 'documents',
      });

      expect(results).toHaveLength(2);
      expect(results.every(r => r.success)).toBe(true);
      expect(mockLocalStorageProvider.upload).toHaveBeenCalledTimes(2);
    });
  });

  describe('File Download', () => {
    it('should download file successfully', async () => {
      const fileBuffer = Buffer.from('file content');
      mockLocalStorageProvider.download.mockResolvedValue(fileBuffer);

      const result = await service.downloadFile('documents/file.pdf');

      expect(result).toEqual(fileBuffer);
      expect(mockLocalStorageProvider.download).toHaveBeenCalledWith('documents/file.pdf');
    });

    it('resolves provider-qualified paths before downstream reads', async () => {
      configValues['fileUpload.defaultProvider'] = StorageProvider.S3;
      mockCloudinaryStorageProvider.exists.mockResolvedValue(true);
      mockCloudinaryStorageProvider.download.mockResolvedValue(Buffer.from('cloudinary-data'));

      await expect(
        service.downloadFile(
          'cloudinary://asset?publicId=documents%2Ffile&resourceType=raw&deliveryType=private&format=pdf'
        )
      ).resolves.toEqual(Buffer.from('cloudinary-data'));

      expect(mockCloudinaryStorageProvider.download).toHaveBeenCalledWith(
        'cloudinary://asset?publicId=documents%2Ffile&resourceType=raw&deliveryType=private&format=pdf'
      );
      expect(mockS3StorageProvider.download).not.toHaveBeenCalled();
    });

    it('should throw error for unsupported provider', async () => {
      await expect(
        service.downloadFile('documents/file.pdf', 'unsupported' as any)
      ).rejects.toThrow(BadRequestException);
    });

    it('uses the configured default provider for downstream file operations', async () => {
      configValues['fileUpload.defaultProvider'] = StorageProvider.S3;
      mockS3StorageProvider.download.mockResolvedValue(Buffer.from('s3-data'));
      mockS3StorageProvider.delete.mockResolvedValue({ success: true });
      mockS3StorageProvider.exists.mockResolvedValue(true);
      mockS3StorageProvider.getMetadata.mockResolvedValue({ filename: 'file.pdf' });
      mockS3StorageProvider.getSignedUrl.mockResolvedValue('https://signed.example/file.pdf');

      await expect(service.downloadFile('documents/file.pdf')).resolves.toEqual(
        Buffer.from('s3-data')
      );
      await expect(service.deleteFile('documents/file.pdf')).resolves.toEqual({ success: true });
      await expect(service.fileExists('documents/file.pdf')).resolves.toBe(true);
      await expect(service.getFileMetadata('documents/file.pdf')).resolves.toEqual({
        filename: 'file.pdf',
      });
      await expect(service.getSignedUrl('documents/file.pdf', 3600, signedAccess)).resolves.toBe(
        'https://signed.example/file.pdf'
      );

      expect(mockS3StorageProvider.download).toHaveBeenCalledWith('documents/file.pdf');
      expect(mockS3StorageProvider.delete).toHaveBeenCalledWith('documents/file.pdf');
      expect(mockS3StorageProvider.exists).toHaveBeenCalledWith('documents/file.pdf');
      expect(mockS3StorageProvider.getMetadata).toHaveBeenCalledWith('documents/file.pdf');
      expect(mockS3StorageProvider.getSignedUrl).toHaveBeenCalledWith(
        'documents/file.pdf',
        3600,
        signedAccess
      );
    });
  });

  describe('File Deletion', () => {
    it('should delete file successfully', async () => {
      mockLocalStorageProvider.delete.mockResolvedValue({ success: true });

      const result = await service.deleteFile('documents/file.pdf');

      expect(result.success).toBe(true);
      expect(mockLocalStorageProvider.delete).toHaveBeenCalledWith('documents/file.pdf');
    });

    it('should handle file not found', async () => {
      mockLocalStorageProvider.delete.mockResolvedValue({
        success: false,
        error: 'File not found',
      });

      const result = await service.deleteFile('documents/nonexistent.pdf');

      expect(result.success).toBe(false);
      expect(result.error).toBe('File not found');
    });
  });

  describe('Signed URL Generation', () => {
    it('should generate signed URL', async () => {
      const signedUrl = 'http://example.com/signed-url';
      mockLocalStorageProvider.getSignedUrl.mockResolvedValue(signedUrl);

      const result = await service.getSignedUrl('documents/file.pdf', 3600);

      expect(result).toBe(signedUrl);
      expect(mockLocalStorageProvider.getSignedUrl).toHaveBeenCalledWith(
        'documents/file.pdf',
        3600,
        undefined
      );
    });

    it('accepts an access context as the third argument', async () => {
      const signedUrl = 'http://example.com/signed-url';
      mockLocalStorageProvider.getSignedUrl.mockResolvedValue(signedUrl);

      const result = await service.getSignedUrl('documents/file.pdf', 3600, signedAccess);

      expect(result).toBe(signedUrl);
      expect(mockLocalStorageProvider.getSignedUrl).toHaveBeenCalledWith(
        'documents/file.pdf',
        3600,
        signedAccess
      );
    });
  });

  describe('File Existence Check', () => {
    it('should check if file exists', async () => {
      mockLocalStorageProvider.exists.mockResolvedValue(true);

      const result = await service.fileExists('documents/file.pdf');

      expect(result).toBe(true);
      expect(mockLocalStorageProvider.exists).toHaveBeenCalledWith('documents/file.pdf');
    });

    it('should return false for non-existent file', async () => {
      mockLocalStorageProvider.exists.mockResolvedValue(false);

      const result = await service.fileExists('documents/missing.pdf');

      expect(result).toBe(false);
    });
  });

  describe('File Metadata', () => {
    it('should get file metadata', async () => {
      const metadata = {
        filename: 'file.pdf',
        path: 'documents/file.pdf',
        size: 1024,
        uploadedAt: new Date(),
      };

      mockLocalStorageProvider.getMetadata.mockResolvedValue(metadata);

      const result = await service.getFileMetadata('documents/file.pdf');

      expect(result).toEqual(metadata);
      expect(mockLocalStorageProvider.getMetadata).toHaveBeenCalledWith('documents/file.pdf');
    });
  });

  describe('Utility Methods', () => {
    it('should generate secure filename', () => {
      const filename = service.generateSecureFilename('Test Document.pdf');

      expect(filename).toMatch(/^test-document-\d+-[a-f0-9]+\.pdf$/);
    });

    it('should determine file type from MIME type', () => {
      expect(service.getFileTypeFromMimeType('image/jpeg')).toBe(FileType.IMAGE);
      expect(service.getFileTypeFromMimeType('application/pdf')).toBe(FileType.PDF);
      expect(service.getFileTypeFromMimeType('video/mp4')).toBe(FileType.VIDEO);
      expect(service.getFileTypeFromMimeType('audio/mpeg')).toBe(FileType.AUDIO);
      expect(service.getFileTypeFromMimeType('application/zip')).toBe(FileType.ARCHIVE);
      expect(service.getFileTypeFromMimeType('application/msword')).toBe(FileType.DOCUMENT);
      expect(service.getFileTypeFromMimeType('application/octet-stream')).toBe(FileType.OTHER);
    });

    it('should format zero bytes correctly', () => {
      expect((service as any).formatBytes(0)).toBe('0 Bytes');
    });

    it('should include mime types for pdf/document/video/audio/archive', () => {
      const mimeTypes = (service as any).getAllowedMimeTypes([
        FileType.PDF,
        FileType.DOCUMENT,
        FileType.VIDEO,
        FileType.AUDIO,
        FileType.ARCHIVE,
      ]);

      expect(mimeTypes.length).toBeGreaterThan(0);
      expect(mimeTypes.some((m: string) => m.includes('pdf'))).toBe(true);
    });

    it('should reject filename containing null byte', () => {
      expect((service as any).isValidFilename(`evil${String.fromCharCode(0)}.pdf`)).toBe(false);
    });
  });

  describe('Additional error and branch coverage', () => {
    const mockFile: Express.Multer.File = {
      fieldname: 'file',
      originalname: 'clean.pdf',
      encoding: '7bit',
      mimetype: 'application/pdf',
      buffer: Buffer.from('file data'),
      size: 512,
      stream: null as any,
      destination: '',
      filename: '',
      path: '/tmp/clean.pdf',
    };

    it('should return validation error when file is missing', async () => {
      const result = await service.uploadFile(undefined as any);
      expect(result).toEqual({
        success: false,
        validationErrors: ['No file provided'],
      });
    });

    it('should return validation error for file without extension', async () => {
      const extensionless = { ...mockFile, originalname: 'noextension' };
      const result = await service.uploadFile(extensionless);
      expect(result.success).toBe(false);
      expect(result.validationErrors).toContain('File must have an extension');
    });

    it('should handle unsupported storage provider across operations', async () => {
      const uploadResult = await service.uploadFile(mockFile, {
        provider: 'unsupported' as any,
      });
      expect(uploadResult.success).toBe(false);
      expect(uploadResult.error).toContain('Storage provider not supported');

      await expect(
        service.downloadFile('documents/file.pdf', 'unsupported' as any)
      ).rejects.toThrow(BadRequestException);

      const deleteResult = await service.deleteFile('documents/file.pdf', 'unsupported' as any);
      expect(deleteResult.success).toBe(false);

      await expect(
        service.getSignedUrl('documents/file.pdf', 3600, 'unsupported' as any)
      ).rejects.toThrow(BadRequestException);

      expect(await service.fileExists('documents/file.pdf', 'unsupported' as any)).toBe(false);

      await expect(
        service.getFileMetadata('documents/file.pdf', 'unsupported' as any)
      ).rejects.toThrow(BadRequestException);
    });

    it('should attach uploadedBy metadata when provided', async () => {
      mockLocalStorageProvider.upload.mockResolvedValue({
        filename: 'clean.pdf',
      });

      const result = await service.uploadFile(mockFile, {
        uploadedBy: 'user-1',
      });

      expect(result.success).toBe(true);
      expect(result.file?.uploadedBy).toBe('user-1');
    });

    it('should return false when exists provider throws', async () => {
      mockLocalStorageProvider.exists.mockRejectedValue(new Error('disk error'));
      await expect(service.fileExists('documents/file.pdf')).resolves.toBe(false);
    });

    it('should rethrow signed-url and metadata provider failures', async () => {
      mockLocalStorageProvider.getSignedUrl.mockRejectedValue(new Error('sign failed'));
      await expect(service.getSignedUrl('documents/file.pdf')).rejects.toThrow('sign failed');

      mockLocalStorageProvider.getMetadata.mockRejectedValue(new Error('metadata failed'));
      await expect(service.getFileMetadata('documents/file.pdf')).rejects.toThrow(
        'metadata failed'
      );
    });
  });

  describe('Virus scanning paths', () => {
    const mockFile: Express.Multer.File = {
      fieldname: 'file',
      originalname: 'infected.pdf',
      encoding: '7bit',
      mimetype: 'application/pdf',
      buffer: Buffer.from('file data'),
      size: 1024,
      stream: null as any,
      destination: '',
      filename: '',
      path: '/tmp/infected.pdf',
    };

    it('scanForViruses returns disabled scanner when fileUpload.enableVirusScan=false', async () => {
      configValues['fileUpload.enableVirusScan'] = false;
      const scan = await (service as any).scanForViruses(mockFile);
      expect(scan).toEqual(
        expect.objectContaining({
          isClean: true,
          scanner: 'disabled',
        })
      );
    });

    it('scanForViruses returns clamav result when scan output is clean', async () => {
      configValues['fileUpload.enableVirusScan'] = true;
      mockedExecFile.mockImplementation(
        (_cmd: string, args: string[], _options: any, callback: (...args: unknown[]) => void) => {
          if (args[0] === '--version') {
            callback(null, buildClamAvVersionLine(1), '');
            return;
          }

          callback(null, 'file: OK', '');
        }
      );

      const scan = await (service as any).scanForViruses(mockFile);

      expect(scan).toEqual(
        expect.objectContaining({
          isClean: true,
          threat: undefined,
          scanner: 'clamav',
        })
      );
    });

    it('scanForViruses returns clamav threat when output contains FOUND', async () => {
      configValues['fileUpload.enableVirusScan'] = true;
      mockedExecFile.mockImplementation(
        (_cmd: string, args: string[], _options: any, callback: (...args: unknown[]) => void) => {
          if (args[0] === '--version') {
            callback(null, buildClamAvVersionLine(1), '');
            return;
          }

          callback(null, 'file: Eicar-Test-Signature FOUND', '');
        }
      );

      const scan = await (service as any).scanForViruses(mockFile);

      expect(scan).toEqual(
        expect.objectContaining({
          isClean: false,
          scanner: 'clamav',
        })
      );
    });

    it('scanForViruses handles FOUND errors from clamscan', async () => {
      configValues['fileUpload.enableVirusScan'] = true;
      mockedExecFile.mockImplementation(
        (_cmd: string, args: string[], _options: any, callback: (...args: unknown[]) => void) => {
          if (args[0] === '--version') {
            callback(null, buildClamAvVersionLine(1), '');
            return;
          }

          callback(
            Object.assign(new Error('FOUND'), { stdout: 'file: Malware FOUND', stderr: '' })
          );
        }
      );

      const scan = await (service as any).scanForViruses(mockFile);
      expect(scan).toEqual(
        expect.objectContaining({
          isClean: false,
          threat: 'Malware detected',
          scanner: 'clamav',
        })
      );
    });

    it('scanForViruses rejects files in production when scanner is unavailable', async () => {
      configValues['fileUpload.enableVirusScan'] = true;
      configValues.NODE_ENV = 'production';
      mockedExecFile.mockImplementation(
        (_cmd: string, _args: string[], _options: any, callback: (...args: unknown[]) => void) =>
          callback(new Error('command not found'))
      );

      const scan = await (service as any).scanForViruses(mockFile);
      expect(scan).toEqual(
        expect.objectContaining({
          isClean: false,
          threat: expect.stringContaining('malware scanning is unavailable'),
          scanner: 'clamav-error',
        })
      );
    });

    it('scanForViruses rejects files in non-production when scanner fails', async () => {
      configValues['fileUpload.enableVirusScan'] = true;
      configValues.NODE_ENV = 'development';
      mockedExecFile.mockImplementation(
        (_cmd: string, _args: string[], _options: any, callback: (...args: unknown[]) => void) =>
          callback(new Error('command not found'))
      );

      const scan = await (service as any).scanForViruses(mockFile);
      expect(scan).toEqual(
        expect.objectContaining({
          isClean: false,
          threat: expect.stringContaining('malware scanning is unavailable'),
          scanner: 'clamav-error',
        })
      );
    });

    it('scanForViruses rejects files when ClamAV signatures are stale', async () => {
      configValues['fileUpload.enableVirusScan'] = true;
      mockedExecFile.mockImplementation(
        (_cmd: string, args: string[], _options: any, callback: (...args: unknown[]) => void) => {
          if (args[0] === '--version') {
            callback(null, buildClamAvVersionLine(72), '');
            return;
          }

          callback(null, 'file: OK', '');
        }
      );

      const scan = await (service as any).scanForViruses(mockFile);
      expect(scan).toEqual(
        expect.objectContaining({
          isClean: false,
          threat: expect.stringContaining('ClamAV signatures are stale'),
          scanner: 'clamav-error',
        })
      );
    });

    it('uploadFile returns malware error when scan result is not clean', async () => {
      configValues['fileUpload.enableVirusScan'] = true;
      const scanSpy = jest.spyOn(service as any, 'scanForViruses').mockResolvedValue({
        isClean: false,
        threat: 'Eicar-Test-Signature',
        scanDate: new Date(),
        scanner: 'clamav',
      });

      const result = await service.uploadFile(mockFile);

      expect(scanSpy).toHaveBeenCalled();
      expect(result).toEqual({
        success: false,
        error: 'File contains malware: Eicar-Test-Signature',
      });
      expect(mockLocalStorageProvider.upload).not.toHaveBeenCalled();
    });
  });

  it('fails fast when production is configured with local storage or no virus scanning', async () => {
    configValues.NODE_ENV = 'production';
    configValues['fileUpload.defaultProvider'] = StorageProvider.LOCAL;
    configValues['fileUpload.enableVirusScan'] = false;

    await expect(
      Test.createTestingModule({
        providers: [
          FileUploadService,
          { provide: ConfigService, useValue: mockConfigService },
          { provide: LocalStorageProvider, useValue: mockLocalStorageProvider },
          { provide: CloudinaryStorageProvider, useValue: mockCloudinaryStorageProvider },
          { provide: S3StorageProvider, useValue: mockS3StorageProvider },
          { provide: AzureBlobStorageProvider, useValue: mockAzureBlobStorageProvider },
        ],
      }).compile()
    ).rejects.toThrow('Production must not use local file storage');
  });

  it('fails fast when production ClamAV signatures are stale', async () => {
    const childProcess = jest.requireMock('child_process') as {
      execFileSync: jest.Mock;
    };
    configValues.NODE_ENV = 'production';
    configValues['fileUpload.defaultProvider'] = StorageProvider.S3;
    configValues['fileUpload.enableVirusScan'] = true;
    configValues['fileUpload.clamav.signatureMaxAgeHours'] = 24;
    childProcess.execFileSync.mockReturnValue(buildClamAvVersionLine(72));

    await expect(
      Test.createTestingModule({
        providers: [
          FileUploadService,
          { provide: ConfigService, useValue: mockConfigService },
          { provide: LocalStorageProvider, useValue: mockLocalStorageProvider },
          { provide: CloudinaryStorageProvider, useValue: mockCloudinaryStorageProvider },
          { provide: S3StorageProvider, useValue: mockS3StorageProvider },
          { provide: AzureBlobStorageProvider, useValue: mockAzureBlobStorageProvider },
        ],
      }).compile()
    ).rejects.toThrow('ClamAV signatures are stale');
  });
});
