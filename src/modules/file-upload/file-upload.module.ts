import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { FileUploadController } from './file-upload.controller';
import { FileUploadService } from './file-upload.service';
import { AzureBlobStorageProvider } from './providers/azure-blob-storage.provider';
import { CloudinaryStorageProvider } from './providers/cloudinary-storage.provider';
import { LocalStorageProvider } from './providers/local-storage.provider';
import { S3StorageProvider } from './providers/s3-storage.provider';

/**
 * File Upload Module
 *
 * Provides file upload and management capabilities with:
 * - Multi-provider support (Local, S3, Azure Blob - extensible)
 * - File validation (type, size, security)
 * - Virus scanning integration ready
 * - Secure file naming and storage
 * - Metadata management
 * - CDN integration ready
 * - Signed URL generation for secure access
 */
@Module({
  imports: [ConfigModule],
  controllers: [FileUploadController],
  providers: [
    FileUploadService,
    LocalStorageProvider,
    CloudinaryStorageProvider,
    S3StorageProvider,
    AzureBlobStorageProvider,
  ],
  exports: [FileUploadService],
})
export class FileUploadModule {}
