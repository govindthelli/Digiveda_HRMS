import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { AllowAnyAuthenticated } from '../../common/decorators';
import { Permissions } from '../../common/decorators/permissions.decorator';
import { UsersService } from './users.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { PaginationDto } from '../../common/dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { SelfOrSuperAdminGuard } from '../../common/guards/self-or-super-admin.guard';

type AuthenticatedUser = {
  id?: string;
  companyId?: string;
  activeCompanyId?: string;
  isSuperAdmin?: boolean;
  role?: { code?: string };
  employee?: { companyId?: string };
};

@ApiTags('Users')
@ApiBearerAuth('JWT-auth')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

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

  @Get('assignable-employees')
  @UseGuards(RolesGuard, PermissionsGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('users:read')
  @ApiOperation({ summary: 'List active employees that do not yet have a user account' })
  listAssignableEmployees(
    @Query('search') search: string | undefined,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.usersService.findAssignableEmployees(this.toActor(user), search);
  }

  @Post()
  @UseGuards(RolesGuard, PermissionsGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('users:create')
  @ApiOperation({ summary: 'Create a new user' })
  @ApiResponse({ status: 201, description: 'User created successfully' })
  @ApiResponse({ status: 409, description: 'Email already exists' })
  create(@Body() createUserDto: CreateUserDto, @CurrentUser() user?: AuthenticatedUser) {
    return this.usersService.create(createUserDto, this.toActor(user));
  }

  @Get()
  @UseGuards(RolesGuard, PermissionsGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('users:read')
  @ApiOperation({ summary: 'Get all users (paginated)' })
  @ApiResponse({ status: 200, description: 'List of users' })
  findAll(@Query() paginationDto: PaginationDto, @CurrentUser() user: AuthenticatedUser) {
    return this.usersService.findAll(paginationDto, this.toActor(user));
  }

  @Get(':id')
  @UseGuards(RolesGuard, PermissionsGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('users:read')
  @ApiOperation({ summary: 'Get user by ID' })
  @ApiResponse({ status: 200, description: 'User details' })
  @ApiResponse({ status: 404, description: 'User not found' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.usersService.findOne(id, this.toActor(user));
  }

  @Patch(':id')
  @UseGuards(RolesGuard, PermissionsGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('users:update')
  @ApiOperation({ summary: 'Update user' })
  @ApiResponse({ status: 200, description: 'User updated successfully' })
  @ApiResponse({ status: 404, description: 'User not found' })
  update(
    @Param('id') id: string,
    @Body() updateUserDto: UpdateUserDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.usersService.update(id, updateUserDto, this.toActor(user));
  }

  @Delete(':id')
  @UseGuards(RolesGuard, PermissionsGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('users:delete')
  @ApiOperation({ summary: 'Deactivate user' })
  @ApiResponse({ status: 200, description: 'User deactivated successfully' })
  @ApiResponse({ status: 404, description: 'User not found' })
  remove(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.usersService.remove(id, this.toActor(user));
  }

  @Patch(':id/password')
  @AllowAnyAuthenticated()
  @UseGuards(new SelfOrSuperAdminGuard('id'))
  @ApiOperation({ summary: 'Change user password' })
  @ApiResponse({ status: 200, description: 'Password changed successfully' })
  @ApiResponse({ status: 400, description: 'Invalid current password' })
  changePassword(
    @Param('id') id: string,
    @Body() changePasswordDto: ChangePasswordDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.usersService.changePassword(id, changePasswordDto, this.toActor(user));
  }

  @Patch(':id/status')
  @UseGuards(RolesGuard, PermissionsGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @Permissions('users:update')
  @ApiOperation({ summary: 'Toggle user active status' })
  @ApiResponse({ status: 200, description: 'User status toggled' })
  @ApiResponse({ status: 404, description: 'User not found' })
  toggleStatus(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.usersService.toggleStatus(id, this.toActor(user));
  }
}
