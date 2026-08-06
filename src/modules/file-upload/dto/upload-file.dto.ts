import { IsBoolean, IsEnum, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { StorageProvider, FileType } from '../interfaces/file-upload.interface';

export class UploadFileDto {
  @ApiProperty({
    description: 'File to upload',
    type: 'string',
    format: 'binary',
  })
  file: Express.Multer.File;

  @ApiPropertyOptional({
    description: 'Storage provider to use',
    enum: StorageProvider,
    default: StorageProvider.CLOUDINARY,
  })
  @IsOptional()
  @IsEnum(StorageProvider)
  provider?: StorageProvider;

  @ApiPropertyOptional({
    description: 'Folder/path where file should be stored',
  })
  @IsOptional()
  @IsString()
  folder?: string;

  @ApiPropertyOptional({
    description: 'Whether file should be publicly accessible',
    default: false,
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isPublic?: boolean;

  @ApiPropertyOptional({
    description: 'Additional metadata to store with file',
    type: 'object',
    additionalProperties: true,
  })
  @IsOptional()
  metadata?: Record<string, any>;
}

export class UploadMultipleFilesDto {
  @ApiProperty({
    description: 'Files to upload',
    type: 'array',
    items: {
      type: 'string',
      format: 'binary',
    },
  })
  files: Express.Multer.File[];

  @ApiPropertyOptional({
    description: 'Storage provider to use',
    enum: StorageProvider,
    default: StorageProvider.CLOUDINARY,
  })
  @IsOptional()
  @IsEnum(StorageProvider)
  provider?: StorageProvider;

  @ApiPropertyOptional({
    description: 'Folder/path where files should be stored',
  })
  @IsOptional()
  @IsString()
  folder?: string;

  @ApiPropertyOptional({
    description: 'Whether files should be publicly accessible',
    default: false,
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isPublic?: boolean;
}

export class DeleteFileDto {
  @ApiProperty({
    description: 'Path to file to delete',
  })
  @IsNotEmpty()
  @IsString()
  path: string;

  @ApiPropertyOptional({
    description: 'Storage provider where file is stored',
    enum: StorageProvider,
  })
  @IsOptional()
  @IsEnum(StorageProvider)
  provider?: StorageProvider;
}

export class GetSignedUrlDto {
  @ApiProperty({
    description: 'Path to file',
  })
  @IsNotEmpty()
  @IsString()
  path: string;

  @ApiPropertyOptional({
    description: 'URL expiry time in seconds',
    default: 3600,
  })
  @IsOptional()
  expirySeconds?: number;

  @ApiPropertyOptional({
    description: 'Storage provider where file is stored',
    enum: StorageProvider,
  })
  @IsOptional()
  @IsEnum(StorageProvider)
  provider?: StorageProvider;
}

export class FileFilterDto {
  @ApiPropertyOptional({
    description: 'Filter by file type',
    enum: FileType,
  })
  @IsOptional()
  @IsEnum(FileType)
  fileType?: FileType;

  @ApiPropertyOptional({
    description: 'Filter by uploader user ID',
  })
  @IsOptional()
  @IsString()
  uploadedBy?: string;

  @ApiPropertyOptional({
    description: 'Filter files uploaded after this date',
  })
  @IsOptional()
  startDate?: Date;

  @ApiPropertyOptional({
    description: 'Filter files uploaded before this date',
  })
  @IsOptional()
  endDate?: Date;
}
