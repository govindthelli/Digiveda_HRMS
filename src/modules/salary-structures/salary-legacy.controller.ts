import { Controller, Get, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { SalaryStructuresService } from './salary-structures.service';

@ApiTags('Salary Structures (Legacy)')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
@Controller()
export class SalaryLegacyController {
  constructor(private readonly service: SalaryStructuresService) {}

  @Get('salary-components')
  @ApiOperation({ summary: 'Legacy route: get salary components' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'type', required: false, enum: ['EARNING', 'DEDUCTION', 'REIMBURSEMENT'] })
  findAllComponentsLegacy(
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('type') type?: string
  ) {
    return this.service.findAllComponents(companyId, type);
  }

  @Get('salary-structures')
  @ApiOperation({ summary: 'Legacy route: get salary structures' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'gradeId', required: false })
  findAllStructuresLegacy(
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('gradeId') gradeId?: string
  ) {
    return this.service.findAllStructures(companyId, gradeId);
  }

  @Get('salary-structures/components')
  @ApiOperation({ summary: 'Legacy route: get salary components for salary-structures UI' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'type', required: false, enum: ['EARNING', 'DEDUCTION', 'REIMBURSEMENT'] })
  findAllComponentsViaStructureLegacy(
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('type') type?: string
  ) {
    return this.service.findAllComponents(companyId, type);
  }
}
