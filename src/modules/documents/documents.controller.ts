import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  Req,
  UseGuards,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import path from 'node:path';
import { Request, Response } from 'express';
import { DocumentsService } from './documents.service';
import {
  CreateDocumentDto,
  CreateDocumentShareDto,
  SignDocumentDto,
  UpdateDocumentDto,
  VerifyDocumentDto,
  UploadNewVersionDto,
} from './dto';
import { AllowAnyAuthenticated, CurrentUser, Roles } from '../../common/decorators';
import { Public } from '../../common/decorators/public.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { getRequestIpAddress } from '../../common/utils/request-ip.util';

@ApiTags('Documents')
@ApiBearerAuth('JWT-auth')
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

  // ===== CRUD =====

  @Post()
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Upload/create a document entry' })
  @ApiResponse({ status: 201, description: 'Document created successfully' })
  create(@Body() dto: CreateDocumentDto, @CurrentUser() user: AuthenticatedUser) {
    return this.documentsService.create(
      dto,
      this.requireEmployeeId(user),
      this.toAccessContext(user)
    );
  }

  @Get('metadata')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get document vault metadata' })
  @ApiResponse({ status: 200, description: 'Document metadata for UI option sources' })
  getMetadata(@CurrentUser() user?: AuthenticatedUser) {
    return this.documentsService.getMetadata(this.toAccessContext(user));
  }

  @Get()
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'List documents with filters' })
  @ApiResponse({ status: 200, description: 'Paginated list of documents' })
  @ApiQuery({ name: 'category', required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'isConfidential', required: false })
  @ApiQuery({ name: 'skip', required: false })
  @ApiQuery({ name: 'take', required: false })
  findAll(
    @Query('category') category?: string,
    @Query('employeeId') employeeId?: string,
    @Query('search') search?: string,
    @Query('isConfidential') isConfidential?: string,
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.documentsService.findAll(
      { category, employeeId, search, isConfidential, skip, take },
      this.toAccessContext(user)
    );
  }

  @Get('expiring')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get documents nearing expiry (within 30 days)' })
  @ApiResponse({ status: 200, description: 'List of expiring documents' })
  getExpiring(@CurrentUser() user: AuthenticatedUser) {
    return this.documentsService.getExpiringDocuments(this.toAccessContext(user));
  }

  @Get('policies')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get all policy documents' })
  @ApiResponse({ status: 200, description: 'List of policy documents' })
  getPolicies(@CurrentUser() user: AuthenticatedUser) {
    return this.documentsService.getPolicyDocuments(this.toAccessContext(user));
  }

  @Get('dashboard')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get document dashboard stats' })
  @ApiResponse({ status: 200, description: 'Dashboard statistics' })
  getDashboard(@CurrentUser() user: AuthenticatedUser) {
    return this.documentsService.getDashboardStats(this.toAccessContext(user));
  }

  @Get('my')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get my documents (personal vault)' })
  @ApiResponse({ status: 200, description: 'List of employee documents' })
  getMyDocuments(@CurrentUser() user: AuthenticatedUser) {
    return this.documentsService.findMyDocuments(
      this.requireEmployeeId(user),
      this.toAccessContext(user)
    );
  }

  @Get('shared/:token/download')
  @Public()
  @ApiOperation({ summary: 'Download document via share token' })
  @ApiResponse({ status: 200, description: 'Shared document download payload' })
  getSharedDownload(@Param('token') token: string, @Req() request: Request) {
    return this.documentsService.getSharedDownloadByToken(token, {
      ipAddress: getRequestIpAddress(request),
      userAgent:
        typeof request.headers['user-agent'] === 'string'
          ? request.headers['user-agent']
          : undefined,
      requestPath: request.originalUrl || request.url,
      requestMethod: request.method,
    });
  }

  @Get('shared/:token/file')
  @Public()
  @ApiOperation({ summary: 'Stream a shared document via share token' })
  @ApiResponse({ status: 200, description: 'Shared document streamed successfully' })
  async streamSharedDownload(
    @Param('token') token: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ) {
    const file = await this.documentsService.streamSharedDownloadByToken(token, {
      ipAddress: getRequestIpAddress(request),
      userAgent:
        typeof request.headers['user-agent'] === 'string'
          ? request.headers['user-agent']
          : undefined,
      requestPath: request.originalUrl || request.url,
      requestMethod: request.method,
    });
    response.set({
      'Content-Type': file.mimeType,
      'Content-Length': String(file.buffer.length),
      'Content-Disposition': `attachment; filename="${this.sanitizeDownloadFilename(file.filename)}"`,
      'Cache-Control': 'private, no-store',
    });
    return new StreamableFile(file.buffer);
  }

  @Get(':id')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get document details by ID' })
  @ApiResponse({ status: 200, description: 'Document details' })
  @ApiResponse({ status: 404, description: 'Document not found' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.documentsService.findOne(id, this.toAccessContext(user));
  }

  @Get(':id/download')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get secure download payload for a document' })
  @ApiResponse({ status: 200, description: 'Document download payload' })
  getDownloadDetails(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.documentsService.getDownloadDetails(id, this.toAccessContext(user));
  }

  @Get(':id/versions')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get version history for a document chain' })
  @ApiResponse({ status: 200, description: 'Document versions' })
  getVersions(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.documentsService.getVersionHistory(id, this.toAccessContext(user));
  }

  @Patch(':id')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Update document metadata' })
  @ApiResponse({ status: 200, description: 'Document updated successfully' })
  @ApiResponse({ status: 404, description: 'Document not found' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateDocumentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.documentsService.update(id, dto, this.toAccessContext(user));
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Delete a document' })
  @ApiResponse({ status: 200, description: 'Document deleted successfully' })
  @ApiResponse({ status: 404, description: 'Document not found' })
  remove(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.documentsService.remove(id, this.toAccessContext(user));
  }

  // ===== Verification =====

  @Patch(':id/verify')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Verify a document (admin/HR)' })
  @ApiResponse({ status: 200, description: 'Document verified successfully' })
  @ApiResponse({ status: 404, description: 'Document not found' })
  verify(
    @Param('id') id: string,
    @Body() dto: VerifyDocumentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.documentsService.verifyDocument(
      id,
      dto,
      this.requireEmployeeId(user),
      this.toAccessContext(user)
    );
  }

  // ===== Versioning =====

  @Post('new-version/:id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Upload a new version of a document' })
  @ApiResponse({ status: 201, description: 'New version created successfully' })
  @ApiResponse({ status: 404, description: 'Original document not found' })
  uploadNewVersion(
    @Param('id') id: string,
    @Body() dto: UploadNewVersionDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.documentsService.uploadNewVersion(
      id,
      dto,
      this.requireEmployeeId(user),
      this.toAccessContext(user)
    );
  }

  // ===== E-sign / Share =====

  @Patch(':id/sign')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Apply e-signature metadata on a document' })
  @ApiResponse({ status: 200, description: 'Document signed successfully' })
  signDocument(
    @Param('id') id: string,
    @Body() dto: SignDocumentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.documentsService.signDocument(
      id,
      dto,
      this.requireEmployeeId(user),
      this.toAccessContext(user)
    );
  }

  @Post(':id/share')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Create share link for a document with expiry/download limits' })
  @ApiResponse({ status: 201, description: 'Share link created successfully' })
  createShare(
    @Param('id') id: string,
    @Body() dto: CreateDocumentShareDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.documentsService.createShareLink(
      id,
      dto,
      this.requireEmployeeId(user),
      this.toAccessContext(user)
    );
  }

  @Patch('shares/:shareId/revoke')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Revoke a document share link' })
  @ApiResponse({ status: 200, description: 'Share link revoked successfully' })
  revokeShare(@Param('shareId') shareId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.documentsService.revokeShareLink(
      shareId,
      this.requireEmployeeId(user),
      this.toAccessContext(user)
    );
  }

  private requireEmployeeId(user: AuthenticatedUser): string {
    const employeeId = user?.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('Employee profile is required for this operation');
    }
    return employeeId;
  }

  private toAccessContext(user?: AuthenticatedUser): {
    userId?: string;
    employeeId?: string;
    roleCode?: string;
    companyId?: string;
    sessionId?: string;
  } {
    const role = user?.role as { code?: string; name?: string } | undefined;
    return {
      userId: typeof user?.id === 'string' ? user.id : undefined,
      employeeId: user?.employee?.id,
      roleCode: role?.code ?? role?.name,
      companyId:
        (typeof user?.activeCompanyId === 'string' ? user.activeCompanyId : undefined) ??
        user?.employee?.companyId ??
        user?.companyId,
      sessionId: typeof user?.sessionId === 'string' ? user.sessionId : undefined,
    };
  }

  private sanitizeDownloadFilename(filename: string) {
    const basename = path.basename(String(filename || 'download'));
    const sanitized = basename.replace(/[^A-Za-z0-9._-]/g, '_');
    return sanitized || 'download';
  }
}
