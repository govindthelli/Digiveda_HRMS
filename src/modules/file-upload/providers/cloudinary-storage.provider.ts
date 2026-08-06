import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary } from 'cloudinary';
import * as crypto from 'crypto';
import * as path from 'path';
import {
  CloudinaryConfig,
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

type CloudinaryResourceType = 'image' | 'video' | 'raw';
type CloudinaryDeliveryType = 'upload' | 'private' | 'authenticated';

interface CloudinaryAssetDescriptor {
  publicId: string;
  resourceType: CloudinaryResourceType;
  deliveryType: CloudinaryDeliveryType;
  format: string;
  version?: number;
}

@Injectable()
export class CloudinaryStorageProvider implements FileStorageProvider {
  private readonly logger = new Logger(CloudinaryStorageProvider.name);
  private readonly config: CloudinaryConfig;

  constructor(private readonly configService: ConfigService) {
    this.config = {
      cloudName: String(this.configService.get<string>('fileUpload.cloudinary.cloudName') || ''),
      apiKey: String(this.configService.get<string>('fileUpload.cloudinary.apiKey') || ''),
      apiSecret: String(this.configService.get<string>('fileUpload.cloudinary.apiSecret') || ''),
      secure: this.configService.get<boolean>('fileUpload.cloudinary.secure') ?? true,
    };

    cloudinary.config({
      cloud_name: this.config.cloudName || undefined,
      api_key: this.config.apiKey || undefined,
      api_secret: this.config.apiSecret || undefined,
      secure: this.config.secure,
    });
  }

  async upload(
    file: Express.Multer.File,
    options?: { folder?: string; isPublic?: boolean }
  ): Promise<UploadedFileMetadata> {
    this.assertConfigured();

    const folder = this.normalizeFolder(options?.folder || 'general');
    const publicId = this.generateUniquePublicId(file.originalname);
    const deliveryType: CloudinaryDeliveryType = options?.isPublic ? 'upload' : 'private';
    const response = await this.uploadBuffer(file.buffer, {
      folder,
      public_id: publicId,
      overwrite: false,
      resource_type: 'auto',
      type: deliveryType,
      use_filename: false,
      unique_filename: false,
    });
    const descriptor = this.toDescriptor(response, deliveryType);
    const checksum = crypto.createHash('sha256').update(file.buffer).digest('hex');
    const filename = this.buildFilename(descriptor);
    const locator = this.serializeDescriptor(descriptor);
    const url = options?.isPublic
      ? String(response.secure_url || '')
      : await this.getSignedUrl(locator);

    const metadata: UploadedFileMetadata = {
      id: crypto.randomUUID(),
      originalName: file.originalname,
      filename,
      mimeType: file.mimetype,
      size: Number(response.bytes || file.size || file.buffer.length),
      extension: this.resolveExtension(file.originalname, descriptor.format),
      path: locator,
      url,
      provider: StorageProvider.CLOUDINARY,
      checksum,
      uploadedAt: response.created_at ? new Date(response.created_at) : new Date(),
      isPublic: options?.isPublic ?? false,
      metadata: {
        publicId: descriptor.publicId,
        resourceType: descriptor.resourceType,
        deliveryType: descriptor.deliveryType,
        version: descriptor.version,
      },
    };

    this.logger.log(`File uploaded successfully to Cloudinary: ${descriptor.publicId}`);
    return metadata;
  }

  async download(filePath: string, _options?: FileDownloadOptions): Promise<Buffer> {
    this.assertConfigured();
    const descriptor = this.parseDescriptor(filePath);
    const signedUrl = await this.getSignedUrl(filePath, 300);
    const response = await fetch(signedUrl);

    if (!response.ok) {
      if (response.status === 404) {
        throw new Error(`File not found: ${descriptor.publicId}`);
      }

      throw new Error(`Cloudinary download failed with status ${response.status}`);
    }

    return Buffer.from(await response.arrayBuffer());
  }

  async delete(filePath: string): Promise<FileDeleteResult> {
    try {
      this.assertConfigured();
      const descriptor = this.parseDescriptor(filePath);
      const response = await cloudinary.uploader.destroy(descriptor.publicId, {
        resource_type: descriptor.resourceType,
        type: descriptor.deliveryType,
        invalidate: true,
      });
      const result = String(response?.result || '').toLowerCase();

      if (result === 'ok') {
        this.logger.log(`File deleted successfully from Cloudinary: ${descriptor.publicId}`);
        return { success: true };
      }

      if (result === 'not found') {
        return {
          success: false,
          error: 'File not found',
        };
      }

      return {
        success: false,
        error: 'Unable to delete file from Cloudinary',
      };
    } catch (error: unknown) {
      this.logger.error(
        'Failed to delete file from Cloudinary',
        error instanceof Error ? error.stack : String(error)
      );
      return {
        success: false,
        error: this.isNotFoundError(error)
          ? 'File not found'
          : 'Unable to delete file from Cloudinary',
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

    if (descriptor.deliveryType === 'upload') {
      return this.buildPublicUrl(descriptor);
    }

    return cloudinary.utils.private_download_url(descriptor.publicId, descriptor.format, {
      resource_type: descriptor.resourceType,
      type: descriptor.deliveryType,
      expires_at: this.toUnixTimestamp(expirySeconds),
      attachment: false,
    });
  }

  async exists(filePath: string): Promise<boolean> {
    try {
      this.assertConfigured();
      const descriptor = this.parseDescriptor(filePath);
      await cloudinary.api.resource(descriptor.publicId, {
        resource_type: descriptor.resourceType,
        type: descriptor.deliveryType,
      });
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
    const resource = (await cloudinary.api.resource(descriptor.publicId, {
      resource_type: descriptor.resourceType,
      type: descriptor.deliveryType,
    })) as Record<string, unknown>;
    const format =
      typeof resource.format === 'string' && resource.format.trim()
        ? resource.format.trim()
        : descriptor.format;
    const enrichedDescriptor: CloudinaryAssetDescriptor = {
      ...descriptor,
      format,
      version:
        typeof resource.version === 'number' && Number.isFinite(resource.version)
          ? resource.version
          : descriptor.version,
    };

    return {
      filename: this.buildFilename(enrichedDescriptor),
      path: this.serializeDescriptor(enrichedDescriptor),
      size: Number(resource.bytes || 0) || undefined,
      mimeType: this.getMimeTypeFromDescriptor(enrichedDescriptor),
      uploadedAt:
        typeof resource.created_at === 'string' ? new Date(resource.created_at) : undefined,
      url:
        typeof resource.secure_url === 'string' && resource.secure_url.trim()
          ? resource.secure_url
          : this.buildPublicUrl(enrichedDescriptor),
    };
  }

  private async uploadBuffer(buffer: Buffer, options: Record<string, unknown>) {
    return new Promise<Record<string, any>>((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(options, (error, result) => {
        if (error) {
          reject(error);
          return;
        }

        if (!result) {
          reject(new Error('Cloudinary upload did not return a result'));
          return;
        }

        resolve(result);
      });

      stream.on('error', reject);
      stream.end(buffer);
    });
  }

  private buildPublicUrl(descriptor: CloudinaryAssetDescriptor): string {
    return cloudinary.url(descriptor.publicId, {
      secure: true,
      resource_type: descriptor.resourceType,
      type: descriptor.deliveryType,
      format: descriptor.format,
      version: descriptor.version,
    });
  }

  private toDescriptor(
    response: Record<string, any>,
    fallbackDeliveryType: CloudinaryDeliveryType
  ): CloudinaryAssetDescriptor {
    const resourceType = this.normalizeResourceType(response.resource_type);
    return {
      publicId: String(response.public_id || '').trim(),
      resourceType,
      deliveryType: this.normalizeDeliveryType(response.type, fallbackDeliveryType),
      format: String(response.format || 'bin').trim() || 'bin',
      version:
        typeof response.version === 'number' && Number.isFinite(response.version)
          ? response.version
          : undefined,
    };
  }

  private parseDescriptor(filePath: string): CloudinaryAssetDescriptor {
    const locator = parseStorageProviderLocator(filePath);
    if (locator?.provider === StorageProvider.CLOUDINARY) {
      const publicId = String(locator.searchParams.get('publicId') || '').trim();
      if (!publicId) {
        throw new Error('Invalid Cloudinary file locator');
      }

      return {
        publicId,
        resourceType: this.normalizeResourceType(locator.searchParams.get('resourceType')),
        deliveryType: this.normalizeDeliveryType(locator.searchParams.get('deliveryType')),
        format: String(locator.searchParams.get('format') || 'bin').trim() || 'bin',
        version: this.toOptionalNumber(locator.searchParams.get('version')),
      };
    }

    const publicId = String(filePath || '')
      .trim()
      .replace(/^\/+/, '');
    if (!publicId) {
      throw new Error('Invalid Cloudinary file path');
    }

    return {
      publicId,
      resourceType: 'raw',
      deliveryType: 'upload',
      format: path.extname(publicId).replace(/^\./, '') || 'bin',
    };
  }

  private serializeDescriptor(descriptor: CloudinaryAssetDescriptor): string {
    return serializeStorageProviderLocator(StorageProvider.CLOUDINARY, {
      publicId: descriptor.publicId,
      resourceType: descriptor.resourceType,
      deliveryType: descriptor.deliveryType,
      format: descriptor.format,
      version: descriptor.version,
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

  private generateUniquePublicId(originalName: string): string {
    const timestamp = Date.now();
    const randomString = crypto.randomBytes(8).toString('hex');
    const extension = path.extname(originalName);
    const nameWithoutExt = path.basename(originalName, extension);
    const sanitizedName = nameWithoutExt.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();

    return `${sanitizedName}-${timestamp}-${randomString}`;
  }

  private buildFilename(descriptor: CloudinaryAssetDescriptor): string {
    const basename = path.posix.basename(descriptor.publicId);
    return descriptor.format ? `${basename}.${descriptor.format}` : basename;
  }

  private resolveExtension(originalName: string, format: string): string {
    const extension = path.extname(originalName);
    if (extension) {
      return extension;
    }

    return format ? `.${format}` : '';
  }

  private normalizeResourceType(value: unknown): CloudinaryResourceType {
    const normalized = String(value || 'raw')
      .trim()
      .toLowerCase();
    if (normalized === 'image' || normalized === 'video') {
      return normalized;
    }

    return 'raw';
  }

  private normalizeDeliveryType(
    value: unknown,
    fallback: CloudinaryDeliveryType = 'upload'
  ): CloudinaryDeliveryType {
    const normalized = String(value || fallback)
      .trim()
      .toLowerCase();
    if (normalized === 'private' || normalized === 'authenticated') {
      return normalized;
    }

    return 'upload';
  }

  private toUnixTimestamp(expirySeconds: number): number {
    return Math.floor(Date.now() / 1000) + Math.max(1, Math.floor(expirySeconds || 3600));
  }

  private toOptionalNumber(value: string | null): number | undefined {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  private getMimeTypeFromDescriptor(descriptor: CloudinaryAssetDescriptor): string {
    const format = descriptor.format.toLowerCase();
    if (descriptor.resourceType === 'image') {
      return format === 'svg' ? 'image/svg+xml' : `image/${format}`;
    }
    if (descriptor.resourceType === 'video') {
      return `video/${format}`;
    }

    const rawMimeTypes: Record<string, string> = {
      pdf: 'application/pdf',
      txt: 'text/plain',
      csv: 'text/csv',
      doc: 'application/msword',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      xls: 'application/vnd.ms-excel',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ppt: 'application/vnd.ms-powerpoint',
      pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      zip: 'application/zip',
    };

    return rawMimeTypes[format] || 'application/octet-stream';
  }

  private assertConfigured(): void {
    if (
      !this.isConfiguredValue(this.config.cloudName) ||
      !this.isConfiguredValue(this.config.apiKey) ||
      !this.isConfiguredValue(this.config.apiSecret)
    ) {
      throw new Error(
        'Cloudinary storage is not configured. Set FILE_UPLOAD_CLOUDINARY_CLOUD_NAME, FILE_UPLOAD_CLOUDINARY_API_KEY, and FILE_UPLOAD_CLOUDINARY_API_SECRET.'
      );
    }
  }

  private isConfiguredValue(value: string | undefined): boolean {
    const normalized = String(value || '').trim();
    return normalized.length > 0 && !normalized.toUpperCase().includes('CHANGE_ME');
  }

  private isNotFoundError(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
      return false;
    }

    const candidate = error as {
      http_code?: number;
      message?: string;
      error?: { message?: string };
    };
    const message = String(candidate.message || candidate.error?.message || '')
      .trim()
      .toLowerCase();

    return candidate.http_code === 404 || message.includes('not found');
  }
}
