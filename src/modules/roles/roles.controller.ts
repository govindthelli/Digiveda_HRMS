import { Controller, Get, Post, Body, Patch, Param, Delete, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { Permissions } from '../../common/decorators/permissions.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RolesService } from './roles.service';
import { CreateRoleDto } from './dto/create-role.dto';
import { UpdateRoleDto } from './dto/update-role.dto';
import { AssignPermissionsDto } from './dto/assign-permissions.dto';
import { CreateRoleDelegationDto, CreateUserRoleAssignmentDto } from './dto/role-assignment.dto';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RolesGuard } from '../../common/guards/roles.guard';

type AuthenticatedUser = {
  id?: string;
  companyId?: string;
  activeCompanyId?: string;
  isSuperAdmin?: boolean;
  role?: { code?: string };
  employee?: { companyId?: string };
};

@ApiTags('Roles')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard, PermissionsGuard)
@Controller('roles')
export class RolesController {
  constructor(private readonly rolesService: RolesService) {}

  private toActor(user?: AuthenticatedUser) {
    return {
      id: user?.id,
      // Prefer the tenant-context-validated active company so the service-layer
      // scope agrees with the DB (RLS) isolation layer on a multi-entity switch,
      // then fall back to the home company (employee, then user record).
      companyId: user?.activeCompanyId || user?.employee?.companyId || user?.companyId,
      roleCode: user?.role?.code,
      isSuperAdmin: user?.isSuperAdmin,
    };
  }

  @Post()
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('roles:create')
  @ApiOperation({ summary: 'Create a new role' })
  @ApiResponse({ status: 201, description: 'Role created successfully' })
  @ApiResponse({ status: 409, description: 'Role already exists' })
  create(@Body() createRoleDto: CreateRoleDto, @CurrentUser() user?: AuthenticatedUser) {
    return this.rolesService.create(createRoleDto, this.toActor(user));
  }

  @Get()
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @Permissions('roles:read')
  @ApiOperation({ summary: 'Get all roles' })
  @ApiResponse({ status: 200, description: 'List of roles' })
  findAll(@CurrentUser() user?: AuthenticatedUser) {
    return this.rolesService.findAll(this.toActor(user));
  }

  @Get('permissions')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @Permissions('roles:read')
  @ApiOperation({ summary: 'Get all available permissions' })
  @ApiResponse({ status: 200, description: 'List of permissions' })
  getAllPermissions() {
    return this.rolesService.getAllPermissions();
  }

  @Get('permissions/grouped')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @Permissions('roles:read')
  @ApiOperation({ summary: 'Get permissions grouped by module' })
  @ApiResponse({ status: 200, description: 'Permissions grouped by module' })
  getPermissionsByModule() {
    return this.rolesService.getPermissionsByModule();
  }

  @Get('assignments')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @RequirePermission('iam.role.assign')
  listAssignments(@CurrentUser() user?: AuthenticatedUser) {
    return this.rolesService.listRoleAssignments(this.toActor(user));
  }

  @Post('assignments')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @RequirePermission('iam.role.assign')
  assignExtraRole(
    @Body() dto: CreateUserRoleAssignmentDto,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.rolesService.assignExtraRole(dto, this.toActor(user));
  }

  @Post('assignments/:assignmentId/revoke')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @RequirePermission('iam.role.assign')
  revokeExtraRole(
    @Param('assignmentId') assignmentId: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.rolesService.revokeExtraRole(assignmentId, this.toActor(user));
  }

  @Get('delegations')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @RequirePermission('iam.role.delegate')
  listDelegations(@CurrentUser() user?: AuthenticatedUser) {
    return this.rolesService.listDelegations(this.toActor(user));
  }

  @Post('delegations')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @RequirePermission('iam.role.delegate')
  createDelegation(@Body() dto: CreateRoleDelegationDto, @CurrentUser() user?: AuthenticatedUser) {
    return this.rolesService.createDelegation(dto, this.toActor(user));
  }

  @Post('delegations/:delegationId/revoke')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @RequirePermission('iam.role.delegate')
  revokeDelegation(
    @Param('delegationId') delegationId: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.rolesService.revokeDelegation(delegationId, this.toActor(user));
  }

  @Get(':id')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @Permissions('roles:read')
  @ApiOperation({ summary: 'Get role by ID' })
  @ApiResponse({ status: 200, description: 'Role details' })
  @ApiResponse({ status: 404, description: 'Role not found' })
  findOne(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.rolesService.findOne(id, this.toActor(user));
  }

  @Patch(':id')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('roles:update')
  @ApiOperation({ summary: 'Update role' })
  @ApiResponse({ status: 200, description: 'Role updated successfully' })
  @ApiResponse({ status: 404, description: 'Role not found' })
  update(
    @Param('id') id: string,
    @Body() updateRoleDto: UpdateRoleDto,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.rolesService.update(id, updateRoleDto, this.toActor(user));
  }

  @Delete(':id')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('roles:delete')
  @ApiOperation({ summary: 'Delete role' })
  @ApiResponse({ status: 200, description: 'Role deleted successfully' })
  @ApiResponse({ status: 400, description: 'Cannot delete system role or role with users' })
  remove(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.rolesService.remove(id, this.toActor(user));
  }

  @Post(':id/permissions')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('roles:update')
  @ApiOperation({ summary: 'Assign permissions to role' })
  @ApiResponse({ status: 200, description: 'Permissions assigned successfully' })
  @ApiResponse({ status: 404, description: 'Role not found' })
  assignPermissions(
    @Param('id') id: string,
    @Body() assignPermissionsDto: AssignPermissionsDto,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.rolesService.assignPermissions(id, assignPermissionsDto, this.toActor(user));
  }
}
