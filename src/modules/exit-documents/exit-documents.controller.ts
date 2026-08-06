import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Body,
  Param,
  Query,
  ParseUUIDPipe,
  UseGuards,
  ForbiddenException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import { ExitDocumentsService, ExitDocumentActorContext } from './exit-documents.service';
import {
  CreateExitDocumentDto,
  UpdateExitDocumentDto,
  MarkGeneratedDto,
  MarkDeliveredDto,
} from './dto';
import { ExitDocumentType } from '@prisma/client';

@ApiTags('Exit Documents')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
@Controller('exit-documents')
export class ExitDocumentsController {
  constructor(private readonly documentsService: ExitDocumentsService) {}

  @Post()
  @ApiOperation({ summary: 'Create an exit document' })
  create(@Body() dto: CreateExitDocumentDto, @CurrentUser() user: AuthenticatedUser) {
    return this.documentsService.create(
      dto,
      this.resolveScopeOrFail(user),
      this.toActorContext(user)
    );
  }

  @Get()
  @ApiOperation({ summary: 'Get all exit documents' })
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @Query('documentType') documentType?: ExitDocumentType,
    @Query('isGenerated') isGenerated?: boolean,
    @Query('resignationId') resignationId?: string
  ) {
    return this.documentsService.findAll({
      skip: skip ? Number(skip) : undefined,
      take: take ? Number(take) : undefined,
      documentType,
      isGenerated,
      resignationId,
      companyId: this.resolveScopeOrFail(user),
      ctx: this.toActorContext(user),
    });
  }

  @Get('pending')
  @ApiOperation({ summary: 'Get pending documents to generate' })
  getPendingDocuments(@CurrentUser() user: AuthenticatedUser) {
    return this.documentsService.getPendingDocuments(
      this.resolveScopeOrFail(user),
      this.toActorContext(user)
    );
  }

  @Get('resignation/:resignationId')
  @ApiOperation({ summary: 'Get documents for a resignation' })
  findByResignation(
    @Param('resignationId', ParseUUIDPipe) resignationId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.documentsService.findByResignation(
      resignationId,
      this.resolveScopeOrFail(user),
      this.toActorContext(user)
    );
  }

  @Post('resignation/:resignationId/initialize')
  @ApiOperation({ summary: 'Initialize all document types for a resignation' })
  initializeDocuments(
    @Param('resignationId', ParseUUIDPipe) resignationId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.documentsService.initializeDocumentsForResignation(
      resignationId,
      this.resolveScopeOrFail(user),
      this.toActorContext(user)
    );
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get document by ID' })
  findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.documentsService.findOneForResponse(
      id,
      this.resolveScopeOrFail(user),
      this.toActorContext(user)
    );
  }

  @Get(':id/download')
  @ApiOperation({ summary: 'Get a short-lived signed download URL for a generated exit document' })
  download(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.documentsService.getDownloadDetails(
      id,
      this.resolveScopeOrFail(user),
      this.toActorContext(user)
    );
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update document' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateExitDocumentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.documentsService.update(
      id,
      dto,
      this.resolveScopeOrFail(user),
      this.toActorContext(user)
    );
  }

  @Patch(':id/generated')
  @ApiOperation({ summary: 'Mark document as generated' })
  markAsGenerated(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarkGeneratedDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.documentsService.markAsGenerated(
      id,
      dto.fileUrl,
      dto.fileName,
      this.resolveScopeOrFail(user),
      this.toActorContext(user)
    );
  }

  @Post(':id/generate')
  @ApiOperation({ summary: 'Generate an exit document file and mark it as generated' })
  generate(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.documentsService.generateDocument(
      id,
      this.resolveScopeOrFail(user),
      this.toActorContext(user)
    );
  }

  @Patch(':id/delivered')
  @ApiOperation({ summary: 'Mark document as delivered' })
  markAsDelivered(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarkDeliveredDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.documentsService.markAsDelivered(
      id,
      dto.deliveryMode,
      this.resolveScopeOrFail(user),
      this.toActorContext(user)
    );
  }

  /**
   * Resolve the tenant scope for exit-document queries, failing CLOSED.
   *
   * ExitDocument has no companyId column and is NOT covered by the Prisma
   * tenant-isolation middleware, so a `null` scope means "operate across all
   * tenants". resolveTenantScopeCompanyId returns null whenever the company
   * context is unresolved — not only for super-admins — so passing its result
   * straight through would let a non-super HR actor with a momentarily
   * unresolved company read/operate across every tenant. Return null ONLY for
   * a verified super-admin; for any other actor with no resolvable company,
   * throw rather than widening the scope.
   */
  private resolveScopeOrFail(user: AuthenticatedUser): string | null {
    const scope = resolveTenantScopeCompanyId(user);
    if (scope) {
      return scope;
    }

    const isSuperAdmin =
      user?.isSuperAdmin === true ||
      String(user?.role?.code || '')
        .trim()
        .toUpperCase() === 'SUPER_ADMIN';
    if (isSuperAdmin) {
      return null;
    }

    throw new ForbiddenException('Company context is required for exit-document operations');
  }

  /**
   * Build the actor context used to mint user/session-bound signed download
   * URLs for exit-document artifacts (mirrors the letters controller).
   */
  private toActorContext(user?: AuthenticatedUser): ExitDocumentActorContext {
    const companyId =
      (typeof user?.activeCompanyId === 'string' && user.activeCompanyId) ||
      (typeof user?.employee?.companyId === 'string' && user.employee.companyId) ||
      (typeof user?.companyId === 'string' && user.companyId) ||
      undefined;

    return {
      userId: typeof user?.id === 'string' ? user.id : undefined,
      companyId: companyId || undefined,
      sessionId: typeof user?.sessionId === 'string' ? user.sessionId : undefined,
    };
  }
}
