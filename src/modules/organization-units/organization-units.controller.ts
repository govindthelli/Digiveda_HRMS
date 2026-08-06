import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { OrganizationUnitType } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { OrganizationUnitsService } from './organization-units.service';
import {
  CreateOrganizationUnitDto,
  OrganizationUnitFilterDto,
  UpdateOrganizationUnitDto,
} from './dto';

type AuthUser = {
  employee?: {
    companyId?: string;
  };
};

@ApiTags('Organization Units')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
@Controller('organization-units')
export class OrganizationUnitsController {
  constructor(private readonly organizationUnitsService: OrganizationUnitsService) {}

  private resolveCompanyId(companyIdFromQuery: string | undefined, user: AuthUser | null): string {
    const companyId = companyIdFromQuery || user?.employee?.companyId;
    if (!companyId) {
      throw new BadRequestException('companyId is required');
    }
    return companyId;
  }

  @Post()
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Create organization unit' })
  @ApiResponse({ status: 201, description: 'Organization unit created' })
  create(@Body() dto: CreateOrganizationUnitDto) {
    return this.organizationUnitsService.create(dto);
  }

  @Get()
  @ApiOperation({ summary: 'List organization units' })
  @ApiQuery({ name: 'companyId', required: false })
  findAll(@Query() query: OrganizationUnitFilterDto, @CurrentUser() user: AuthUser | null) {
    const companyId = this.resolveCompanyId(query.companyId, user);
    return this.organizationUnitsService.findAll(companyId, query);
  }

  @Get('tree')
  @ApiOperation({ summary: 'Get organization unit tree' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'unitType', required: false, enum: OrganizationUnitType })
  getTree(
    @Query('companyId') companyIdFromQuery: string | undefined,
    @Query('unitType') unitType: OrganizationUnitType | undefined,
    @CurrentUser() user: AuthUser | null
  ) {
    const companyId = this.resolveCompanyId(companyIdFromQuery, user);
    return this.organizationUnitsService.getTree(companyId, unitType);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get organization unit by ID' })
  findOne(@Param('id') id: string) {
    return this.organizationUnitsService.findOne(id);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Update organization unit' })
  update(@Param('id') id: string, @Body() dto: UpdateOrganizationUnitDto) {
    return this.organizationUnitsService.update(id, dto);
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Delete organization unit (soft delete when children exist)' })
  remove(@Param('id') id: string) {
    return this.organizationUnitsService.remove(id);
  }
}
