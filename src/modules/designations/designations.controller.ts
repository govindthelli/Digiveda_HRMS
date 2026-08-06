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
import { DesignationsService } from './designations.service';
import { CreateDesignationDto, UpdateDesignationDto } from './dto';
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

@ApiTags('Designations')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('SUPER_ADMIN', 'HR_ADMIN')
@Controller('designations')
export class DesignationsController {
  constructor(private readonly designationsService: DesignationsService) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Create designation' })
  create(@Body() createDesignationDto: CreateDesignationDto) {
    return this.designationsService.create(createDesignationDto);
  }

  @Get()
  @Roles(...ORGANIZATION_READ_ROLES)
  @ApiOperation({ summary: 'Get all designations' })
  @ApiQuery({ name: 'companyId', required: true })
  findAll(@Query() query: CompanyPaginationDto) {
    const { companyId, page, limit, search, sortBy, sortOrder } = query;
    return this.designationsService.findAll(companyId, { page, limit, search, sortBy, sortOrder });
  }

  @Get(':id')
  @Roles(...ORGANIZATION_READ_ROLES)
  @ApiOperation({ summary: 'Get designation by ID' })
  findOne(@Param('id') id: string) {
    return this.designationsService.findOne(id);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Update designation' })
  update(@Param('id') id: string, @Body() updateDesignationDto: UpdateDesignationDto) {
    return this.designationsService.update(id, updateDesignationDto);
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Delete designation' })
  remove(@Param('id') id: string) {
    return this.designationsService.remove(id);
  }
}
