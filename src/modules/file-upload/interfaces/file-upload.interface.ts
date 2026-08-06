/**
 * File Upload Interfaces
 *
 * Defines types and interfaces for file upload functionality
 */

export enum StorageProvider {
  LOCAL = 'local',
  CLOUDINARY = 'cloudinary',
  S3 = 's3',
  AZURE_BLOB = 'azure-blob',
}

export enum FileType {
  IMAGE = 'image',
  PDF = 'pdf',
  DOCUMENT = 'document',
  SPREADSHEET = 'spreadsheet',
  VIDEO = 'video',
  AUDIO = 'audio',
  ARCHIVE = 'archive',
  OTHER = 'other',
}

export interface FileUploadConfig {
  provider: StorageProvider;
  maxFileSize: number; // in bytes
  allowedMimeTypes: string[];
  allowedExtensions: string[];
  generateUniqueFilename: boolean;
  preserveOriginalFilename: boolean;
  enableVirusScan: boolean;
  enableCompression: boolean;
  cdnEnabled: boolean;
  cdnUrl?: string;
}

export interface LocalStorageConfig {
  uploadPath: string;
  publicPath: string;
  baseUrl: string;
}

export interface S3Config {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  bucket: string;
  endpoint?: string;
  forcePathStyle?: boolean;
}

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  secure?: boolean;
}

export interface AzureBlobConfig {
  connectionString: string;
  containerName: string;
  accountUrl?: string;
  accountName?: string;
  accountKey?: string;
}

export interface UploadedFileMetadata {
  id: string;
  originalName: string;
  filename: string;
  mimeType: string;
  size: number;
  extension: string;
  path: string;
  url: string;
  cdnUrl?: string;
  provider: StorageProvider;
  bucket?: string;
  container?: string;
  checksum?: string;
  uploadedBy?: string;
  uploadedAt: Date;
  isPublic: boolean;
  metadata?: Record<string, any>;
}

export interface FileValidationResult {
  isValid: boolean;
  errors: string[];
  warnings?: string[];
}

export interface VirusScanResult {
  isClean: boolean;
  threat?: string;
  scanDate: Date;
  scanner: string;
}

export interface FileUploadResult {
  success: boolean;
  file?: UploadedFileMetadata;
  error?: string;
  validationErrors?: string[];
}

export interface FileDeleteResult {
  success: boolean;
  error?: string;
}

export interface FileDownloadOptions {
  inline?: boolean;
  filename?: string;
  expirySeconds?: number;
}

export interface SignedFileAccessContext {
  userId: string;
  companyId?: string;
  sessionId?: string;
}

export interface SignedUrlResult {
  url: string;
  expiresAt: Date;
}

export interface MultipartUploadInit {
  uploadId: string;
  key: string;
}

export interface UploadPart {
  partNumber: number;
  etag: string;
}

export interface MultipartUploadComplete {
  location: string;
  key: string;
}

export interface ImageTransformOptions {
  width?: number;
  height?: number;
  fit?: 'cover' | 'contain' | 'fill' | 'inside' | 'outside';
  format?: 'jpeg' | 'png' | 'webp' | 'avif';
  quality?: number;
  rotate?: number;
  grayscale?: boolean;
  blur?: number;
}

export interface FileStorageProvider {
  upload(file: Express.Multer.File, options?: any): Promise<UploadedFileMetadata>;
  download(path: string, options?: FileDownloadOptions): Promise<Buffer>;
  delete(path: string): Promise<FileDeleteResult>;
  getSignedUrl(
    path: string,
    expirySeconds?: number,
    access?: SignedFileAccessContext
  ): Promise<string>;
  exists(path: string): Promise<boolean>;
  getMetadata(path: string): Promise<Partial<UploadedFileMetadata>>;
}

export const ALLOWED_MIME_TYPES = {
  IMAGE: ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml'],
  PDF: ['application/pdf'],
  DOCUMENT: [
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'text/plain',
    'text/csv',
  ],
  VIDEO: ['video/mp4', 'video/mpeg', 'video/quicktime', 'video/x-msvideo', 'video/x-ms-wmv'],
  AUDIO: ['audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/webm'],
  ARCHIVE: [
    'application/zip',
    'application/x-zip-compressed',
    'application/x-rar-compressed',
    'application/x-7z-compressed',
    'application/x-tar',
    'application/gzip',
  ],
};

export const FILE_SIZE_LIMITS = {
  IMAGE: 5 * 1024 * 1024, // 5MB
  PDF: 10 * 1024 * 1024, // 10MB
  DOCUMENT: 10 * 1024 * 1024, // 10MB
  VIDEO: 100 * 1024 * 1024, // 100MB
  AUDIO: 20 * 1024 * 1024, // 20MB
  ARCHIVE: 50 * 1024 * 1024, // 50MB
  DEFAULT: 10 * 1024 * 1024, // 10MB
};
