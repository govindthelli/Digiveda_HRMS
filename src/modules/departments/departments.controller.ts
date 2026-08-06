import {
  BadRequestException,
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
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { DepartmentsService } from './departments.service';
import { CreateDepartmentDto } from './dto/create-department.dto';
import { UpdateDepartmentDto } from './dto/update-department.dto';
import { PaginationDto } from '../../common/dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';

type AuthUser = {
  employee?: {
    companyId?: string;
  };
};

const ORGANIZATION_READ_ROLES = [
  'SUPER_ADMIN',
  'ADMIN',
  'HR_ADMIN',
  'HR_MANAGER',
  'MANAGER',
  'EMPLOYEE',
  'FINANCE_ADMIN',
  'FINANCE_MANAGER',
  'L&D_MANAGER',
];

@ApiTags('Departments')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('SUPER_ADMIN', 'HR_ADMIN')
@Controller('departments')
export class DepartmentsController {
  constructor(private readonly departmentsService: DepartmentsService) {}

  private resolveCompanyId(companyIdFromQuery: string | undefined, user: AuthUser | null) {
    const resolvedCompanyId = companyIdFromQuery || user?.employee?.companyId;

    if (!resolvedCompanyId) {
      throw new BadRequestException('companyId is required');
    }

    return resolvedCompanyId;
  }

  @Post()
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Create a new department' })
  @ApiResponse({ status: 201, description: 'Department created successfully' })
  create(@Body() createDepartmentDto: CreateDepartmentDto) {
    return this.departmentsService.create(createDepartmentDto);
  }

  @Get()
  @Roles(...ORGANIZATION_READ_ROLES)
  @ApiOperation({ summary: 'Get all departments for a company' })
  @ApiQuery({
    name: 'companyId',
    required: false,
    description: 'Company ID (optional for authenticated users)',
  })
  @ApiResponse({ status: 200, description: 'List of departments' })
  findAll(
    @Query() query: PaginationDto & { companyId?: string },
    @CurrentUser() user: AuthUser | null
  ) {
    const { companyId, page, limit, search, sortBy, sortOrder } = query;
    return this.departmentsService.findAll(this.resolveCompanyId(companyId, user), {
      page,
      limit,
      search,
      sortBy,
      sortOrder,
    });
  }

  @Get('tree')
  @Roles(...ORGANIZATION_READ_ROLES)
  @ApiOperation({ summary: 'Get department tree structure' })
  @ApiQuery({
    name: 'companyId',
    required: false,
    description: 'Company ID (optional for authenticated users)',
  })
  @ApiResponse({ status: 200, description: 'Department tree' })
  getTree(@Query('companyId') companyId: string | undefined, @CurrentUser() user: AuthUser | null) {
    return this.departmentsService.getTree(this.resolveCompanyId(companyId, user));
  }

  @Get(':id')
  @Roles(...ORGANIZATION_READ_ROLES)
  @ApiOperation({ summary: 'Get department by ID' })
  @ApiResponse({ status: 200, description: 'Department details' })
  findOne(@Param('id') id: string) {
    return this.departmentsService.findOne(id);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Update department' })
  @ApiResponse({ status: 200, description: 'Department updated successfully' })
  update(@Param('id') id: string, @Body() updateDepartmentDto: UpdateDepartmentDto) {
    return this.departmentsService.update(id, updateDepartmentDto);
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Delete department' })
  @ApiResponse({ status: 200, description: 'Department deleted successfully' })
  remove(@Param('id') id: string) {
    return this.departmentsService.remove(id);
  }
}
