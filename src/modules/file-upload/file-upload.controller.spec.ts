import { BadRequestException, ForbiddenException, StreamableFile } from '@nestjs/common';
import { FileUploadController } from './file-upload.controller';
import { StorageProvider } from './interfaces/file-upload.interface';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';

describe('FileUploadController', () => {
  let controller: FileUploadController;
  const fileUploadService = {
    uploadFile: jest.fn(),
    uploadMultipleFiles: jest.fn(),
    downloadFile: jest.fn(),
    getFileMetadata: jest.fn(),
    deleteFile: jest.fn(),
    getSignedUrl: jest.fn(),
    fileExists: jest.fn(),
  };
  const localStorageProvider = {
    resolveSignedDownloadToken: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new FileUploadController(fileUploadService as any, localStorageProvider as any);
  });

  function makeFile(name: string, mime = 'application/pdf'): Express.Multer.File {
    return {
      fieldname: 'file',
      originalname: name,
      encoding: '7bit',
      mimetype: mime,
      buffer: Buffer.from('content'),
      size: 7,
      stream: null as any,
      destination: '',
      filename: '',
      path: '',
    };
  }

  it('uploadFile throws when file is missing', async () => {
    await expect(controller.uploadFile(undefined as any, {} as any)).rejects.toThrow(
      new BadRequestException('No file provided')
    );
  });

  it('uploadFile forwards upload options to service', async () => {
    fileUploadService.uploadFile.mockResolvedValue({ success: true });
    const file = makeFile('doc.pdf');

    await expect(
      controller.uploadFile(file, {
        provider: StorageProvider.S3,
        folder: 'docs',
        isPublic: true,
      } as any)
    ).resolves.toEqual({ success: true });

    expect(fileUploadService.uploadFile).toHaveBeenCalledWith(file, {
      provider: StorageProvider.S3,
      folder: 'docs',
      isPublic: true,
      maxSize: 10 * 1024 * 1024,
    });
  });

  it('uploadMultipleFiles validates input and forwards options', async () => {
    await expect(controller.uploadMultipleFiles([], {} as any)).rejects.toThrow(
      new BadRequestException('No files provided')
    );

    fileUploadService.uploadMultipleFiles.mockResolvedValue([{ success: true }]);
    const files = [makeFile('a.pdf'), makeFile('b.pdf')];
    await expect(
      controller.uploadMultipleFiles(files, {
        provider: StorageProvider.LOCAL,
        folder: 'bulk',
        isPublic: false,
      } as any)
    ).resolves.toEqual([{ success: true }]);
    expect(fileUploadService.uploadMultipleFiles).toHaveBeenCalledWith(files, {
      provider: StorageProvider.LOCAL,
      folder: 'bulk',
      isPublic: false,
    });
  });

  it('rejects raw path download access', async () => {
    await expect(
      controller.downloadFile(StorageProvider.LOCAL, 'docs/doc.pdf', { set: jest.fn() } as any)
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects raw path delete, signed-url, exists, and metadata access', async () => {
    await expect(controller.deleteFile({ path: 'docs/doc.pdf' } as any)).rejects.toThrow(
      ForbiddenException
    );
    await expect(
      controller.getSignedUrl({ path: 'docs/doc.pdf', provider: StorageProvider.LOCAL } as any)
    ).rejects.toThrow(ForbiddenException);
    await expect(controller.checkFileExists(StorageProvider.LOCAL, 'docs/doc.pdf')).rejects.toThrow(
      ForbiddenException
    );
    await expect(controller.getFileMetadata(StorageProvider.LOCAL, 'docs/doc.pdf')).rejects.toThrow(
      ForbiddenException
    );
  });

  it('downloads local signed files by resolving the token first', async () => {
    localStorageProvider.resolveSignedDownloadToken.mockResolvedValue({
      path: 'docs/doc.pdf',
      expiresAt: new Date(Date.now() + 60_000),
    });
    fileUploadService.downloadFile.mockResolvedValue(Buffer.from('file-data'));
    fileUploadService.getFileMetadata.mockResolvedValue({
      mimeType: 'application/pdf',
      filename: 'doc.pdf',
    });
    const response = { set: jest.fn() } as any;
    const user = {
      id: 'user-1',
      employee: { companyId: 'company-1' },
      sessionId: 'session-1',
    } as any;
    const request = {
      headers: {
        'x-session-id': 'session-1',
      },
      tenantContext: {
        activeCompanyId: 'company-1',
      },
    } as any;

    const result = await controller.downloadLocalSignedFile(
      'signed-token',
      user,
      request,
      response
    );

    expect(localStorageProvider.resolveSignedDownloadToken).toHaveBeenCalledWith('signed-token', {
      userId: 'user-1',
      companyId: 'company-1',
      sessionId: 'session-1',
    });
    expect(fileUploadService.downloadFile).toHaveBeenCalledWith(
      'docs/doc.pdf',
      StorageProvider.LOCAL
    );
    expect(result).toBeInstanceOf(StreamableFile);
  });

  it('applies privileged role metadata to raw-path endpoints', () => {
    const expectedRoles = ['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER'];

    expect(Reflect.getMetadata(ROLES_KEY, FileUploadController.prototype.downloadFile)).toEqual(
      expectedRoles
    );
    expect(Reflect.getMetadata(ROLES_KEY, FileUploadController.prototype.getSignedUrl)).toEqual(
      expectedRoles
    );
    expect(Reflect.getMetadata(ROLES_KEY, FileUploadController.prototype.checkFileExists)).toEqual(
      expectedRoles
    );
    expect(Reflect.getMetadata(ROLES_KEY, FileUploadController.prototype.getFileMetadata)).toEqual(
      expectedRoles
    );
  });

  it('uploadImage and uploadDocument validate file and apply fixed options', async () => {
    await expect(controller.uploadImage(undefined as any, undefined)).rejects.toThrow(
      new BadRequestException('No file provided')
    );
    await expect(controller.uploadDocument(undefined as any, undefined)).rejects.toThrow(
      new BadRequestException('No file provided')
    );
    await expect(
      controller.uploadLearningContent(undefined as any, undefined, undefined)
    ).rejects.toThrow(new BadRequestException('No file provided'));

    fileUploadService.uploadFile.mockResolvedValue({ success: true });
    const image = makeFile('img.png', 'image/png');
    const document = makeFile('doc.pdf');
    const scormPackage = makeFile('scorm.zip', 'application/zip');

    await expect(controller.uploadImage(image, undefined)).resolves.toEqual({ success: true });
    expect(fileUploadService.uploadFile).toHaveBeenCalledWith(image, {
      folder: 'images',
      isPublic: true,
      allowedTypes: ['image'],
      maxSize: 5 * 1024 * 1024,
    });

    await expect(controller.uploadDocument(document, 'hr')).resolves.toEqual({ success: true });
    expect(fileUploadService.uploadFile).toHaveBeenCalledWith(document, {
      folder: 'hr',
      isPublic: false,
      allowedTypes: ['document', 'pdf'],
      maxSize: 10 * 1024 * 1024,
    });

    await expect(
      controller.uploadLearningContent(scormPackage, 'learning/scorm', 'true')
    ).resolves.toEqual({ success: true });
    expect(fileUploadService.uploadFile).toHaveBeenCalledWith(scormPackage, {
      folder: 'learning/scorm',
      isPublic: true,
      allowedTypes: ['document', 'pdf', 'video', 'archive'],
      maxSize: 100 * 1024 * 1024,
    });
  });
});
