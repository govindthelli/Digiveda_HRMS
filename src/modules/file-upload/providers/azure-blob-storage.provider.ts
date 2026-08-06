import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BlobSASPermissions,
  BlobServiceClient,
  RestError,
  StorageSharedKeyCredential,
} from '@azure/storage-blob';
import * as crypto from 'crypto';
import * as path from 'path';
import {
  AzureBlobConfig,
  FileDeleteResult,
  FileDownloadOptions,
  FileStorageProvider,
  SignedFileAccessContext,
  StorageProvider,
  UploadedFileMetadata,
} from '../interfaces/file-upload.interface';
import {
  parseStorageProviderLocator,
  serializeStorageProviderLocator,
} from '../utils/storage-provider-locator.util';

interface AzureBlobDescriptor {
  containerName: string;
  blobName: string;
}

@Injectable()
export class AzureBlobStorageProvider implements FileStorageProvider {
  private readonly logger = new Logger(AzureBlobStorageProvider.name);
  private readonly config: AzureBlobConfig;
  private blobServiceClient: BlobServiceClient | null = null;

  constructor(private readonly configService: ConfigService) {
    this.config = {
      connectionString: String(
        this.configService.get<string>('fileUpload.azureBlob.connectionString') || ''
      ),
      containerName: String(
        this.configService.get<string>('fileUpload.azureBlob.containerName') || ''
      ),
      accountUrl: this.configService.get<string>('fileUpload.azureBlob.accountUrl') || undefined,
      accountName: this.configService.get<string>('fileUpload.azureBlob.accountName') || undefined,
      accountKey: this.configService.get<string>('fileUpload.azureBlob.accountKey') || undefined,
    };
  }

  async upload(
    file: Express.Multer.File,
    options?: { folder?: string; isPublic?: boolean }
  ): Promise<UploadedFileMetadata> {
    this.assertConfigured();
    const descriptor = this.buildDescriptor(options?.folder || 'general', file.originalname);
    const blockBlobClient = this.getContainerClient(descriptor.containerName).getBlockBlobClient(
      descriptor.blobName
    );

    await blockBlobClient.uploadData(file.buffer, {
      blobHTTPHeaders: {
        blobContentType: file.mimetype,
      },
      metadata: {
        originalname: file.originalname,
        uploadedat: new Date().toISOString(),
      },
    });

    const checksum = crypto.createHash('sha256').update(file.buffer).digest('hex');
    const locator = this.serializeDescriptor(descriptor);
    const metadata: UploadedFileMetadata = {
      id: crypto.randomUUID(),
      originalName: file.originalname,
      filename: path.posix.basename(descriptor.blobName),
      mimeType: file.mimetype,
      size: file.size,
      extension: path.extname(file.originalname),
      path: locator,
      url: options?.isPublic ? blockBlobClient.url : await this.getSignedUrl(locator),
      provider: StorageProvider.AZURE_BLOB,
      container: descriptor.containerName,
      checksum,
      uploadedAt: new Date(),
      isPublic: options?.isPublic ?? false,
    };

    this.logger.log(`File uploaded successfully to Azure Blob: ${descriptor.blobName}`);
    return metadata;
  }

  async download(filePath: string, _options?: FileDownloadOptions): Promise<Buffer> {
    this.assertConfigured();
    const descriptor = this.parseDescriptor(filePath);
    return this.getContainerClient(descriptor.containerName)
      .getBlobClient(descriptor.blobName)
      .downloadToBuffer();
  }

  async delete(filePath: string): Promise<FileDeleteResult> {
    try {
      this.assertConfigured();
      const descriptor = this.parseDescriptor(filePath);
      const response = await this.getContainerClient(descriptor.containerName)
        .getBlobClient(descriptor.blobName)
        .deleteIfExists();

      if (response.succeeded) {
        this.logger.log(`File deleted successfully from Azure Blob: ${descriptor.blobName}`);
        return { success: true };
      }

      return {
        success: false,
        error: 'File not found',
      };
    } catch (error: unknown) {
      this.logger.error(
        'Failed to delete file from Azure Blob',
        error instanceof Error ? error.stack : String(error)
      );
      return {
        success: false,
        error: this.isNotFoundError(error)
          ? 'File not found'
          : 'Unable to delete file from Azure Blob',
      };
    }
  }

  async getSignedUrl(
    filePath: string,
    expirySeconds: number = 3600,
    _access?: SignedFileAccessContext
  ): Promise<string> {
    this.assertConfigured();
    const descriptor = this.parseDescriptor(filePath);
    const blobClient = this.getContainerClient(descriptor.containerName).getBlobClient(
      descriptor.blobName
    );

    return blobClient.generateSasUrl({
      permissions: BlobSASPermissions.parse('r'),
      startsOn: new Date(Date.now() - 60_000),
      expiresOn: new Date(Date.now() + Math.max(1, Math.floor(expirySeconds || 3600)) * 1000),
    });
  }

  async exists(filePath: string): Promise<boolean> {
    try {
      this.assertConfigured();
      const descriptor = this.parseDescriptor(filePath);
      await this.getContainerClient(descriptor.containerName)
        .getBlobClient(descriptor.blobName)
        .getProperties();
      return true;
    } catch (error) {
      if (this.isNotFoundError(error)) {
        return false;
      }

      throw error;
    }
  }

  async getMetadata(filePath: string): Promise<Partial<UploadedFileMetadata>> {
    this.assertConfigured();
    const descriptor = this.parseDescriptor(filePath);
    const blobClient = this.getContainerClient(descriptor.containerName).getBlobClient(
      descriptor.blobName
    );
    const properties = await blobClient.getProperties();

    return {
      filename: path.posix.basename(descriptor.blobName),
      path: this.serializeDescriptor(descriptor),
      size: properties.contentLength,
      mimeType: properties.contentType,
      uploadedAt: properties.lastModified,
      container: descriptor.containerName,
      url: blobClient.url,
    };
  }

  private getContainerClient(containerName: string) {
    return this.getBlobServiceClient().getContainerClient(containerName);
  }

  private getBlobServiceClient() {
    if (!this.blobServiceClient) {
      this.blobServiceClient = this.buildBlobServiceClient();
    }

    return this.blobServiceClient;
  }

  private buildBlobServiceClient(): BlobServiceClient {
    if (this.isConfiguredValue(this.config.connectionString)) {
      return BlobServiceClient.fromConnectionString(this.config.connectionString);
    }

    const accountName = String(this.config.accountName || '').trim();
    const accountKey = String(this.config.accountKey || '').trim();
    const accountUrl =
      String(this.config.accountUrl || '').trim() || `https://${accountName}.blob.core.windows.net`;

    return new BlobServiceClient(
      accountUrl,
      new StorageSharedKeyCredential(accountName, accountKey)
    );
  }

  private buildDescriptor(folder: string, originalName: string): AzureBlobDescriptor {
    const normalizedFolder = this.normalizeFolder(folder);
    const uniqueFilename = this.generateUniqueFilename(originalName);

    return {
      containerName: this.config.containerName.trim(),
      blobName: path.posix.join(normalizedFolder, uniqueFilename),
    };
  }

  private parseDescriptor(filePath: string): AzureBlobDescriptor {
    const locator = parseStorageProviderLocator(filePath);
    if (locator?.provider === StorageProvider.AZURE_BLOB) {
      const containerName = String(
        locator.searchParams.get('container') || this.config.containerName || ''
      ).trim();
      const blobName = String(locator.searchParams.get('blob') || '').trim();
      if (!containerName || !blobName) {
        throw new Error('Invalid Azure Blob file locator');
      }

      return {
        containerName,
        blobName,
      };
    }

    const blobName = String(filePath || '')
      .trim()
      .replace(/^\/+/, '');
    if (!blobName) {
      throw new Error('Invalid Azure Blob file path');
    }

    return {
      containerName: this.config.containerName.trim(),
      blobName,
    };
  }

  private serializeDescriptor(descriptor: AzureBlobDescriptor): string {
    return serializeStorageProviderLocator(StorageProvider.AZURE_BLOB, {
      container: descriptor.containerName,
      blob: descriptor.blobName,
    });
  }

  private normalizeFolder(folder: string): string {
    return String(folder || 'general')
      .replace(/\\/g, '/')
      .split('/')
      .map(segment =>
        segment
          .trim()
          .replace(/[^a-zA-Z0-9_-]/g, '-')
          .replace(/^-+|-+$/g, '')
          .toLowerCase()
      )
      .filter(Boolean)
      .join('/');
  }

  private generateUniqueFilename(originalName: string): string {
    const timestamp = Date.now();
    const randomString = crypto.randomBytes(8).toString('hex');
    const extension = path.extname(originalName);
    const nameWithoutExt = path.basename(originalName, extension);
    const sanitizedName = nameWithoutExt.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();

    return `${sanitizedName}-${timestamp}-${randomString}${extension}`;
  }

  private assertConfigured(): void {
    const hasConnectionString = this.isConfiguredValue(this.config.connectionString);
    const hasSharedKey =
      this.isConfiguredValue(this.config.accountName) &&
      this.isConfiguredValue(this.config.accountKey);

    if (
      !this.isConfiguredValue(this.config.containerName) ||
      (!hasConnectionString && !hasSharedKey)
    ) {
      throw new Error(
        'Azure Blob storage is not configured. Set FILE_UPLOAD_AZURE_BLOB_CONTAINER_NAME and either FILE_UPLOAD_AZURE_BLOB_CONNECTION_STRING or FILE_UPLOAD_AZURE_BLOB_ACCOUNT_NAME plus FILE_UPLOAD_AZURE_BLOB_ACCOUNT_KEY.'
      );
    }
  }

  private isConfiguredValue(value: string | undefined): boolean {
    const normalized = String(value || '').trim();
    return normalized.length > 0 && !normalized.toUpperCase().includes('CHANGE_ME');
  }

  private isNotFoundError(error: unknown): boolean {
    if (error instanceof RestError) {
      return error.statusCode === 404;
    }

    const candidate = error as { statusCode?: number; code?: string; message?: string };
    return (
      candidate?.statusCode === 404 ||
      String(candidate?.code || '')
        .trim()
        .toLowerCase() === 'blobnotfound' ||
      String(candidate?.message || '')
        .trim()
        .toLowerCase()
        .includes('not found')
    );
  }
}
