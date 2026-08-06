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
  Request,
  UseGuards,
  NotFoundException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { HolidaysService } from './holidays.service';
import { CreateHolidayDto, ImportHolidaysDto, UpdateHolidayDto } from './dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedRequest } from '@common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma';

@ApiTags('Holidays')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('holidays')
export class HolidaysController {
  constructor(
    private readonly holidaysService: HolidaysService,
    private readonly prisma: PrismaService
  ) {}

  @Post()
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create a new holiday (Admin)' })
  create(@Body() dto: CreateHolidayDto) {
    return this.holidaysService.create(dto);
  }

  @Post('bulk')
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Bulk create holidays (Admin)' })
  bulkCreate(@Body() holidays: CreateHolidayDto[]) {
    return this.holidaysService.bulkCreate(holidays);
  }

  @Post('import')
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Import holidays from external/government list payload' })
  importHolidays(@Body() dto: ImportHolidaysDto) {
    return this.holidaysService.importHolidays(dto);
  }

  @Get()
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get all holidays for a company' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'year', required: false, type: Number })
  @ApiQuery({ name: 'locationId', required: false })
  findAll(
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('year') year?: number,
    @Query('locationId') locationId?: string
  ) {
    return this.holidaysService.findAll(companyId, year, locationId);
  }

  @Get('upcoming')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get upcoming holidays' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'locationId', required: false })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  findUpcoming(
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('locationId') locationId?: string,
    @Query('limit') limit?: number
  ) {
    return this.holidaysService.findUpcoming(companyId, locationId, limit);
  }

  @Get('optional-selections/my')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get my optional holiday selections for a company/year' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'year', required: false, type: Number })
  async getMyOptionalHolidaySelections(
    @Request() req: AuthenticatedRequest,
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('year') year?: number
  ) {
    const employee = await this.prisma.employee.findFirst({
      where: { userId: req.user.id },
      select: { id: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee record not found for user');
    }

    return this.holidaysService.getEmployeeOptionalSelections(employee.id, companyId, year);
  }

  @Post(':id/select')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Select an optional holiday for the logged-in employee' })
  async selectOptionalHoliday(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest
  ) {
    const employee = await this.prisma.employee.findFirst({
      where: { userId: req.user.id },
      select: { id: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee record not found for user');
    }
    return this.holidaysService.selectOptionalHoliday(id, employee.id);
  }

  @Delete(':id/select')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({
    summary: 'Deselect a previously chosen optional holiday for the logged-in employee',
  })
  async deselectOptionalHoliday(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest
  ) {
    const employee = await this.prisma.employee.findFirst({
      where: { userId: req.user.id },
      select: { id: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee record not found for user');
    }
    return this.holidaysService.deselectOptionalHoliday(id, employee.id);
  }

  @Get(':id')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get a holiday by ID' })
  findById(@Param('id', ParseUUIDPipe) id: string) {
    return this.holidaysService.findById(id);
  }

  @Put(':id')
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update a holiday' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateHolidayDto) {
    return this.holidaysService.update(id, dto);
  }

  @Delete(':id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Delete (soft) a holiday' })
  delete(@Param('id', ParseUUIDPipe) id: string) {
    return this.holidaysService.delete(id);
  }
}
