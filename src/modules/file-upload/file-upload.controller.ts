import {
  Controller,
  Post,
  Body,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
  BadRequestException,
  UseGuards,
  Get,
  Param,
  Query,
  Res,
  Req,
  StreamableFile,
  ForbiddenException,
  Delete,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiConsumes,
  ApiBody,
  ApiParam,
  ApiQuery,
} from '@nestjs/swagger';
import { Response } from 'express';
import { AllowAnyAuthenticated } from '../../common/decorators';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import {
  AuthenticatedRequest,
  AuthenticatedUser,
} from '../../common/interfaces/authenticated-request.interface';
import { FileUploadService } from './file-upload.service';
import { UploadFileDto, UploadMultipleFilesDto } from './dto/upload-file.dto';
import { ALLOWED_MIME_TYPES, FileType, StorageProvider } from './interfaces/file-upload.interface';
import { LocalStorageProvider } from './providers/local-storage.provider';
import {
  createUploadInterceptorOptions,
  DEFAULT_UPLOAD_MAX_FILE_SIZE,
  DOCUMENT_UPLOAD_MAX_FILE_SIZE,
  IMAGE_UPLOAD_MAX_FILE_SIZE,
  LEARNING_CONTENT_UPLOAD_MAX_FILE_SIZE,
  MAX_MULTI_FILE_UPLOAD_COUNT,
} from './file-upload.interceptor-options';

@ApiTags('File Upload')
@ApiBearerAuth('JWT-auth')
@Controller('files')
export class FileUploadController {
  constructor(
    private readonly fileUploadService: FileUploadService,
    private readonly localStorageProvider: LocalStorageProvider
  ) {}

  @Post('upload')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @UseInterceptors(FileInterceptor('file', createUploadInterceptorOptions()))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload a single file' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
        },
        provider: {
          type: 'string',
          enum: Object.values(StorageProvider),
        },
        folder: {
          type: 'string',
        },
        isPublic: {
          type: 'boolean',
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'File uploaded successfully' })
  @ApiResponse({ status: 400, description: 'Invalid file or validation error' })
  async uploadFile(@UploadedFile() file: Express.Multer.File, @Body() uploadDto: UploadFileDto) {
    if (!file) {
      throw new BadRequestException('No file provided');
    }

    return this.fileUploadService.uploadFile(file, {
      provider: uploadDto.provider,
      folder: uploadDto.folder,
      isPublic: uploadDto.isPublic,
      maxSize: DEFAULT_UPLOAD_MAX_FILE_SIZE,
    });
  }

  @Post('upload/multiple')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @UseInterceptors(
    FilesInterceptor(
      'files',
      MAX_MULTI_FILE_UPLOAD_COUNT,
      createUploadInterceptorOptions({
        maxFileSize: DEFAULT_UPLOAD_MAX_FILE_SIZE,
        maxFiles: MAX_MULTI_FILE_UPLOAD_COUNT,
      })
    )
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload multiple files (max 10)' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        files: {
          type: 'array',
          items: {
            type: 'string',
            format: 'binary',
          },
        },
        provider: {
          type: 'string',
          enum: Object.values(StorageProvider),
        },
        folder: {
          type: 'string',
        },
        isPublic: {
          type: 'boolean',
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Files uploaded successfully' })
  @ApiResponse({ status: 400, description: 'Invalid files or validation error' })
  async uploadMultipleFiles(
    @UploadedFiles() files: Express.Multer.File[],
    @Body() uploadDto: UploadMultipleFilesDto
  ) {
    if (!files || files.length === 0) {
      throw new BadRequestException('No files provided');
    }

    return this.fileUploadService.uploadMultipleFiles(files, {
      provider: uploadDto.provider,
      folder: uploadDto.folder,
      isPublic: uploadDto.isPublic,
    });
  }

  @Get('local/signed/:token')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Download a local-storage private file using a signed token' })
  @ApiParam({ name: 'token', description: 'Signed download token' })
  @ApiResponse({ status: 200, description: 'File streamed successfully' })
  async downloadLocalSignedFile(
    @Param('token') token: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response
  ) {
    const { path } = await this.localStorageProvider.resolveSignedDownloadToken(
      token,
      this.buildSignedDownloadAccess(user, request)
    );
    const [metadata, fileBuffer] = await Promise.all([
      this.fileUploadService.getFileMetadata(path, StorageProvider.LOCAL),
      this.fileUploadService.downloadFile(path, StorageProvider.LOCAL),
    ]);

    const filename = String(metadata.filename || path.split('/').pop() || 'download');
    const mimeType = String(metadata.mimeType || 'application/octet-stream');

    response.set({
      'Content-Type': mimeType,
      'Content-Length': String(fileBuffer.length),
      'Content-Disposition': `attachment; filename="${filename.replace(/"/g, '')}"`,
      'Cache-Control': 'private, no-store',
    });

    return new StreamableFile(fileBuffer);
  }

  @Get(':provider/download')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Raw path download endpoint is intentionally disabled' })
  @ApiParam({ name: 'provider', enum: Object.values(StorageProvider) })
  @ApiQuery({ name: 'path', required: true })
  async downloadFile(
    @Param('provider') _provider: StorageProvider,
    @Query('path') _path: string,
    @Res({ passthrough: true }) _response: Response
  ) {
    throw new ForbiddenException('Use signed download URLs instead of raw file paths');
  }

  @Delete()
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Raw path delete endpoint is intentionally disabled' })
  async deleteFile(@Body() _body: { path?: string; provider?: StorageProvider }) {
    throw new ForbiddenException('Use domain services for file deletion');
  }

  @Post('signed-url')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Raw path signed-url endpoint is intentionally disabled' })
  async getSignedUrl(@Body() _body: { path?: string; provider?: StorageProvider }) {
    throw new ForbiddenException('Signed URLs can only be issued by domain services');
  }

  @Get(':provider/exists')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Raw path existence endpoint is intentionally disabled' })
  @ApiParam({ name: 'provider', enum: Object.values(StorageProvider) })
  @ApiQuery({ name: 'path', required: true })
  async checkFileExists(
    @Param('provider') _provider: StorageProvider,
    @Query('path') _path: string
  ) {
    throw new ForbiddenException('Raw file path probing is not allowed');
  }

  @Get(':provider/metadata')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Raw path metadata endpoint is intentionally disabled' })
  @ApiParam({ name: 'provider', enum: Object.values(StorageProvider) })
  @ApiQuery({ name: 'path', required: true })
  async getFileMetadata(
    @Param('provider') _provider: StorageProvider,
    @Query('path') _path: string
  ) {
    throw new ForbiddenException('Raw file metadata access is not allowed');
  }

  @Post('upload/image')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @UseInterceptors(
    FileInterceptor(
      'file',
      createUploadInterceptorOptions({
        allowedMimeTypes: ALLOWED_MIME_TYPES.IMAGE,
        maxFileSize: IMAGE_UPLOAD_MAX_FILE_SIZE,
      })
    )
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload an image file (validated)' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
        },
        folder: {
          type: 'string',
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Image uploaded successfully' })
  @ApiResponse({ status: 400, description: 'Invalid image file' })
  async uploadImage(@UploadedFile() file: Express.Multer.File, @Body('folder') folder?: string) {
    if (!file) {
      throw new BadRequestException('No file provided');
    }

    return this.fileUploadService.uploadFile(file, {
      folder: folder || 'images',
      isPublic: true,
      allowedTypes: [FileType.IMAGE],
      maxSize: IMAGE_UPLOAD_MAX_FILE_SIZE,
    });
  }

  @Post('upload/document')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @UseInterceptors(
    FileInterceptor(
      'file',
      createUploadInterceptorOptions({
        allowedMimeTypes: Array.from(
          new Set([...ALLOWED_MIME_TYPES.DOCUMENT, ...ALLOWED_MIME_TYPES.PDF])
        ),
        maxFileSize: DOCUMENT_UPLOAD_MAX_FILE_SIZE,
      })
    )
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload a document file (validated)' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
        },
        folder: {
          type: 'string',
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Document uploaded successfully' })
  @ApiResponse({ status: 400, description: 'Invalid document file' })
  async uploadDocument(@UploadedFile() file: Express.Multer.File, @Body('folder') folder?: string) {
    if (!file) {
      throw new BadRequestException('No file provided');
    }

    return this.fileUploadService.uploadFile(file, {
      folder: folder || 'documents',
      isPublic: false,
      allowedTypes: [FileType.DOCUMENT, FileType.PDF],
      maxSize: DOCUMENT_UPLOAD_MAX_FILE_SIZE,
    });
  }

  @Post('upload/learning-content')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @UseInterceptors(
    FileInterceptor(
      'file',
      createUploadInterceptorOptions({
        allowedMimeTypes: Array.from(
          new Set([
            ...ALLOWED_MIME_TYPES.PDF,
            ...ALLOWED_MIME_TYPES.DOCUMENT,
            ...ALLOWED_MIME_TYPES.VIDEO,
            ...ALLOWED_MIME_TYPES.ARCHIVE,
          ])
        ),
        maxFileSize: LEARNING_CONTENT_UPLOAD_MAX_FILE_SIZE,
      })
    )
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload learning content files for courses and modules' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
        },
        folder: {
          type: 'string',
        },
        isPublic: {
          type: 'boolean',
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Learning content uploaded successfully' })
  @ApiResponse({ status: 400, description: 'Invalid learning content file' })
  async uploadLearningContent(
    @UploadedFile() file: Express.Multer.File,
    @Body('folder') folder?: string,
    @Body('isPublic') isPublic?: string | boolean
  ) {
    if (!file) {
      throw new BadRequestException('No file provided');
    }

    const publicUpload = isPublic === undefined ? true : isPublic === true || isPublic === 'true';

    return this.fileUploadService.uploadFile(file, {
      folder: folder || 'learning/course-content',
      isPublic: publicUpload,
      allowedTypes: [FileType.DOCUMENT, FileType.PDF, FileType.VIDEO, FileType.ARCHIVE],
      maxSize: LEARNING_CONTENT_UPLOAD_MAX_FILE_SIZE,
    });
  }

  private buildSignedDownloadAccess(user: AuthenticatedUser, request: AuthenticatedRequest) {
    const sessionHeader = request?.headers?.['x-session-id'] || request?.headers?.['x-device-id'];
    const sessionId =
      typeof sessionHeader === 'string'
        ? sessionHeader.trim() || undefined
        : Array.isArray(sessionHeader) && sessionHeader[0]
          ? String(sessionHeader[0]).trim()
          : undefined;
    const tenantContext = (
      request as AuthenticatedRequest & {
        tenantContext?: {
          activeCompanyId?: string;
          companyId?: string;
        };
      }
    ).tenantContext;

    return {
      userId: String(user?.id || '').trim(),
      companyId:
        tenantContext?.activeCompanyId ||
        tenantContext?.companyId ||
        (typeof user?.employee?.companyId === 'string' ? user.employee.companyId : undefined) ||
        (typeof user?.companyId === 'string' ? user.companyId : undefined),
      sessionId: sessionId || (typeof user?.sessionId === 'string' ? user.sessionId : undefined),
    };
  }
}
