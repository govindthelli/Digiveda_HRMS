import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AllowAnyAuthenticated, CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { ComplianceService } from './compliance.service';
import {
  CompleteStatutoryComplianceRequirementDto,
  ComplianceFiltersDto,
  CreateConsentRecordDto,
  CreateDataBreachIncidentDto,
  CreateDataSubjectRequestDto,
  CreateInternalAuditDto,
  CreatePrivacyImpactAssessmentDto,
  CreateStatutoryComplianceRequirementDto,
  InternalAuditReportFiltersDto,
  NotifyDataBreachIncidentDto,
  SendStatutoryReminderDto,
  UpdateConsentRecordDto,
  UpdateDataBreachIncidentDto,
  UpdateDataSubjectRequestDto,
  UpdateInternalAuditDto,
  UpdatePrivacyImpactAssessmentDto,
  UpdateStatutoryComplianceRequirementDto,
} from './dto';

const COMPLIANCE_ADMIN_ROLES = ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER'] as const;
const STATUTORY_ADMIN_ROLES = [
  'SUPER_ADMIN',
  'ADMIN',
  'HR_ADMIN',
  'HR_MANAGER',
  'FINANCE_ADMIN',
] as const;

@ApiTags('Compliance')
@ApiBearerAuth('JWT-auth')
@Controller('compliance')
export class ComplianceController {
  constructor(private readonly complianceService: ComplianceService) {}

  @Get('metadata')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get compliance module metadata and actor permissions' })
  getMetadata(@CurrentUser() user?: AuthenticatedUser) {
    return this.complianceService.getMetadata(this.toActorContext(user));
  }

  @Post('statutory-requirements')
  @UseGuards(RolesGuard)
  @Roles(...STATUTORY_ADMIN_ROLES)
  @ApiOperation({ summary: 'Create statutory compliance requirement' })
  createStatutoryRequirement(
    @Body() dto: CreateStatutoryComplianceRequirementDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.complianceService.createStatutoryRequirement(dto, this.toActorContext(user));
  }

  @Get('statutory-requirements')
  @UseGuards(RolesGuard)
  @Roles(...STATUTORY_ADMIN_ROLES)
  @ApiOperation({ summary: 'List statutory compliance requirements' })
  listStatutoryRequirements(
    @Query() filters: ComplianceFiltersDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.complianceService.listStatutoryRequirements(filters, this.toActorContext(user));
  }

  @Patch('statutory-requirements/:id')
  @UseGuards(RolesGuard)
  @Roles(...STATUTORY_ADMIN_ROLES)
  @ApiOperation({ summary: 'Update statutory compliance requirement' })
  updateStatutoryRequirement(
    @Param('id') id: string,
    @Body() dto: UpdateStatutoryComplianceRequirementDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.complianceService.updateStatutoryRequirement(id, dto, this.toActorContext(user));
  }

  @Post('statutory-requirements/:id/complete')
  @UseGuards(RolesGuard)
  @Roles(...STATUTORY_ADMIN_ROLES)
  @ApiOperation({ summary: 'Mark statutory compliance requirement as completed' })
  completeStatutoryRequirement(
    @Param('id') id: string,
    @Body() dto: CompleteStatutoryComplianceRequirementDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.complianceService.completeStatutoryRequirement(id, dto, this.toActorContext(user));
  }

  @Post('statutory-requirements/:id/reminder')
  @UseGuards(RolesGuard)
  @Roles(...STATUTORY_ADMIN_ROLES)
  @ApiOperation({ summary: 'Send reminder for statutory compliance requirement' })
  sendStatutoryReminder(
    @Param('id') id: string,
    @Body() dto: SendStatutoryReminderDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.complianceService.sendStatutoryReminder(id, dto, this.toActorContext(user));
  }

  @Get('statutory-calendar')
  @UseGuards(RolesGuard)
  @Roles(...STATUTORY_ADMIN_ROLES)
  @ApiOperation({ summary: 'Get statutory compliance calendar view' })
  getStatutoryCalendar(
    @Query('companyId') companyId: string | undefined,
    @Query('month') month: number | undefined,
    @Query('year') year: number | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.complianceService.getStatutoryCalendar(
      {
        companyId,
        month: month ? Number(month) : undefined,
        year: year ? Number(year) : undefined,
      },
      this.toActorContext(user)
    );
  }

  @Get('statutory-due-tracking')
  @UseGuards(RolesGuard)
  @Roles(...STATUTORY_ADMIN_ROLES)
  @ApiOperation({ summary: 'Get statutory due-date tracking summary' })
  getStatutoryDueTracking(
    @Query('companyId') companyId: string | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.complianceService.getStatutoryDueTracking(companyId, this.toActorContext(user));
  }

  @Get('statutory-document-repository')
  @UseGuards(RolesGuard)
  @Roles(...STATUTORY_ADMIN_ROLES)
  @ApiOperation({ summary: 'Get statutory compliance document repository' })
  getStatutoryDocumentRepository(
    @Query('companyId') companyId: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
    @Query('skip') skip?: string,
    @Query('take') take?: string
  ) {
    return this.complianceService.getStatutoryDocumentRepository(
      companyId,
      this.toActorContext(user),
      { skip, take }
    );
  }

  @Post('consents')
  @UseGuards(RolesGuard)
  @Roles(...COMPLIANCE_ADMIN_ROLES)
  @ApiOperation({ summary: 'Create employee consent record' })
  createConsent(
    @Body() dto: CreateConsentRecordDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request
  ) {
    return this.complianceService.createConsent(dto, this.toActorContext(user, req));
  }

  @Get('consents')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'List consent records in the actor scope' })
  listConsents(@Query() filters: ComplianceFiltersDto, @CurrentUser() user: AuthenticatedUser) {
    return this.complianceService.listConsents(filters, this.toActorContext(user));
  }

  @Patch('consents/:id')
  @UseGuards(RolesGuard)
  @Roles(...COMPLIANCE_ADMIN_ROLES)
  @ApiOperation({ summary: 'Update consent record' })
  updateConsent(
    @Param('id') id: string,
    @Body() dto: UpdateConsentRecordDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request
  ) {
    return this.complianceService.updateConsent(id, dto, this.toActorContext(user, req));
  }

  @Post('consents/:id/withdraw')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Withdraw consent record' })
  withdrawConsent(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.complianceService.withdrawConsent(id, this.toActorContext(user));
  }

  @Post('data-requests')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', ...COMPLIANCE_ADMIN_ROLES)
  @ApiOperation({ summary: 'Create data subject request (DSR)' })
  createDataSubjectRequest(
    @Body() dto: CreateDataSubjectRequestDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.complianceService.createDataSubjectRequest(dto, this.toActorContext(user));
  }

  @Get('data-requests')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'List data subject requests (DSR) in the actor scope' })
  listDataSubjectRequests(
    @Query() filters: ComplianceFiltersDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.complianceService.listDataSubjectRequests(filters, this.toActorContext(user));
  }

  @Get('data-requests/:id/download')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get secure artifact download details for a completed DSR' })
  getDataSubjectRequestDownloadDetails(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.complianceService.getDataSubjectRequestDownloadDetails(
      id,
      this.toActorContext(user)
    );
  }

  @Patch('data-requests/:id')
  @UseGuards(RolesGuard)
  @Roles(...COMPLIANCE_ADMIN_ROLES)
  @ApiOperation({ summary: 'Update data subject request status, assignment, or fulfillment' })
  updateDataSubjectRequest(
    @Param('id') id: string,
    @Body() dto: UpdateDataSubjectRequestDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.complianceService.updateDataSubjectRequest(id, dto, this.toActorContext(user));
  }

  @Post('breach-incidents')
  @UseGuards(RolesGuard)
  @Roles(...COMPLIANCE_ADMIN_ROLES)
  @ApiOperation({ summary: 'Create data breach incident' })
  createDataBreachIncident(
    @Body() dto: CreateDataBreachIncidentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.complianceService.createDataBreachIncident(dto, this.toActorContext(user));
  }

  @Get('breach-incidents')
  @UseGuards(RolesGuard)
  @Roles(...COMPLIANCE_ADMIN_ROLES)
  @ApiOperation({ summary: 'List data breach incidents' })
  listDataBreachIncidents(
    @Query() filters: ComplianceFiltersDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.complianceService.listDataBreachIncidents(filters, this.toActorContext(user));
  }

  @Patch('breach-incidents/:id')
  @UseGuards(RolesGuard)
  @Roles(...COMPLIANCE_ADMIN_ROLES)
  @ApiOperation({ summary: 'Update data breach incident' })
  updateDataBreachIncident(
    @Param('id') id: string,
    @Body() dto: UpdateDataBreachIncidentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.complianceService.updateDataBreachIncident(id, dto, this.toActorContext(user));
  }

  @Post('breach-incidents/:id/notify')
  @UseGuards(RolesGuard)
  @Roles(...COMPLIANCE_ADMIN_ROLES)
  @ApiOperation({ summary: 'Dispatch breach notification and stamp notification timeline' })
  notifyDataBreachIncident(
    @Param('id') id: string,
    @Body() dto: NotifyDataBreachIncidentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.complianceService.notifyDataBreachIncident(id, dto, this.toActorContext(user));
  }

  @Post('privacy-impact-assessments')
  @UseGuards(RolesGuard)
  @Roles(...COMPLIANCE_ADMIN_ROLES)
  @ApiOperation({ summary: 'Create privacy impact assessment' })
  createPrivacyImpactAssessment(
    @Body() dto: CreatePrivacyImpactAssessmentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.complianceService.createPrivacyImpactAssessment(dto, this.toActorContext(user));
  }

  @Get('privacy-impact-assessments')
  @UseGuards(RolesGuard)
  @Roles(...COMPLIANCE_ADMIN_ROLES)
  @ApiOperation({ summary: 'List privacy impact assessments' })
  listPrivacyImpactAssessments(
    @Query() filters: ComplianceFiltersDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.complianceService.listPrivacyImpactAssessments(filters, this.toActorContext(user));
  }

  @Patch('privacy-impact-assessments/:id')
  @UseGuards(RolesGuard)
  @Roles(...COMPLIANCE_ADMIN_ROLES)
  @ApiOperation({ summary: 'Update privacy impact assessment' })
  updatePrivacyImpactAssessment(
    @Param('id') id: string,
    @Body() dto: UpdatePrivacyImpactAssessmentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.complianceService.updatePrivacyImpactAssessment(id, dto, this.toActorContext(user));
  }

  @Post('internal-audits')
  @UseGuards(RolesGuard)
  @Roles(...COMPLIANCE_ADMIN_ROLES)
  @ApiOperation({ summary: 'Create internal compliance audit' })
  createInternalAudit(@Body() dto: CreateInternalAuditDto, @CurrentUser() user: AuthenticatedUser) {
    return this.complianceService.createInternalAudit(dto, this.toActorContext(user));
  }

  @Get('internal-audits')
  @UseGuards(RolesGuard)
  @Roles(...COMPLIANCE_ADMIN_ROLES)
  @ApiOperation({ summary: 'List internal compliance audits' })
  listInternalAudits(
    @Query() filters: ComplianceFiltersDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.complianceService.listInternalAudits(filters, this.toActorContext(user));
  }

  @Get('internal-audits/report')
  @UseGuards(RolesGuard)
  @Roles(...COMPLIANCE_ADMIN_ROLES)
  @ApiOperation({ summary: 'Generate internal audit report' })
  getInternalAuditReport(
    @Query() filters: InternalAuditReportFiltersDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.complianceService.getInternalAuditReport(filters, this.toActorContext(user));
  }

  @Patch('internal-audits/:id')
  @UseGuards(RolesGuard)
  @Roles(...COMPLIANCE_ADMIN_ROLES)
  @ApiOperation({ summary: 'Update internal compliance audit' })
  updateInternalAudit(
    @Param('id') id: string,
    @Body() dto: UpdateInternalAuditDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.complianceService.updateInternalAudit(id, dto, this.toActorContext(user));
  }

  @Get('dashboard')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get compliance dashboard summary in the actor scope' })
  getDashboard(
    @Query('companyId') companyId: string | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.complianceService.getComplianceDashboard(companyId, this.toActorContext(user));
  }

  private toActorContext(
    user?: AuthenticatedUser,
    req?: { ip?: string; headers?: Record<string, unknown> }
  ) {
    const role = user?.role as { code?: string; name?: string } | undefined;
    const userAgentHeader = req?.headers?.['user-agent'];
    return {
      userId: typeof user?.id === 'string' ? user.id : undefined,
      employeeId: user?.employee?.id,
      companyId:
        (typeof user?.activeCompanyId === 'string' ? user.activeCompanyId : undefined) ??
        user?.employee?.companyId ??
        user?.companyId,
      roleCode: role?.code ?? role?.name,
      sessionId: typeof user?.sessionId === 'string' ? user.sessionId : undefined,
      ipAddress: typeof req?.ip === 'string' ? req.ip : undefined,
      userAgent: typeof userAgentHeader === 'string' ? userAgentHeader : undefined,
    };
  }

  private requireEmployeeId(user?: AuthenticatedUser) {
    const employeeId = String(user?.employee?.id || '').trim();
    if (!employeeId) {
      throw new BadRequestException('Employee profile is required for this operation');
    }
    return employeeId;
  }
}
