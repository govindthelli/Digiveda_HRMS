import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { OnboardingTemplatesService } from './onboarding-templates.service';
import {
  CreateOnboardingTemplateDto,
  UpdateOnboardingTemplateDto,
  CreateTemplateTaskDto,
} from './dto';
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';

@ApiTags('Onboarding Templates')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('onboarding-templates')
export class OnboardingTemplatesController {
  constructor(private readonly templatesService: OnboardingTemplatesService) {}

  @Post()
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create a new onboarding template' })
  create(@Body() dto: CreateOnboardingTemplateDto, @CurrentUser() user: AuthenticatedUser) {
    return this.templatesService.create(dto, user);
  }

  @Get()
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get all onboarding templates' })
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @Query('isActive') isActive?: string,
    @Query('departmentId') departmentId?: string,
    @Query('designationId') designationId?: string
  ) {
    return this.templatesService.findAll(
      {
        skip: this.readSkip(skip),
        take: this.readTake(take),
        isActive: isActive !== undefined ? isActive === 'true' : undefined,
        departmentId,
        designationId,
      },
      user
    );
  }

  private readTake(value: number | string | undefined): number {
    const parsed = Math.floor(Number(value));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return 20;
    }
    return Math.min(parsed, 100);
  }

  private readSkip(value: number | string | undefined): number {
    const parsed = Math.floor(Number(value));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return 0;
    }
    return parsed;
  }

  @Get('default')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get the default onboarding template' })
  getDefault(@CurrentUser() user: AuthenticatedUser) {
    return this.templatesService.getDefault(resolveTenantScopeCompanyId(user));
  }

  @Get(':id')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get an onboarding template by ID' })
  findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.templatesService.findOne(id, user);
  }

  @Put(':id')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update an onboarding template' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateOnboardingTemplateDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.templatesService.update(id, dto, user);
  }

  @Delete(':id')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Delete an onboarding template' })
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.templatesService.remove(id, user);
  }

  @Post(':id/tasks')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Add a task to the template' })
  addTask(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateTemplateTaskDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.templatesService.addTask(id, dto, user);
  }

  @Delete(':id/tasks/:taskId')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Remove a task from the template' })
  removeTask(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.templatesService.removeTask(id, taskId, user);
  }
}
