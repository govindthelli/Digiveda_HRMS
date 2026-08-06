import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { AuditLogsService } from './audit-logs.service';
import { AuditLogQueryDto } from './dto';

const AUDIT_VIEW_ROLES = [
  'SUPER_ADMIN',
  'ADMIN',
  'HR_ADMIN',
  'HR_MANAGER',
  'FINANCE_ADMIN',
] as const;

@ApiTags('Audit Logs')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Controller('audit-logs')
export class AuditLogsController {
  constructor(private readonly auditLogsService: AuditLogsService) {}

  @Get()
  @Roles(...AUDIT_VIEW_ROLES)
  @ApiOperation({ summary: 'Get audit logs in the actor company scope' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'module', required: false })
  @ApiQuery({ name: 'action', required: false })
  @ApiQuery({ name: 'userId', required: false })
  @ApiQuery({ name: 'sessionId', required: false })
  @ApiQuery({ name: 'requestMethod', required: false })
  @ApiQuery({ name: 'fromDate', required: false })
  @ApiQuery({ name: 'toDate', required: false })
  findAll(@Query() query: AuditLogQueryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.auditLogsService.findAll({
      ...query,
      companyId: this.resolveCompanyScope(query.companyId, user),
    });
  }

  @Get('entity')
  @Roles(...AUDIT_VIEW_ROLES)
  @ApiOperation({ summary: 'Get audit logs for an entity in the actor company scope' })
  @ApiQuery({ name: 'entityType', required: true })
  @ApiQuery({ name: 'entityId', required: true })
  @ApiQuery({ name: 'companyId', required: false })
  findByEntity(
    @Query('entityType') entityType: string,
    @Query('entityId') entityId: string,
    @Query('companyId') companyId: string | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    if (!entityType || !entityId) {
      throw new BadRequestException('entityType and entityId are required');
    }

    return this.auditLogsService.findByEntity(
      entityType,
      entityId,
      this.resolveCompanyScope(companyId, user)
    );
  }

  @Get('report')
  @Roles(...AUDIT_VIEW_ROLES)
  @ApiOperation({ summary: 'Get aggregate audit report in the actor company scope' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'module', required: false })
  @ApiQuery({ name: 'action', required: false })
  @ApiQuery({ name: 'userId', required: false })
  @ApiQuery({ name: 'fromDate', required: false })
  @ApiQuery({ name: 'toDate', required: false })
  getReport(
    @Query('companyId') companyId: string | undefined,
    @Query('module') module: string | undefined,
    @Query('action') action: string | undefined,
    @Query('userId') userId: string | undefined,
    @Query('fromDate') fromDate: string | undefined,
    @Query('toDate') toDate: string | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.auditLogsService.getAuditReport({
      companyId: this.resolveCompanyScope(companyId, user),
      module,
      action,
      userId,
      fromDate,
      toDate,
    });
  }

  @Get('retention-policy')
  @Roles(...AUDIT_VIEW_ROLES)
  @ApiOperation({ summary: 'Get audit log retention policy summary in the actor company scope' })
  @ApiQuery({ name: 'retentionDays', required: false, type: Number })
  @ApiQuery({ name: 'companyId', required: false })
  getRetentionPolicy(
    @Query('retentionDays') retentionDays: number | undefined,
    @Query('companyId') companyId: string | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.auditLogsService.getRetentionPolicySummary(
      retentionDays ? Number(retentionDays) : undefined,
      this.resolveCompanyScope(companyId, user)
    );
  }

  @Post('retention-policy/apply')
  @Roles('SUPER_ADMIN')
  @ApiOperation({
    summary: 'Generate an audit retention manifest without deleting immutable audit rows',
  })
  applyRetentionPolicy(
    @Body() body: { companyId?: string; retentionDays?: number; dryRun?: boolean },
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.auditLogsService.applyRetentionPolicy({
      companyId: this.resolveCompanyScope(body?.companyId, user),
      retentionDays: body?.retentionDays,
      dryRun: body?.dryRun,
    });
  }

  private resolveCompanyScope(requestedCompanyId: string | undefined, user?: AuthenticatedUser) {
    const roleCode = String(user?.role?.code || user?.role?.name || '')
      .trim()
      .toUpperCase();
    const actorCompanyId = String(user?.employee?.companyId || user?.companyId || '').trim();

    if (roleCode === 'SUPER_ADMIN') {
      return requestedCompanyId ? String(requestedCompanyId).trim() || undefined : undefined;
    }

    if (!actorCompanyId) {
      throw new BadRequestException('Company context is required for audit log access');
    }

    if (requestedCompanyId && requestedCompanyId !== actorCompanyId) {
      throw new ForbiddenException('Cross-company audit log access is not allowed');
    }

    return actorCompanyId;
  }
}
