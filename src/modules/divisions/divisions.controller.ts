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
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { DivisionsService } from './divisions.service';
import { CreateDivisionDto, UpdateDivisionDto } from './dto';
import { CompanyPaginationDto } from '../../common/dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';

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

@ApiTags('Divisions')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('SUPER_ADMIN', 'HR_ADMIN')
@Controller('divisions')
export class DivisionsController {
  constructor(private readonly divisionsService: DivisionsService) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Create division' })
  create(@Body() createDivisionDto: CreateDivisionDto) {
    return this.divisionsService.create(createDivisionDto);
  }

  @Get()
  @Roles(...ORGANIZATION_READ_ROLES)
  @ApiOperation({ summary: 'Get all divisions' })
  @ApiQuery({ name: 'companyId', required: true })
  findAll(@Query() query: CompanyPaginationDto) {
    const { companyId, page, limit, search, sortBy, sortOrder } = query;
    return this.divisionsService.findAll(companyId, { page, limit, search, sortBy, sortOrder });
  }

  @Get('tree')
  @Roles(...ORGANIZATION_READ_ROLES)
  @ApiOperation({ summary: 'Get division tree' })
  @ApiQuery({ name: 'companyId', required: true })
  getTree(@Query('companyId') companyId: string) {
    return this.divisionsService.getTree(companyId);
  }

  @Get(':id')
  @Roles(...ORGANIZATION_READ_ROLES)
  @ApiOperation({ summary: 'Get division by ID' })
  findOne(@Param('id') id: string) {
    return this.divisionsService.findOne(id);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Update division' })
  update(@Param('id') id: string, @Body() updateDivisionDto: UpdateDivisionDto) {
    return this.divisionsService.update(id, updateDivisionDto);
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Delete division' })
  remove(@Param('id') id: string) {
    return this.divisionsService.remove(id);
  }
}
