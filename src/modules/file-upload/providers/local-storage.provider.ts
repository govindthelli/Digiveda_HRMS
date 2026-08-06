import { Injectable, Logger, BadRequestException, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { promises as fs } from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import Redis from 'ioredis';
import {
  FileStorageProvider,
  UploadedFileMetadata,
  FileDeleteResult,
  FileDownloadOptions,
  StorageProvider,
  LocalStorageConfig,
  SignedFileAccessContext,
} from '../interfaces/file-upload.interface';
import {
  parseStorageProviderLocator,
  serializeStorageProviderLocator,
} from '../utils/storage-provider-locator.util';

@Injectable()
export class LocalStorageProvider implements FileStorageProvider, OnModuleDestroy {
  private readonly logger = new Logger(LocalStorageProvider.name);
  private readonly config: LocalStorageConfig;
  private readonly uploadRoot: string;
  private readonly apiPrefix: string;
  private readonly signingSecret: string;
  private readonly tokenStatePrefix: string;
  private readonly redisClient: Redis | null;
  private readonly localTokenState = new Map<string, number>();

  constructor(private readonly configService: ConfigService) {
    this.config = {
      uploadPath: this.configService.getOrThrow<string>('fileUpload.local.uploadPath'),
      publicPath: this.configService.getOrThrow<string>('fileUpload.local.publicPath'),
      baseUrl: this.configService.getOrThrow<string>('app.baseUrl'),
    };
    this.uploadRoot = path.resolve(this.config.uploadPath);
    this.apiPrefix = String(this.configService.get<string>('API_PREFIX') || 'api/v1')
      .trim()
      .replace(/^\/+|\/+$/g, '');
    this.signingSecret = String(
      this.configService.get<string>('FILE_UPLOAD_LOCAL_SIGNING_SECRET') || ''
    ).trim();
    this.tokenStatePrefix =
      this.configService.get<string>('FILE_UPLOAD_LOCAL_TOKEN_STATE_PREFIX')?.trim() ||
      'hrms:file-download-token';

    if (!this.signingSecret) {
      throw new Error('Missing FILE_UPLOAD_LOCAL_SIGNING_SECRET for local file downloads');
    }

    const redisUrl = this.configService.get<string>('REDIS_URL')?.trim();
    const redisHost = this.configService.get<string>('REDIS_HOST')?.trim();
    const redisPort = Number(this.configService.get<string>('REDIS_PORT') || 6379);
    const redisDb = Number(this.configService.get<string>('REDIS_DB') || 0);
    const redisPassword = this.configService.get<string>('REDIS_PASSWORD')?.trim();

    this.redisClient = redisUrl
      ? new Redis(redisUrl, {
          lazyConnect: true,
          enableOfflineQueue: false,
          maxRetriesPerRequest: 1,
        })
      : redisHost
        ? new Redis({
            host: redisHost,
            port: Number.isFinite(redisPort) ? redisPort : 6379,
            db: Number.isFinite(redisDb) ? redisDb : 0,
            password: redisPassword || undefined,
            lazyConnect: true,
            enableOfflineQueue: false,
            maxRetriesPerRequest: 1,
          })
        : null;

    this.redisClient?.on('error', error => {
      this.logger.error(`Signed file token state Redis error: ${error.message}`);
    });
  }

  async upload(
    file: Express.Multer.File,
    options?: { folder?: string; isPublic?: boolean }
  ): Promise<UploadedFileMetadata> {
    try {
      await this.ensureUploadDirectoryExists();
      const folder = this.normalizeFolder(options?.folder || 'general');
      const targetDir = path.resolve(this.uploadRoot, folder);
      this.assertPathWithinUploadRoot(targetDir);

      await fs.mkdir(targetDir, { recursive: true });

      const uniqueFilename = this.generateUniqueFilename(file.originalname);
      const filePath = path.join(targetDir, uniqueFilename);
      const relativePath = path.posix.join(folder, uniqueFilename);

      await fs.writeFile(filePath, file.buffer);

      const checksum = crypto.createHash('sha256').update(file.buffer).digest('hex');

      const metadata: UploadedFileMetadata = {
        id: crypto.randomUUID(),
        originalName: file.originalname,
        filename: uniqueFilename,
        mimeType: file.mimetype,
        size: file.size,
        extension: path.extname(file.originalname),
        path: this.serializePath(relativePath),
        url: options?.isPublic
          ? `${this.config.baseUrl}${this.config.publicPath}/${relativePath}`
          : relativePath,
        provider: StorageProvider.LOCAL,
        checksum,
        uploadedAt: new Date(),
        isPublic: options?.isPublic ?? true,
      };

      this.logger.log(`File uploaded successfully: ${relativePath}`);
      return metadata;
    } catch (error) {
      this.logger.error(
        'Failed to upload file to local storage',
        error instanceof Error ? error.stack : undefined
      );
      throw error;
    }
  }

  async download(filePath: string, _options?: FileDownloadOptions): Promise<Buffer> {
    try {
      const normalizedPath = this.normalizeRelativePath(this.extractRelativePath(filePath));
      const fullPath = this.resolveSafePath(normalizedPath);
      await this.assertPathExists(fullPath, normalizedPath);
      return await fs.readFile(fullPath);
    } catch (error) {
      this.logger.error(
        'Failed to download file from local storage',
        error instanceof Error ? error.stack : undefined
      );
      throw error;
    }
  }

  async delete(filePath: string): Promise<FileDeleteResult> {
    try {
      const normalizedPath = this.normalizeRelativePath(this.extractRelativePath(filePath));
      const fullPath = this.resolveSafePath(normalizedPath);
      await this.assertPathExists(fullPath, normalizedPath);
      await fs.unlink(fullPath);

      this.logger.log(`File deleted successfully: ${normalizedPath}`);
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        'Failed to delete file from local storage',
        error instanceof Error ? error.stack : undefined
      );
      if (message.includes('File not found')) {
        return {
          success: false,
          error: 'File not found',
        };
      }
      return {
        success: false,
        error: 'Unable to delete file from local storage',
      };
    }
  }

  async getSignedUrl(
    filePath: string,
    expirySeconds: number = 3600,
    access?: SignedFileAccessContext
  ): Promise<string> {
    const normalizedPath = this.normalizeRelativePath(this.extractRelativePath(filePath));
    return this.buildSignedDownloadUrl(normalizedPath, expirySeconds, access);
  }

  async exists(filePath: string): Promise<boolean> {
    try {
      const fullPath = this.resolveSafePath(
        this.normalizeRelativePath(this.extractRelativePath(filePath))
      );
      await fs.access(fullPath);
      return true;
    } catch {
      return false;
    }
  }

  async getMetadata(filePath: string): Promise<Partial<UploadedFileMetadata>> {
    try {
      const normalizedPath = this.normalizeRelativePath(this.extractRelativePath(filePath));
      const fullPath = this.resolveSafePath(normalizedPath);
      await this.assertPathExists(fullPath, normalizedPath);
      const stats = await fs.stat(fullPath);
      const filename = path.basename(normalizedPath);

      return {
        filename,
        path: this.serializePath(normalizedPath),
        size: stats.size,
        uploadedAt: stats.birthtime,
        url: normalizedPath,
        mimeType: this.getMimeTypeFromFilename(filename),
      };
    } catch (error) {
      this.logger.error(
        'Failed to get file metadata',
        error instanceof Error ? error.stack : undefined
      );
      throw error;
    }
  }

  async resolveSignedDownloadToken(
    token: string,
    access?: SignedFileAccessContext
  ): Promise<{ path: string; expiresAt: Date }> {
    const rawToken = String(token || '').trim();
    if (!rawToken) {
      throw new BadRequestException('Invalid file token');
    }

    const [payloadSegment, signatureSegment] = rawToken.split('.');
    if (!payloadSegment || !signatureSegment) {
      throw new BadRequestException('Invalid file token');
    }

    const expectedSignature = this.sign(payloadSegment);
    const providedSignature = Buffer.from(signatureSegment, 'base64url');
    const expectedBuffer = Buffer.from(expectedSignature, 'base64url');
    if (
      providedSignature.length !== expectedBuffer.length ||
      !crypto.timingSafeEqual(providedSignature, expectedBuffer)
    ) {
      throw new BadRequestException('Invalid file token');
    }

    const payload = this.parseTokenPayload(payloadSegment);
    const expiresAt = new Date(Number(payload.exp || 0));
    if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException('File token has expired');
    }

    const normalizedAccess = this.normalizeAccessContext(access);
    if (!normalizedAccess?.userId) {
      throw new BadRequestException('Signed file downloads require an authenticated user context');
    }
    if (payload.sub !== normalizedAccess.userId) {
      throw new BadRequestException('File token is not valid for this user');
    }
    if (payload.tid && payload.tid !== normalizedAccess.companyId) {
      throw new BadRequestException('File token is not valid for this tenant context');
    }
    if (payload.sid && payload.sid !== normalizedAccess.sessionId) {
      throw new BadRequestException('File token is not valid for this session');
    }
    if (!payload.jti) {
      throw new BadRequestException('Invalid file token');
    }

    await this.consumeTokenState(payload.jti, expiresAt);

    return {
      path: this.normalizeRelativePath(String(payload.path || '')),
      expiresAt,
    };
  }

  async revokeSignedDownloadToken(token: string) {
    const rawToken = String(token || '').trim();
    if (!rawToken) {
      throw new BadRequestException('Invalid file token');
    }

    const [payloadSegment] = rawToken.split('.');
    const payload = this.parseTokenPayload(payloadSegment);
    const expiresAt = new Date(Number(payload.exp || 0));
    if (!payload.jti || Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException('File token has expired');
    }

    await this.storeTokenState(payload.jti, 'revoked', expiresAt);
  }

  async onModuleDestroy() {
    if (this.redisClient) {
      await this.redisClient.quit().catch(() => undefined);
    }
  }

  private async ensureUploadDirectoryExists(): Promise<void> {
    await fs.mkdir(this.uploadRoot, { recursive: true });
  }

  private async assertPathExists(fullPath: string, normalizedPath: string) {
    try {
      await fs.access(fullPath);
    } catch {
      throw new Error(`File not found: ${normalizedPath}`);
    }
  }

  private normalizeFolder(folder: string): string {
    const normalized = folder.replace(/\\/g, '/').trim();
    if (!normalized) {
      throw new BadRequestException('Invalid upload folder');
    }

    const normalizedPath = path.posix.normalize(normalized).replace(/^\/+/, '');
    if (
      normalizedPath === '.' ||
      normalizedPath.startsWith('../') ||
      normalizedPath.includes('/../')
    ) {
      throw new BadRequestException('Invalid upload folder');
    }

    const cleanedSegments = normalizedPath
      .split('/')
      .filter(Boolean)
      .map(segment =>
        segment
          .replace(/[^a-zA-Z0-9_-]/g, '-')
          .replace(/^-+|-+$/g, '')
          .toLowerCase()
      )
      .filter(Boolean);

    if (cleanedSegments.length === 0) {
      throw new BadRequestException('Invalid upload folder');
    }

    return cleanedSegments.join('/');
  }

  private normalizeRelativePath(filePath: string): string {
    if (!filePath || typeof filePath !== 'string' || filePath.includes('\x00')) {
      throw new BadRequestException('Invalid file path');
    }

    const normalized = filePath.replace(/\\/g, '/').trim();
    const normalizedPath = path.posix.normalize(normalized).replace(/^\/+/, '');

    if (
      !normalizedPath ||
      normalizedPath === '.' ||
      normalizedPath.startsWith('../') ||
      normalizedPath.includes('/../')
    ) {
      throw new BadRequestException('Invalid file path');
    }

    return normalizedPath;
  }

  private buildSignedDownloadUrl(
    filePath: string,
    expirySeconds: number,
    access?: SignedFileAccessContext
  ) {
    const normalizedAccess = this.normalizeAccessContext(access);
    if (!normalizedAccess?.userId) {
      throw new BadRequestException(
        'Signed local file downloads require a bound authenticated user context'
      );
    }

    const expiresAt = Date.now() + Math.max(1, Math.floor(expirySeconds || 3600)) * 1000;
    const jti = crypto.randomUUID();
    const payloadSegment = Buffer.from(
      JSON.stringify({
        path: filePath,
        exp: expiresAt,
        sub: normalizedAccess.userId,
        tid: normalizedAccess.companyId,
        sid: normalizedAccess.sessionId,
        jti,
      }),
      'utf-8'
    ).toString('base64url');
    const signatureSegment = this.sign(payloadSegment);
    const token = `${payloadSegment}.${signatureSegment}`;

    return `${this.config.baseUrl}/${this.apiPrefix}/files/local/signed/${token}`;
  }

  private sign(payloadSegment: string) {
    return crypto
      .createHmac('sha256', this.signingSecret)
      .update(payloadSegment)
      .digest('base64url');
  }

  private parseTokenPayload(payloadSegment: string): {
    path?: string;
    exp?: number;
    sub?: string;
    tid?: string;
    sid?: string;
    jti?: string;
  } {
    if (!payloadSegment) {
      throw new BadRequestException('Invalid file token');
    }

    try {
      return JSON.parse(Buffer.from(payloadSegment, 'base64url').toString('utf-8')) as {
        path?: string;
        exp?: number;
        sub?: string;
        tid?: string;
        sid?: string;
        jti?: string;
      };
    } catch {
      throw new BadRequestException('Invalid file token');
    }
  }

  private normalizeAccessContext(access?: SignedFileAccessContext) {
    if (!access) {
      return undefined;
    }

    const userId = String(access.userId || '').trim();
    const companyId = String(access.companyId || '').trim() || undefined;
    const sessionId = String(access.sessionId || '').trim() || undefined;

    return {
      userId: userId || undefined,
      companyId,
      sessionId,
    };
  }

  private async consumeTokenState(jti: string, expiresAt: Date) {
    const state = await this.storeTokenState(jti, 'used', expiresAt, true);
    if (!state) {
      throw new BadRequestException('File token has already been used or was revoked');
    }
  }

  private async storeTokenState(
    jti: string,
    state: 'used' | 'revoked',
    expiresAt: Date,
    onlyIfMissing = false
  ) {
    const ttlMs = Math.max(1000, expiresAt.getTime() - Date.now());
    const key = `${this.tokenStatePrefix}:${jti}`;

    if (this.redisClient) {
      try {
        await this.ensureRedisConnected();
        if (onlyIfMissing) {
          const result = await this.redisClient.set(key, state, 'PX', ttlMs, 'NX');
          return result === 'OK';
        }

        await this.redisClient.set(key, state, 'PX', ttlMs);
        return true;
      } catch (error) {
        this.logger.error(
          `Failed to persist signed file token state in Redis: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }

    const now = Date.now();
    const existingExpiry = this.localTokenState.get(key);
    if (existingExpiry && existingExpiry > now && onlyIfMissing) {
      return false;
    }

    this.localTokenState.set(key, expiresAt.getTime());
    return true;
  }

  private async ensureRedisConnected() {
    if (!this.redisClient) {
      return;
    }

    if (this.redisClient.status === 'ready' || this.redisClient.status === 'connect') {
      return;
    }

    await this.redisClient.connect();
  }

  private resolveSafePath(relativePath: string): string {
    const fullPath = path.resolve(this.uploadRoot, relativePath);
    this.assertPathWithinUploadRoot(fullPath);
    return fullPath;
  }

  private assertPathWithinUploadRoot(fullPath: string): void {
    const rootWithSeparator = this.uploadRoot.endsWith(path.sep)
      ? this.uploadRoot
      : `${this.uploadRoot}${path.sep}`;

    if (fullPath !== this.uploadRoot && !fullPath.startsWith(rootWithSeparator)) {
      throw new BadRequestException('Invalid file path');
    }
  }

  private generateUniqueFilename(originalName: string): string {
    const timestamp = Date.now();
    const randomString = crypto.randomBytes(8).toString('hex');
    const extension = path.extname(originalName);
    const nameWithoutExt = path.basename(originalName, extension);
    const sanitizedName = nameWithoutExt.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();

    return `${sanitizedName}-${timestamp}-${randomString}${extension}`;
  }

  private getMimeTypeFromFilename(filename: string): string {
    const extension = path.extname(filename).toLowerCase();
    const mimeTypes: Record<string, string> = {
      '.pdf': 'application/pdf',
      '.txt': 'text/plain',
      '.csv': 'text/csv',
      '.doc': 'application/msword',
      '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      '.xls': 'application/vnd.ms-excel',
      '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
    };

    return mimeTypes[extension] || 'application/octet-stream';
  }

  private extractRelativePath(filePath: string): string {
    const locator = parseStorageProviderLocator(filePath);
    if (locator?.provider === StorageProvider.LOCAL) {
      return String(locator.searchParams.get('path') || '').trim();
    }

    return String(filePath || '');
  }

  private serializePath(relativePath: string): string {
    return serializeStorageProviderLocator(StorageProvider.LOCAL, { path: relativePath });
  }
}
