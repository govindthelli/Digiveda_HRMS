import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { trace } from '@opentelemetry/api';
import * as path from 'path';
import * as crypto from 'crypto';
import { promises as fs } from 'fs';
import * as os from 'os';
import { execFile, execFileSync } from 'child_process';
import {
  StorageProvider,
  FileType,
  FileUploadResult,
  UploadedFileMetadata,
  FileValidationResult,
  FileDeleteResult,
  ALLOWED_MIME_TYPES,
  FILE_SIZE_LIMITS,
  FileStorageProvider,
  SignedFileAccessContext,
} from './interfaces/file-upload.interface';
import { withActiveSpan } from '../../common/observability/tracing.util';
import { AzureBlobStorageProvider } from './providers/azure-blob-storage.provider';
import { CloudinaryStorageProvider } from './providers/cloudinary-storage.provider';
import { LocalStorageProvider } from './providers/local-storage.provider';
import { S3StorageProvider } from './providers/s3-storage.provider';
import { getStorageProviderFromLocator } from './utils/storage-provider-locator.util';

export interface VirusScanHealthSnapshot {
  enabled: boolean;
  scanner: 'clamav' | 'disabled' | 'clamav-error';
  defaultProvider: StorageProvider;
  version?: string;
  signatureVersion?: string;
  signaturesFresh?: boolean;
  signaturePublishedAt?: string;
  signatureAgeHours?: number;
  signatureMaxAgeHours?: number;
  details?: string;
}

interface ClamAvSignatureStatus {
  version: string;
  signatureVersion: string;
  publishedAt: Date;
  ageHours: number;
  maxAgeHours: number;
  isFresh: boolean;
}

const CLAMAV_MONTH_INDEX: Record<string, number> = {
  Jan: 0,
  Feb: 1,
  Mar: 2,
  Apr: 3,
  May: 4,
  Jun: 5,
  Jul: 6,
  Aug: 7,
  Sep: 8,
  Oct: 9,
  Nov: 10,
  Dec: 11,
};
const tracer = trace.getTracer('hrms-api');

@Injectable()
export class FileUploadService {
  private readonly logger = new Logger(FileUploadService.name);
  private readonly providers: Map<StorageProvider, FileStorageProvider> = new Map();

  constructor(
    private readonly configService: ConfigService,
    private readonly localStorageProvider: LocalStorageProvider,
    private readonly cloudinaryStorageProvider: CloudinaryStorageProvider,
    private readonly s3StorageProvider: S3StorageProvider,
    private readonly azureBlobStorageProvider: AzureBlobStorageProvider
  ) {
    this.initializeProviders();
  }

  private initializeProviders(): void {
    this.providers.set(StorageProvider.LOCAL, this.localStorageProvider);
    this.providers.set(StorageProvider.CLOUDINARY, this.cloudinaryStorageProvider);
    this.providers.set(StorageProvider.S3, this.s3StorageProvider);
    this.providers.set(StorageProvider.AZURE_BLOB, this.azureBlobStorageProvider);

    const defaultProvider = this.configService.getOrThrow<StorageProvider>(
      'fileUpload.defaultProvider'
    );
    const virusScanEnabled = this.configService.getOrThrow<boolean>('fileUpload.enableVirusScan');
    const nodeEnv =
      this.configService.get<string>('NODE_ENV') || process.env.NODE_ENV || 'development';

    if (nodeEnv === 'production' && defaultProvider === StorageProvider.LOCAL) {
      throw new Error(
        'Production must not use local file storage. Configure FILE_UPLOAD_PROVIDER=cloudinary, s3, or azure-blob.'
      );
    }

    if (nodeEnv === 'production' && !virusScanEnabled) {
      throw new Error('Production must enable malware scanning for all uploads.');
    }

    if (nodeEnv === 'production' && virusScanEnabled) {
      try {
        this.assertClamAvReadySync();
      } catch (error) {
        throw new Error(
          `Production malware scanning is enabled but ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }

    this.logger.log('File storage providers initialized');
  }

  async getVirusScanHealth(): Promise<VirusScanHealthSnapshot> {
    const enabled = this.configService.getOrThrow<boolean>('fileUpload.enableVirusScan');
    const defaultProvider = this.configService.getOrThrow<StorageProvider>(
      'fileUpload.defaultProvider'
    );

    if (!enabled) {
      return {
        enabled: false,
        scanner: 'disabled',
        defaultProvider,
        details: 'Virus scanning is disabled',
      };
    }

    try {
      const status = await this.readClamAvSignatureStatus();
      return {
        enabled: true,
        scanner: status.isFresh ? 'clamav' : 'clamav-error',
        defaultProvider,
        version: status.version,
        signatureVersion: status.signatureVersion,
        signaturesFresh: status.isFresh,
        signaturePublishedAt: status.publishedAt.toISOString(),
        signatureAgeHours: status.ageHours,
        signatureMaxAgeHours: status.maxAgeHours,
        details: status.isFresh ? undefined : this.buildClamAvStaleMessage(status),
      };
    } catch (error) {
      return {
        enabled: true,
        scanner: 'clamav-error',
        defaultProvider,
        signaturesFresh: false,
        signatureMaxAgeHours: this.getConfiguredClamAvSignatureMaxAgeHours(),
        details: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /**
   * Upload a single file
   */
  async uploadFile(
    file: Express.Multer.File,
    options?: {
      provider?: StorageProvider;
      folder?: string;
      isPublic?: boolean;
      uploadedBy?: string;
      allowedTypes?: FileType[];
      maxSize?: number;
    }
  ): Promise<FileUploadResult> {
    return withActiveSpan(tracer, 'file_upload.upload', async span => {
      span.setAttribute('file_upload.file_name', file?.originalname || 'unknown');
      span.setAttribute('file_upload.file_size', Number(file?.size || 0));
      span.setAttribute(
        'file_upload.provider',
        options?.provider ||
          this.configService.getOrThrow<StorageProvider>('fileUpload.defaultProvider')
      );

      const preparedFile = await this.prepareFileForValidation(file);

      try {
        const validation = this.validateFile(preparedFile, options?.allowedTypes, options?.maxSize);
        span.setAttribute('file_upload.validation_errors', validation.errors.length);
        if (!validation.isValid) {
          return {
            success: false,
            validationErrors: validation.errors,
          };
        }

        const requestedProvider = this.resolveProvider(options?.provider);

        if (this.configService.getOrThrow<boolean>('fileUpload.enableVirusScan')) {
          const scanResult = await this.scanForViruses(preparedFile);
          span.setAttribute('file_upload.scan_clean', scanResult.isClean);
          span.setAttribute('file_upload.scan_scanner', scanResult.scanner);
          if (!scanResult.isClean) {
            if (scanResult.scanner === 'clamav-error') {
              return {
                success: false,
                error:
                  scanResult.threat ||
                  'File rejected because malware scanning is unavailable at this time.',
              };
            }

            return {
              success: false,
              error: `File contains malware: ${scanResult.threat}`,
            };
          }
        }

        const uploadResult = await this.uploadWithFallback(requestedProvider, preparedFile, {
          folder: options?.folder,
          isPublic: options?.isPublic,
        });
        const metadata = uploadResult.metadata;

        if (options?.uploadedBy) {
          metadata.uploadedBy = options.uploadedBy;
        }

        span.setAttribute('file_upload.provider_used', uploadResult.usedProvider);
        if (uploadResult.fallbackFrom) {
          span.setAttribute('file_upload.provider_fallback_from', uploadResult.fallbackFrom);
        }
        span.setAttribute('file_upload.storage_path', metadata.path);
        this.logger.log(`File uploaded successfully: ${metadata.filename}`);

        return {
          success: true,
          file: metadata,
        };
      } catch (error: unknown) {
        this.logger.error(
          'Failed to upload file',
          error instanceof Error ? error.stack : String(error)
        );
        return {
          success: false,
          error: this.toPublicErrorMessage(error, 'Unable to upload file at this time.'),
        };
      } finally {
        await this.cleanupPreparedFile(preparedFile);
      }
    });
  }

  /**
   * Upload multiple files
   */
  async uploadMultipleFiles(
    files: Express.Multer.File[],
    options?: {
      provider?: StorageProvider;
      folder?: string;
      isPublic?: boolean;
      uploadedBy?: string;
    }
  ): Promise<FileUploadResult[]> {
    const results: FileUploadResult[] = [];

    for (const file of files) {
      const result = await this.uploadFile(file, options);
      results.push(result);
    }

    return results;
  }

  /**
   * Download file
   */
  async downloadFile(filePath: string, provider?: StorageProvider): Promise<Buffer> {
    try {
      return await this.resolveAndExecute(filePath, provider, 'download', storageProvider =>
        storageProvider.download(filePath)
      );
    } catch (error: unknown) {
      this.logger.error(
        'Failed to download file',
        error instanceof Error ? error.stack : String(error)
      );
      throw error;
    }
  }

  /**
   * Delete file
   */
  async deleteFile(filePath: string, provider?: StorageProvider): Promise<FileDeleteResult> {
    try {
      return await this.resolveAndExecute(filePath, provider, 'delete', storageProvider =>
        storageProvider.delete(filePath)
      );
    } catch (error: unknown) {
      this.logger.error(
        'Failed to delete file',
        error instanceof Error ? error.stack : String(error)
      );
      return {
        success: false,
        error: this.toPublicErrorMessage(error, 'Unable to delete file at this time.'),
      };
    }
  }

  /**
   * Get signed URL for file access
   */
  async getSignedUrl(
    filePath: string,
    expirySeconds: number = 3600,
    providerOrAccess?: StorageProvider | SignedFileAccessContext,
    maybeAccess?: SignedFileAccessContext
  ): Promise<string> {
    try {
      const provider =
        typeof providerOrAccess === 'string' ? this.resolveProvider(providerOrAccess) : undefined;
      const access = typeof providerOrAccess === 'string' ? maybeAccess : providerOrAccess;
      return await this.resolveAndExecute(filePath, provider, 'signed-url', storageProvider =>
        storageProvider.getSignedUrl(filePath, expirySeconds, access)
      );
    } catch (error: unknown) {
      this.logger.error(
        'Failed to generate signed URL',
        error instanceof Error ? error.stack : String(error)
      );
      throw error;
    }
  }

  /**
   * Check if file exists
   */
  async fileExists(filePath: string, provider?: StorageProvider): Promise<boolean> {
    try {
      for (const candidate of this.getOperationProviderCandidates(filePath, provider)) {
        const storageProvider = this.getStorageProvider(candidate);
        if (!storageProvider) {
          continue;
        }

        try {
          if (await storageProvider.exists(filePath)) {
            return true;
          }
        } catch (error: unknown) {
          this.logger.warn(
            `File existence probe via ${candidate} failed: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        }
      }
    } catch (error: unknown) {
      this.logger.error(
        'Failed to check file existence',
        error instanceof Error ? error.stack : String(error)
      );
      return false;
    }

    return false;
  }

  /**
   * Get file metadata
   */
  async getFileMetadata(
    filePath: string,
    provider?: StorageProvider
  ): Promise<Partial<UploadedFileMetadata>> {
    try {
      return await this.resolveAndExecute(filePath, provider, 'metadata', storageProvider =>
        storageProvider.getMetadata(filePath)
      );
    } catch (error: unknown) {
      this.logger.error(
        'Failed to get file metadata',
        error instanceof Error ? error.stack : String(error)
      );
      throw error;
    }
  }

  private async uploadWithFallback(
    requestedProvider: StorageProvider,
    file: Express.Multer.File,
    options?: { folder?: string; isPublic?: boolean }
  ): Promise<{
    metadata: UploadedFileMetadata;
    usedProvider: StorageProvider;
    fallbackFrom?: StorageProvider;
  }> {
    const primaryProvider = this.getRequiredStorageProvider(requestedProvider);

    try {
      return {
        metadata: await primaryProvider.upload(file, options),
        usedProvider: requestedProvider,
      };
    } catch (error: unknown) {
      if (!this.shouldFallbackToCloudinary(requestedProvider)) {
        throw error;
      }

      const cloudinaryProvider = this.getRequiredStorageProvider(StorageProvider.CLOUDINARY);
      this.logger.warn(
        `Upload via ${requestedProvider} failed, retrying on cloudinary: ${
          error instanceof Error ? error.message : String(error)
        }`
      );

      return {
        metadata: await cloudinaryProvider.upload(file, options),
        usedProvider: StorageProvider.CLOUDINARY,
        fallbackFrom: requestedProvider,
      };
    }
  }

  private async resolveAndExecute<T>(
    filePath: string,
    provider: StorageProvider | undefined,
    operation: string,
    handler: (storageProvider: FileStorageProvider, resolvedProvider: StorageProvider) => Promise<T>
  ): Promise<T> {
    let lastError: unknown;

    for (const candidate of this.getOperationProviderCandidates(filePath, provider)) {
      const storageProvider = this.getStorageProvider(candidate);
      if (!storageProvider) {
        lastError = new BadRequestException(`Storage provider not supported: ${candidate}`);
        continue;
      }

      try {
        const exists = await storageProvider.exists(filePath);
        if (!exists) {
          continue;
        }
      } catch (error: unknown) {
        lastError = error;
        this.logger.warn(
          `${operation} provider probe failed via ${candidate}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        continue;
      }

      try {
        return await handler(storageProvider, candidate);
      } catch (error: unknown) {
        lastError = error;
        this.logger.warn(
          `${operation} via ${candidate} failed: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }

    throw lastError || new Error('File not found');
  }

  private getOperationProviderCandidates(
    filePath: string,
    provider?: StorageProvider
  ): StorageProvider[] {
    const providerFromLocator = getStorageProviderFromLocator(filePath);
    if (providerFromLocator) {
      return [providerFromLocator];
    }

    if (provider) {
      const explicitProvider = this.resolveProvider(provider);
      return this.dedupeProviders([
        explicitProvider,
        ...(this.shouldFallbackToCloudinary(explicitProvider) ? [StorageProvider.CLOUDINARY] : []),
      ]);
    }

    const defaultProvider = this.resolveProvider();
    return this.dedupeProviders([
      defaultProvider,
      ...(defaultProvider !== StorageProvider.CLOUDINARY ? [StorageProvider.CLOUDINARY] : []),
      StorageProvider.S3,
      StorageProvider.AZURE_BLOB,
      StorageProvider.LOCAL,
    ]);
  }

  private dedupeProviders(providers: StorageProvider[]): StorageProvider[] {
    return Array.from(new Set(providers));
  }

  private shouldFallbackToCloudinary(provider: StorageProvider): boolean {
    return provider === StorageProvider.S3 || provider === StorageProvider.AZURE_BLOB;
  }

  private getStorageProvider(provider: StorageProvider): FileStorageProvider | undefined {
    return this.providers.get(provider);
  }

  private getRequiredStorageProvider(provider: StorageProvider): FileStorageProvider {
    const storageProvider = this.getStorageProvider(provider);
    if (!storageProvider) {
      throw new BadRequestException(`Storage provider not supported: ${provider}`);
    }

    return storageProvider;
  }

  private async prepareFileForValidation(file: Express.Multer.File): Promise<Express.Multer.File> {
    if (file?.buffer && file.buffer.length > 0) {
      return file;
    }

    if (file?.path) {
      file.buffer = await fs.readFile(file.path);
      if (!file.size) {
        file.size = file.buffer.length;
      }
    }

    return file;
  }

  private async cleanupPreparedFile(file: Express.Multer.File): Promise<void> {
    const tempPath = typeof file?.path === 'string' ? file.path : '';
    if (!tempPath || !tempPath.startsWith(os.tmpdir())) {
      return;
    }

    await fs.unlink(tempPath).catch(() => undefined);
  }

  /**
   * Validate file
   */
  private validateFile(
    file: Express.Multer.File,
    allowedTypes?: FileType[],
    maxSize?: number
  ): FileValidationResult {
    const errors: string[] = [];

    if (!file) {
      errors.push('No file provided');
      return { isValid: false, errors };
    }

    const sizeLimit = maxSize || FILE_SIZE_LIMITS.DEFAULT;
    if (file.size > sizeLimit) {
      errors.push(`File size exceeds limit. Maximum allowed: ${this.formatBytes(sizeLimit)}`);
    }

    const extension = path.extname(file.originalname).toLowerCase();
    if (!extension) {
      errors.push('File must have an extension');
    }

    const dangerousExtensions = ['.exe', '.bat', '.cmd', '.sh', '.ps1', '.msi', '.com', '.scr'];
    if (dangerousExtensions.includes(extension)) {
      errors.push('File extension not allowed for security reasons');
    }

    if (!this.isValidFilename(file.originalname)) {
      errors.push('Invalid filename. Filename contains illegal characters');
    }

    const detectedMimeType = this.detectMimeType(file);
    if (this.isDangerousBinarySignature(file)) {
      errors.push('Executable or script file content is not allowed');
    }

    if (allowedTypes && allowedTypes.length > 0) {
      const allowedMimeTypes = this.getAllowedMimeTypes(allowedTypes);
      const effectiveMimeType = detectedMimeType || file.mimetype;
      if (!allowedMimeTypes.includes(effectiveMimeType)) {
        errors.push(`File type not allowed. Allowed types: ${allowedTypes.join(', ')}`);
      }
    }

    if (detectedMimeType && file.mimetype && detectedMimeType !== file.mimetype) {
      const compatibleOfficeZip =
        detectedMimeType === 'application/zip' &&
        [
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        ].includes(file.mimetype);
      if (!compatibleOfficeZip) {
        errors.push('Declared MIME type does not match the uploaded file content');
      }
    }

    return {
      isValid: errors.length === 0,
      errors,
    };
  }

  private detectMimeType(file: Express.Multer.File): string | undefined {
    const buffer = file.buffer;
    if (!buffer || buffer.length < 4) {
      return undefined;
    }

    const ascii = buffer.subarray(0, 32).toString('ascii');
    const extension = path.extname(file.originalname || '').toLowerCase();

    if (buffer.subarray(0, 4).toString('ascii') === '%PDF') return 'application/pdf';
    if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47)
      return 'image/png';
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
    if (ascii.startsWith('GIF8')) return 'image/gif';
    if (ascii.startsWith('RIFF') && buffer.subarray(8, 12).toString('ascii') === 'WEBP')
      return 'image/webp';
    if (ascii.startsWith('RIFF') && buffer.subarray(8, 12).toString('ascii') === 'WAVE')
      return 'audio/wav';
    if (ascii.startsWith('ID3')) return 'audio/mpeg';
    if (ascii.startsWith('OggS')) return 'audio/ogg';
    if (buffer[0] === 0x1f && buffer[1] === 0x8b) return 'application/gzip';
    if (ascii.startsWith('Rar!')) return 'application/x-rar-compressed';
    if (buffer[0] === 0x37 && buffer[1] === 0x7a && buffer[2] === 0xbc && buffer[3] === 0xaf)
      return 'application/x-7z-compressed';
    if (buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) {
      if (extension === '.docx')
        return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      if (extension === '.xlsx')
        return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      if (extension === '.pptx')
        return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
      return 'application/zip';
    }

    if (this.looksLikeUtf8Text(buffer)) {
      if (extension === '.csv') return 'text/csv';
      if (extension === '.txt') return 'text/plain';
    }

    return undefined;
  }

  private isDangerousBinarySignature(file: Express.Multer.File): boolean {
    const buffer = file.buffer;
    if (!buffer || buffer.length < 4) {
      return false;
    }

    const ascii = buffer.subarray(0, 8).toString('ascii');
    return (
      ascii.startsWith('MZ') ||
      ascii.startsWith('#!') ||
      (buffer[0] === 0x7f && ascii.slice(1, 4) === 'ELF')
    );
  }

  private looksLikeUtf8Text(buffer: Buffer): boolean {
    const sample = buffer.subarray(0, Math.min(buffer.length, 512)).toString('utf8');
    return !sample.includes('\0');
  }

  private toPublicErrorMessage(error: unknown, fallback: string): string {
    if (error instanceof BadRequestException) {
      return error.message;
    }

    if (error instanceof Error) {
      const normalized = error.message.trim().toLowerCase();
      if (normalized.includes('not found')) {
        return 'File not found';
      }
      if (normalized.includes('virus') || normalized.includes('malware')) {
        return 'File rejected by malware scanning';
      }
    }

    return fallback;
  }

  /**
   * Get allowed MIME types for file types
   */
  private getAllowedMimeTypes(fileTypes: FileType[]): string[] {
    const mimeTypes: string[] = [];

    for (const type of fileTypes) {
      switch (type) {
        case FileType.IMAGE:
          mimeTypes.push(...ALLOWED_MIME_TYPES.IMAGE);
          break;
        case FileType.PDF:
          mimeTypes.push(...ALLOWED_MIME_TYPES.PDF);
          break;
        case FileType.DOCUMENT:
          mimeTypes.push(...ALLOWED_MIME_TYPES.DOCUMENT);
          break;
        case FileType.VIDEO:
          mimeTypes.push(...ALLOWED_MIME_TYPES.VIDEO);
          break;
        case FileType.AUDIO:
          mimeTypes.push(...ALLOWED_MIME_TYPES.AUDIO);
          break;
        case FileType.ARCHIVE:
          mimeTypes.push(...ALLOWED_MIME_TYPES.ARCHIVE);
          break;
      }
    }

    return mimeTypes;
  }

  /**
   * Validate filename
   */
  private isValidFilename(filename: string): boolean {
    // Check for null bytes
    if (filename.includes('\0')) {
      return false;
    }

    // Check for path traversal
    if (filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
      return false;
    }

    return true;
  }

  /**
   * Scan file for viruses using ClamAV (via clamscan CLI) or skip if not available.
   * Set FILE_UPLOAD_ENABLE_VIRUS_SCAN=true and ensure ClamAV is installed for production use.
   */
  private async scanForViruses(file: Express.Multer.File): Promise<{
    isClean: boolean;
    threat?: string;
    scanDate: Date;
    scanner: string;
  }> {
    return withActiveSpan(tracer, 'file_upload.scan', async span => {
      span.setAttribute('file_upload.file_name', file?.originalname || 'unknown');

      const scanEnabled = this.configService.getOrThrow<boolean>('fileUpload.enableVirusScan');

      if (!scanEnabled) {
        this.logger.warn(
          `Virus scanning disabled for file: ${file.originalname}. Set FILE_UPLOAD_ENABLE_VIRUS_SCAN=true in production.`
        );
        span.setAttribute('file_upload.scan_enabled', false);
        return {
          isClean: true,
          scanDate: new Date(),
          scanner: 'disabled',
        };
      }

      span.setAttribute('file_upload.scan_enabled', true);
      this.logger.log(`Virus scanning file: ${file.originalname}`);

      const scanDate = new Date();
      try {
        await this.assertClamAvReady();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(`Virus scan unavailable: ${message}`);
        span.setAttribute('file_upload.scan_ready', false);
        return {
          isClean: false,
          threat: this.buildScanUnavailableMessage(message),
          scanDate,
          scanner: 'clamav-error',
        };
      }

      let tempPath = file.path;
      let createdTempFile = false;

      try {
        if (!tempPath) {
          const extension = path.extname(file.originalname || '') || '.bin';
          tempPath = path.join(os.tmpdir(), `hrms-av-${crypto.randomUUID()}${extension}`);
          await fs.writeFile(tempPath, file.buffer);
          createdTempFile = true;
        }

        const scanTimeoutMs = this.getScanTimeoutMs();
        const { stdout, stderr } = await new Promise<{ stdout: string; stderr: string }>(
          (resolve, reject) => {
            execFile(
              'clamscan',
              ['--no-summary', tempPath],
              {
                timeout: scanTimeoutMs,
                encoding: 'utf-8',
              },
              (error, stdout, stderr) => {
                if (error) {
                  const enrichedError = error as Error & { stdout?: string; stderr?: string };
                  enrichedError.stdout = String(stdout || '');
                  enrichedError.stderr = String(stderr || '');
                  reject(enrichedError);
                  return;
                }

                resolve({
                  stdout: String(stdout || ''),
                  stderr: String(stderr || ''),
                });
              }
            );
          }
        );
        const output = [stdout, stderr].filter(Boolean).join('\n');

        const isClean = !output.includes('FOUND');
        span.setAttribute('file_upload.scan_clean', isClean);
        return {
          isClean,
          threat: isClean ? undefined : this.extractThreatFromScanOutput(output),
          scanDate,
          scanner: 'clamav',
        };
      } catch (error: unknown) {
        const output = this.extractScanErrorOutput(error);

        if (output.includes('FOUND')) {
          span.setAttribute('file_upload.scan_clean', false);
          return {
            isClean: false,
            threat: this.extractThreatFromScanOutput(output) || 'Malware detected',
            scanDate,
            scanner: 'clamav',
          };
        }

        this.logger.error(`Virus scan failed: ${output}`);
        span.setAttribute('file_upload.scan_clean', false);
        return {
          isClean: false,
          threat: this.buildScanUnavailableMessage('ClamAV scan command failed'),
          scanDate,
          scanner: 'clamav-error',
        };
      } finally {
        if (createdTempFile && tempPath) {
          try {
            await fs.unlink(tempPath);
          } catch (cleanupError) {
            this.logger.warn(
              `Failed to cleanup temporary scan file: ${(cleanupError as Error).message}`
            );
          }
        }
      }
    });
  }

  private getScanTimeoutMs(): number {
    return (
      Math.max(
        1_000,
        Number(this.configService.get<string>('FILE_UPLOAD_SCAN_TIMEOUT_MS') || 30_000)
      ) || 30_000
    );
  }

  private getConfiguredClamAvSignatureMaxAgeHours(): number | undefined {
    const value = this.configService.get<number | undefined>(
      'fileUpload.clamav.signatureMaxAgeHours'
    );
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
  }

  private getRequiredClamAvSignatureMaxAgeHours(): number {
    const maxAgeHours = this.getConfiguredClamAvSignatureMaxAgeHours();
    if (!maxAgeHours) {
      throw new Error(
        'FILE_UPLOAD_CLAMAV_SIGNATURE_MAX_AGE_HOURS must be configured when malware scanning is enabled.'
      );
    }

    return maxAgeHours;
  }

  private buildScanUnavailableMessage(reason: string): string {
    return `File rejected because malware scanning is unavailable: ${reason}`;
  }

  private buildClamAvStaleMessage(status: ClamAvSignatureStatus): string {
    return `ClamAV signatures are stale: ${status.ageHours.toFixed(
      2
    )}h old (max ${status.maxAgeHours.toFixed(2)}h; published ${status.publishedAt.toISOString()})`;
  }

  private assertClamAvReadySync(): ClamAvSignatureStatus {
    const status = this.readClamAvSignatureStatusSync();
    if (!status.isFresh) {
      throw new Error(this.buildClamAvStaleMessage(status));
    }

    return status;
  }

  private async assertClamAvReady(): Promise<ClamAvSignatureStatus> {
    const status = await this.readClamAvSignatureStatus();
    if (!status.isFresh) {
      throw new Error(this.buildClamAvStaleMessage(status));
    }

    return status;
  }

  private readClamAvSignatureStatusSync(): ClamAvSignatureStatus {
    try {
      const versionLine = this.extractFirstClamAvOutputLine(
        String(execFileSync('clamscan', ['--version'], { encoding: 'utf-8' }) || '')
      );

      if (!versionLine) {
        throw new Error('clamscan returned an empty version response');
      }

      return this.parseClamAvVersionLine(versionLine);
    } catch (error) {
      throw this.normalizeClamAvVersionError(error);
    }
  }

  private async readClamAvSignatureStatus(): Promise<ClamAvSignatureStatus> {
    const versionLine = await this.readClamAvVersion();
    return this.parseClamAvVersionLine(versionLine);
  }

  private parseClamAvVersionLine(versionLine: string): ClamAvSignatureStatus {
    const versionSegments = versionLine.split('/');
    if (versionSegments.length < 3) {
      throw new Error(
        `Unable to determine ClamAV signature freshness from version output: ${versionLine}`
      );
    }

    const signatureVersion = versionSegments[1]?.trim();
    if (!signatureVersion) {
      throw new Error(
        `Unable to determine ClamAV signature version from version output: ${versionLine}`
      );
    }

    const publishedAt = this.parseClamAvPublishedAt(
      versionSegments.slice(2).join('/').trim(),
      versionLine
    );
    const maxAgeHours = this.getRequiredClamAvSignatureMaxAgeHours();
    const ageHours = Math.max(0, (Date.now() - publishedAt.getTime()) / 3_600_000);

    return {
      version: versionLine,
      signatureVersion,
      publishedAt,
      ageHours,
      maxAgeHours,
      isFresh: ageHours <= maxAgeHours,
    };
  }

  private parseClamAvPublishedAt(publishedAtRaw: string, versionLine: string): Date {
    const match =
      /^(?:[A-Za-z]{3}\s+)?([A-Za-z]{3})\s+(\d{1,2})\s+(\d{2}):(\d{2}):(\d{2})\s+(\d{4})$/.exec(
        publishedAtRaw
      );

    if (!match) {
      throw new Error(
        `Unable to parse ClamAV signature publish date from version output: ${versionLine}`
      );
    }

    const [, monthToken, dayToken, hourToken, minuteToken, secondToken, yearToken] = match;
    const monthIndex = CLAMAV_MONTH_INDEX[monthToken];
    if (monthIndex === undefined) {
      throw new Error(`Unable to parse ClamAV signature month from version output: ${versionLine}`);
    }

    const publishedAt = new Date(
      Date.UTC(
        Number(yearToken),
        monthIndex,
        Number(dayToken),
        Number(hourToken),
        Number(minuteToken),
        Number(secondToken)
      )
    );

    if (Number.isNaN(publishedAt.getTime())) {
      throw new Error(
        `Unable to parse ClamAV signature publish timestamp from version output: ${versionLine}`
      );
    }

    return publishedAt;
  }

  private extractFirstClamAvOutputLine(output: string): string | undefined {
    return output
      .split(/\r?\n/)
      .map(line => line.trim())
      .find(Boolean);
  }

  private normalizeClamAvVersionError(error: unknown): Error {
    const output = this.extractScanErrorOutput(error).trim();
    const normalized = output.toLowerCase();

    if (normalized.includes('enoent') || normalized.includes('not found')) {
      return new Error('clamscan is not available in the runtime image.');
    }
    if (output) {
      return new Error(output);
    }

    return new Error('Unable to determine ClamAV signature freshness.');
  }

  private extractThreatFromScanOutput(output: string): string | undefined {
    const foundLine = output
      .split(/\r?\n/)
      .map(line => line.trim())
      .find(line => line.endsWith('FOUND') || line.includes(' FOUND'));

    if (!foundLine) {
      return undefined;
    }

    const withoutFoundSuffix = foundLine.replace(/(?:\s+)?FOUND\s*$/, '');
    const parts = withoutFoundSuffix.split(':');
    return (parts[parts.length - 1] || '').trim() || undefined;
  }

  private extractScanErrorOutput(error: unknown): string {
    if (!error || typeof error !== 'object') {
      return String(error);
    }

    const maybeError = error as Error & { stdout?: string | Buffer; stderr?: string | Buffer };
    const stdout =
      typeof maybeError.stdout === 'string'
        ? maybeError.stdout
        : maybeError.stdout?.toString('utf-8') || '';
    const stderr =
      typeof maybeError.stderr === 'string'
        ? maybeError.stderr
        : maybeError.stderr?.toString('utf-8') || '';

    return [stdout, stderr, maybeError.message].filter(Boolean).join('\n');
  }

  private async readClamAvVersion(): Promise<string> {
    try {
      const { stdout, stderr } = await new Promise<{ stdout: string; stderr: string }>(
        (resolve, reject) => {
          execFile(
            'clamscan',
            ['--version'],
            {
              timeout: this.getScanTimeoutMs(),
              encoding: 'utf-8',
            },
            (error, stdout, stderr) => {
              if (error) {
                const enrichedError = error as Error & { stdout?: string; stderr?: string };
                enrichedError.stdout = String(stdout || '');
                enrichedError.stderr = String(stderr || '');
                reject(enrichedError);
                return;
              }

              resolve({
                stdout: String(stdout || ''),
                stderr: String(stderr || ''),
              });
            }
          );
        }
      );

      const versionLine = this.extractFirstClamAvOutputLine([stdout, stderr].join('\n'));
      if (!versionLine) {
        throw new Error('clamscan returned an empty version response');
      }

      return versionLine;
    } catch (error) {
      throw this.normalizeClamAvVersionError(error);
    }
  }

  /**
   * Format bytes to human readable
   */
  private formatBytes(bytes: number): string {
    if (bytes === 0) return '0 Bytes';

    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));

    return Math.round((bytes / Math.pow(k, i)) * 100) / 100 + ' ' + sizes[i];
  }

  /**
   * Generate secure filename
   */
  generateSecureFilename(originalName: string): string {
    const timestamp = Date.now();
    const randomString = crypto.randomBytes(8).toString('hex');
    const extension = path.extname(originalName);
    const nameWithoutExt = path.basename(originalName, extension);
    const sanitizedName = nameWithoutExt
      .replace(/[^a-zA-Z0-9]/g, '-')
      .toLowerCase()
      .substring(0, 50);

    return `${sanitizedName}-${timestamp}-${randomString}${extension}`;
  }

  /**
   * Get file type from MIME type
   */
  getFileTypeFromMimeType(mimeType: string): FileType {
    if (ALLOWED_MIME_TYPES.IMAGE.includes(mimeType)) return FileType.IMAGE;
    if (ALLOWED_MIME_TYPES.PDF.includes(mimeType)) return FileType.PDF;
    if (ALLOWED_MIME_TYPES.DOCUMENT.includes(mimeType)) return FileType.DOCUMENT;
    if (ALLOWED_MIME_TYPES.VIDEO.includes(mimeType)) return FileType.VIDEO;
    if (ALLOWED_MIME_TYPES.AUDIO.includes(mimeType)) return FileType.AUDIO;
    if (ALLOWED_MIME_TYPES.ARCHIVE.includes(mimeType)) return FileType.ARCHIVE;
    return FileType.OTHER;
  }

  private resolveProvider(provider?: StorageProvider) {
    const resolved =
      provider || this.configService.getOrThrow<StorageProvider>('fileUpload.defaultProvider');
    if (!Object.values(StorageProvider).includes(resolved)) {
      throw new BadRequestException(`Storage provider not supported: ${resolved}`);
    }

    return resolved;
  }
}
