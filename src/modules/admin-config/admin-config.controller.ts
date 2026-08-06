import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Permissions } from '../../common/decorators/permissions.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AdminConfigService } from './admin-config.service';
import {
  CompanyScopedQueryDto,
  CreateFormDefinitionDto,
  GenerateNumberDto,
  RegisterCustomDomainDto,
  SessionQueryDto,
  SendTestNotificationDto,
  UpdateAnalyticsAdministrationDto,
  UpdateCustomizationDto,
  UpdateFormDefinitionDto,
  UpdateMasterDataDto,
  UpdateNotificationConfigurationDto,
  UpdateNumberingSchemesDto,
  UpdateRoleHierarchyDto,
  UpdateSecurityPolicyDto,
  UpdateWorkflowConfigurationDto,
} from './dto';

type AuthenticatedUser = {
  id: string;
  email?: string;
  role?: { id: string; name: string; code: string };
  companyId?: string | null;
  employee?: { id: string; companyId?: string };
  isSuperAdmin?: boolean;
};

@ApiTags('Admin Configuration')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard, PermissionsGuard)
@Controller('admin-config')
export class AdminConfigController {
  constructor(private readonly adminConfigService: AdminConfigService) {}

  @Get()
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:read')
  @ApiOperation({ summary: 'Get complete Module 25 admin/configuration payload' })
  getFullConfiguration(
    @Query() query: CompanyScopedQueryDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(query.companyId, user);
    return this.adminConfigService.getFullConfiguration(companyId);
  }

  @Get('system-administration/security-policy')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:read')
  @ApiOperation({ summary: 'Get security policy' })
  getSecurityPolicy(@Query() query: CompanyScopedQueryDto, @CurrentUser() user: AuthenticatedUser) {
    const companyId = this.resolveCompanyId(query.companyId, user);
    return this.adminConfigService.getSecurityPolicy(companyId);
  }

  @Patch('system-administration/security-policy')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:update')
  @ApiOperation({ summary: 'Update security policy' })
  updateSecurityPolicy(
    @Body() dto: UpdateSecurityPolicyDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.adminConfigService.updateSecurityPolicy(companyId, dto);
  }

  @Get('system-administration/role-hierarchy')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:read')
  @ApiOperation({ summary: 'Get role hierarchy mapping' })
  getRoleHierarchy(@Query() query: CompanyScopedQueryDto, @CurrentUser() user: AuthenticatedUser) {
    const companyId = this.resolveCompanyId(query.companyId, user);
    return this.adminConfigService.getRoleHierarchy(companyId);
  }

  @Patch('system-administration/role-hierarchy')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:update')
  @ApiOperation({ summary: 'Update role hierarchy mapping' })
  updateRoleHierarchy(@Body() dto: UpdateRoleHierarchyDto, @CurrentUser() user: AuthenticatedUser) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.adminConfigService.updateRoleHierarchy(companyId, dto);
  }

  @Get('system-administration/sessions')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:read')
  @ApiOperation({ summary: 'List user sessions for tenant' })
  listSessions(@Query() query: SessionQueryDto, @CurrentUser() user: AuthenticatedUser) {
    const companyId = this.resolveCompanyId(query.companyId, user);
    return this.adminConfigService.listSessions(companyId, query.userId);
  }

  @Post('system-administration/sessions/:sessionId/revoke')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:update')
  @ApiOperation({ summary: 'Revoke a single user session' })
  revokeSession(
    @Param('sessionId') sessionId: string,
    @Query() query: CompanyScopedQueryDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(query.companyId, user);
    return this.adminConfigService.revokeSession(companyId, sessionId);
  }

  @Post('system-administration/sessions/user/:userId/revoke-all')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:update')
  @ApiOperation({ summary: 'Revoke all sessions for a user' })
  revokeUserSessions(
    @Param('userId') userId: string,
    @Query() query: CompanyScopedQueryDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(query.companyId, user);
    return this.adminConfigService.revokeUserSessions(companyId, userId);
  }

  @Get('configuration/master-data')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:read')
  @ApiOperation({ summary: 'Get master data configuration' })
  getMasterData(@Query() query: CompanyScopedQueryDto, @CurrentUser() user: AuthenticatedUser) {
    const companyId = this.resolveCompanyId(query.companyId, user);
    return this.adminConfigService.getMasterData(companyId);
  }

  @Patch('configuration/master-data')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:update')
  @ApiOperation({ summary: 'Update master data configuration' })
  updateMasterData(@Body() dto: UpdateMasterDataDto, @CurrentUser() user: AuthenticatedUser) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.adminConfigService.updateMasterData(companyId, dto);
  }

  @Get('configuration/numbering-schemes')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:read')
  @ApiOperation({ summary: 'Get numbering scheme configuration' })
  getNumberingSchemes(
    @Query() query: CompanyScopedQueryDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(query.companyId, user);
    return this.adminConfigService.getNumberingSchemes(companyId);
  }

  @Patch('configuration/numbering-schemes')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:update')
  @ApiOperation({ summary: 'Update numbering schemes' })
  updateNumberingSchemes(
    @Body() dto: UpdateNumberingSchemesDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.adminConfigService.updateNumberingSchemes(companyId, dto);
  }

  @Post('configuration/numbering-schemes/generate')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:update')
  @ApiOperation({ summary: 'Generate and reserve next number from a scheme' })
  generateNumber(@Body() dto: GenerateNumberDto, @CurrentUser() user: AuthenticatedUser) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.adminConfigService.generateNumber(companyId, dto);
  }

  @Get('configuration/workflow')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:read')
  @ApiOperation({ summary: 'Get workflow configuration' })
  getWorkflowConfiguration(
    @Query() query: CompanyScopedQueryDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(query.companyId, user);
    return this.adminConfigService.getWorkflowConfiguration(companyId);
  }

  @Patch('configuration/workflow')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:update')
  @ApiOperation({ summary: 'Update workflow configuration' })
  updateWorkflowConfiguration(
    @Body() dto: UpdateWorkflowConfigurationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.adminConfigService.updateWorkflowConfiguration(companyId, dto);
  }

  @Get('configuration/notifications')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:read')
  @ApiOperation({ summary: 'Get notification configuration' })
  getNotificationConfiguration(
    @Query() query: CompanyScopedQueryDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(query.companyId, user);
    return this.adminConfigService.getNotificationConfiguration(companyId);
  }

  @Patch('configuration/notifications')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:update')
  @ApiOperation({ summary: 'Update notification configuration' })
  updateNotificationConfiguration(
    @Body() dto: UpdateNotificationConfigurationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.adminConfigService.updateNotificationConfiguration(companyId, dto);
  }

  @Post('configuration/notifications/test')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:update')
  @ApiOperation({ summary: 'Send test notification' })
  sendTestNotification(
    @Body() dto: SendTestNotificationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.adminConfigService.sendTestNotification(companyId, dto);
  }

  @Get('configuration/forms')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:read')
  @ApiOperation({ summary: 'Get form builder configuration' })
  getFormBuilder(@Query() query: CompanyScopedQueryDto, @CurrentUser() user: AuthenticatedUser) {
    const companyId = this.resolveCompanyId(query.companyId, user);
    return this.adminConfigService.getFormBuilder(companyId);
  }

  @Post('configuration/forms')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:create')
  @ApiOperation({ summary: 'Create a custom form definition' })
  createFormDefinition(
    @Body() dto: CreateFormDefinitionDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.adminConfigService.createFormDefinition(companyId, dto);
  }

  @Patch('configuration/forms/:formId')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:update')
  @ApiOperation({ summary: 'Update a custom form definition' })
  updateFormDefinition(
    @Param('formId') formId: string,
    @Body() dto: UpdateFormDefinitionDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.adminConfigService.updateFormDefinition(companyId, formId, dto);
  }

  @Delete('configuration/forms/:formId')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:delete')
  @ApiOperation({ summary: 'Delete a custom form definition' })
  deleteFormDefinition(
    @Param('formId') formId: string,
    @Query() query: CompanyScopedQueryDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(query.companyId, user);
    return this.adminConfigService.deleteFormDefinition(companyId, formId);
  }

  @Get('customization')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:read')
  @ApiOperation({ summary: 'Get customization settings (branding/localization/white-label)' })
  getCustomization(@Query() query: CompanyScopedQueryDto, @CurrentUser() user: AuthenticatedUser) {
    const companyId = this.resolveCompanyId(query.companyId, user);
    return this.adminConfigService.getCustomization(companyId);
  }

  @Patch('customization')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:update')
  @ApiOperation({ summary: 'Update customization settings' })
  updateCustomization(@Body() dto: UpdateCustomizationDto, @CurrentUser() user: AuthenticatedUser) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.adminConfigService.updateCustomization(companyId, dto);
  }

  @Get('custom-domain')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:read')
  @ApiOperation({ summary: 'Get white-label custom domain + verification status' })
  getCustomDomain(@Query() query: CompanyScopedQueryDto, @CurrentUser() user: AuthenticatedUser) {
    const companyId = this.resolveCompanyId(query.companyId, user);
    return this.adminConfigService.getCustomDomain(companyId);
  }

  @Post('custom-domain')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:update')
  @ApiOperation({ summary: 'Register a custom domain (issues a DNS TXT verification token)' })
  registerCustomDomain(
    @Body() dto: RegisterCustomDomainDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.adminConfigService.registerCustomDomain(companyId, dto.domain);
  }

  @Post('custom-domain/verify')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:update')
  @ApiOperation({ summary: 'Verify custom-domain ownership via DNS TXT record' })
  verifyCustomDomain(@Body() dto: CompanyScopedQueryDto, @CurrentUser() user: AuthenticatedUser) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.adminConfigService.verifyCustomDomain(companyId);
  }

  @Delete('custom-domain')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:update')
  @ApiOperation({ summary: 'Remove the configured custom domain' })
  removeCustomDomain(
    @Query() query: CompanyScopedQueryDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(query.companyId, user);
    return this.adminConfigService.removeCustomDomain(companyId);
  }

  @Get('analytics')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:read')
  @ApiOperation({ summary: 'Get analytics administration settings' })
  getAnalyticsAdministration(
    @Query() query: CompanyScopedQueryDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(query.companyId, user);
    return this.adminConfigService.getAnalyticsAdministration(companyId);
  }

  @Patch('analytics')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('admin-config:update')
  @ApiOperation({ summary: 'Update analytics administration settings' })
  updateAnalyticsAdministration(
    @Body() dto: UpdateAnalyticsAdministrationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const companyId = this.resolveCompanyId(dto.companyId, user);
    return this.adminConfigService.updateAnalyticsAdministration(companyId, dto);
  }

  private resolveCompanyId(explicitCompanyId: string | undefined, user: AuthenticatedUser) {
    const requested = explicitCompanyId?.trim() || undefined;
    // Only a genuine PLATFORM-global super admin (tenant-unbound) may target an arbitrary
    // tenant. user.isSuperAdmin is the authoritative flag — gated on companyId===null in
    // jwt.strategy. Do NOT re-derive it from role.code here: a tenant-bound SUPER_ADMIN is an
    // org's own admin and must stay pinned to its own company. The old role.code OR let a
    // tenant-bound SUPER_ADMIN pass any companyId and read/write every tenant's admin config
    // (OWASP A01 / CWE-639 cross-tenant breach).
    if (user?.isSuperAdmin === true) {
      if (requested) {
        return requested;
      }
      throw new BadRequestException(
        'companyId is required when user company context is unavailable'
      );
    }

    // Tenant-bound users (including a tenant's own SUPER_ADMIN) are ALWAYS pinned to their own
    // company. A caller-supplied companyId is honoured only when it matches; a mismatch is
    // rejected (IDOR), and an omitted companyId can never widen scope to another tenant.
    const ownCompanyId =
      user?.companyId?.trim() || user?.employee?.companyId?.trim() || undefined;
    if (!ownCompanyId) {
      throw new BadRequestException(
        'companyId is required when user company context is unavailable'
      );
    }
    if (requested && requested !== ownCompanyId) {
      throw new ForbiddenException('Cross-company access is not allowed');
    }
    return ownCompanyId;
  }
}
