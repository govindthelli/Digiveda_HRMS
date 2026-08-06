import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import * as crypto from 'crypto';
import * as path from 'path';
import {
  FileStorageProvider,
  UploadedFileMetadata,
  FileDeleteResult,
  FileDownloadOptions,
  StorageProvider,
  S3Config,
  SignedFileAccessContext,
} from '../interfaces/file-upload.interface';
import {
  parseStorageProviderLocator,
  serializeStorageProviderLocator,
} from '../utils/storage-provider-locator.util';

@Injectable()
export class S3StorageProvider implements FileStorageProvider {
  private readonly logger = new Logger(S3StorageProvider.name);
  private readonly s3Client: S3Client;
  private readonly config: S3Config;

  constructor(private readonly configService: ConfigService) {
    this.config = {
      accessKeyId: this.configService.getOrThrow<string>('fileUpload.s3.accessKeyId'),
      secretAccessKey: this.configService.getOrThrow<string>('fileUpload.s3.secretAccessKey'),
      region: this.configService.getOrThrow<string>('fileUpload.s3.region'),
      bucket: this.configService.getOrThrow<string>('fileUpload.s3.bucket'),
      endpoint: this.configService.get<string>('fileUpload.s3.endpoint'),
      forcePathStyle: this.configService.getOrThrow<boolean>('fileUpload.s3.forcePathStyle'),
    };

    this.s3Client = new S3Client({
      region: this.config.region,
      credentials: {
        accessKeyId: this.config.accessKeyId,
        secretAccessKey: this.config.secretAccessKey,
      },
      endpoint: this.config.endpoint,
      forcePathStyle: this.config.forcePathStyle,
    });
  }

  async upload(
    file: Express.Multer.File,
    options?: { folder?: string; isPublic?: boolean }
  ): Promise<UploadedFileMetadata> {
    try {
      this.assertConfigured();
      const folder = options?.folder || 'general';
      const uniqueFilename = this.generateUniqueFilename(file.originalname);
      const key = `${folder}/${uniqueFilename}`;

      const command = new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
        Body: file.buffer,
        ContentType: file.mimetype,
        Metadata: {
          originalName: file.originalname,
          uploadedAt: new Date().toISOString(),
        },
      });

      await this.s3Client.send(command);

      const checksum = crypto.createHash('sha256').update(file.buffer).digest('hex');
      const locator = this.serializeKey(key);

      const url = options?.isPublic
        ? this.buildPolicyControlledObjectUrl(key)
        : await this.getSignedUrl(locator, 3600);

      const metadata: UploadedFileMetadata = {
        id: crypto.randomUUID(),
        originalName: file.originalname,
        filename: uniqueFilename,
        mimeType: file.mimetype,
        size: file.size,
        extension: path.extname(file.originalname),
        path: locator,
        url,
        provider: StorageProvider.S3,
        bucket: this.config.bucket,
        checksum,
        uploadedAt: new Date(),
        isPublic: options?.isPublic ?? false,
      };

      this.logger.log(`File uploaded successfully to S3: ${key}`);
      return metadata;
    } catch (error) {
      this.logger.error('Failed to upload file to S3', error.stack);
      throw error;
    }
  }

  async download(filePath: string, _options?: FileDownloadOptions): Promise<Buffer> {
    try {
      this.assertConfigured();
      const key = this.parseKey(filePath);
      const command = new GetObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
      });

      const response = await this.s3Client.send(command);
      if (!response.Body) {
        return Buffer.alloc(0);
      }

      return this.readResponseBody(response.Body);
    } catch (error) {
      this.logger.error('Failed to download file from S3', error.stack);
      throw error;
    }
  }

  async delete(filePath: string): Promise<FileDeleteResult> {
    try {
      this.assertConfigured();
      const key = this.parseKey(filePath);
      const command = new DeleteObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
      });

      await this.s3Client.send(command);

      this.logger.log(`File deleted successfully from S3: ${key}`);
      return { success: true };
    } catch (error: unknown) {
      this.logger.error(
        'Failed to delete file from S3',
        error instanceof Error ? error.stack : String(error)
      );
      return {
        success: false,
        error: 'Unable to delete file from object storage',
      };
    }
  }

  async getSignedUrl(
    filePath: string,
    expirySeconds: number = 3600,
    _access?: SignedFileAccessContext
  ): Promise<string> {
    try {
      this.assertConfigured();
      const key = this.parseKey(filePath);
      const command = new GetObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
      });

      return await getSignedUrl(this.s3Client, command, { expiresIn: expirySeconds });
    } catch (error) {
      this.logger.error('Failed to generate signed URL', error.stack);
      throw error;
    }
  }

  async exists(filePath: string): Promise<boolean> {
    try {
      this.assertConfigured();
      const key = this.parseKey(filePath);
      const command = new HeadObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
      });

      await this.s3Client.send(command);
      return true;
    } catch (error) {
      if (error.name === 'NotFound') {
        return false;
      }
      throw error;
    }
  }

  async getMetadata(filePath: string): Promise<Partial<UploadedFileMetadata>> {
    try {
      this.assertConfigured();
      const key = this.parseKey(filePath);
      const command = new HeadObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
      });

      const response = await this.s3Client.send(command);

      return {
        filename: path.basename(key),
        path: this.serializeKey(key),
        size: response.ContentLength,
        mimeType: response.ContentType,
        uploadedAt: response.LastModified,
        bucket: this.config.bucket,
      };
    } catch (error) {
      this.logger.error('Failed to get file metadata from S3', error.stack);
      throw error;
    }
  }

  private buildPolicyControlledObjectUrl(key: string): string {
    if (this.config.endpoint) {
      const trimmedEndpoint = this.config.endpoint.replace(/\/$/, '');
      if (this.config.forcePathStyle) {
        return `${trimmedEndpoint}/${this.config.bucket}/${key}`;
      }
      const normalizedEndpoint = trimmedEndpoint.replace(/^https?:\/\//, '');
      return `https://${this.config.bucket}.${normalizedEndpoint}/${key}`;
    }

    return `https://${this.config.bucket}.s3.${this.config.region}.amazonaws.com/${key}`;
  }

  private generateUniqueFilename(originalName: string): string {
    const timestamp = Date.now();
    const randomString = crypto.randomBytes(8).toString('hex');
    const extension = path.extname(originalName);
    const nameWithoutExt = path.basename(originalName, extension);
    const sanitizedName = nameWithoutExt.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();

    return `${sanitizedName}-${timestamp}-${randomString}${extension}`;
  }

  private parseKey(filePath: string): string {
    const locator = parseStorageProviderLocator(filePath);
    if (locator?.provider === StorageProvider.S3) {
      const key = String(locator.searchParams.get('key') || '').trim();
      if (!key) {
        throw new Error('Invalid S3 file locator');
      }

      return key;
    }

    const key = String(filePath || '')
      .trim()
      .replace(/^\/+/, '');
    if (!key) {
      throw new Error('Invalid S3 object key');
    }

    return key;
  }

  private serializeKey(key: string): string {
    return serializeStorageProviderLocator(StorageProvider.S3, { key });
  }

  private assertConfigured(): void {
    if (
      !this.isConfiguredValue(this.config.accessKeyId) ||
      !this.isConfiguredValue(this.config.secretAccessKey) ||
      !this.isConfiguredValue(this.config.bucket) ||
      !this.isConfiguredValue(this.config.region)
    ) {
      throw new Error(
        'S3 storage is not configured. Set FILE_UPLOAD_S3_ACCESS_KEY_ID, FILE_UPLOAD_S3_SECRET_ACCESS_KEY, FILE_UPLOAD_S3_BUCKET, and FILE_UPLOAD_S3_REGION.'
      );
    }
  }

  private isConfiguredValue(value: string | undefined): boolean {
    const normalized = String(value || '').trim();
    return normalized.length > 0 && !normalized.toUpperCase().includes('CHANGE_ME');
  }

  private async readResponseBody(body: unknown): Promise<Buffer> {
    if (!body) {
      return Buffer.alloc(0);
    }

    if (Buffer.isBuffer(body)) {
      return body;
    }

    if (typeof body === 'string') {
      return Buffer.from(body);
    }

    if (body instanceof Uint8Array) {
      return Buffer.from(body);
    }

    if (
      typeof body === 'object' &&
      body !== null &&
      'transformToByteArray' in body &&
      typeof (body as { transformToByteArray?: () => Promise<Uint8Array> }).transformToByteArray ===
        'function'
    ) {
      return Buffer.from(
        await (body as { transformToByteArray: () => Promise<Uint8Array> }).transformToByteArray()
      );
    }

    if (
      typeof body === 'object' &&
      body !== null &&
      Symbol.asyncIterator in body &&
      typeof (body as AsyncIterable<Uint8Array | Buffer | string>)[Symbol.asyncIterator] ===
        'function'
    ) {
      const chunks: Buffer[] = [];
      for await (const chunk of body as AsyncIterable<Uint8Array | Buffer | string>) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk));
      }
      return Buffer.concat(chunks);
    }

    throw new Error('Unsupported S3 object body type');
  }
}
