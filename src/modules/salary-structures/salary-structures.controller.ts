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
  ForbiddenException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { SalaryStructuresService } from './salary-structures.service';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '@common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import {
  CreateSalaryComponentDto,
  UpdateSalaryComponentDto,
  CreateSalaryStructureDto,
  UpdateSalaryStructureDto,
  AddStructureComponentDto,
  AssignEmployeeSalaryDto,
  UpdateEmployeeSalaryDto,
} from './dto';

@ApiTags('Salary Structures')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('salary')
export class SalaryStructuresController {
  constructor(private readonly service: SalaryStructuresService) {}

  // ============================================
  // SALARY COMPONENTS
  // ============================================

  @Post('components')
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Create a new salary component' })
  createComponent(@Body() dto: CreateSalaryComponentDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.createComponent(dto, user?.id);
  }

  @Get('components')
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Get all salary components for a company' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'type', required: false, enum: ['EARNING', 'DEDUCTION', 'REIMBURSEMENT'] })
  findAllComponents(
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('type') type?: string
  ) {
    return this.service.findAllComponents(companyId, type);
  }

  @Get('components/:id')
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Get a salary component by ID' })
  findComponentById(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.findComponentById(id);
  }

  @Put('components/:id')
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Update a salary component' })
  updateComponent(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSalaryComponentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.updateComponent(id, dto, user?.id);
  }

  @Delete('components/:id')
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Delete (soft) a salary component' })
  deleteComponent(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.deleteComponent(id, user?.id);
  }

  // ============================================
  // SALARY STRUCTURES
  // ============================================

  @Post('structures')
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Create a new salary structure' })
  createStructure(@Body() dto: CreateSalaryStructureDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.createStructure(dto, user?.id);
  }

  @Get('structures')
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Get all salary structures for a company' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'gradeId', required: false })
  findAllStructures(
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('gradeId') gradeId?: string
  ) {
    return this.service.findAllStructures(companyId, gradeId);
  }

  @Get('structures/:id')
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Get a salary structure by ID' })
  findStructureById(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.findStructureById(id);
  }

  @Put('structures/:id')
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Update a salary structure' })
  updateStructure(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSalaryStructureDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.updateStructure(id, dto, user?.id);
  }

  @Delete('structures/:id')
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Delete (soft) a salary structure' })
  deleteStructure(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.deleteStructure(id, user?.id);
  }

  // ============================================
  // STRUCTURE COMPONENTS
  // ============================================

  @Post('structures/:id/components')
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Add a component to a salary structure' })
  addComponentToStructure(
    @Param('id', ParseUUIDPipe) structureId: string,
    @Body() dto: AddStructureComponentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.addComponentToStructure(structureId, dto, user?.id);
  }

  @Put('structures/:structureId/components/:componentId')
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Update a component in a salary structure' })
  updateStructureComponent(
    @Param('structureId', ParseUUIDPipe) structureId: string,
    @Param('componentId', ParseUUIDPipe) componentId: string,
    @Body() dto: AddStructureComponentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.updateStructureComponent(structureId, componentId, dto, user?.id);
  }

  @Delete('structures/:structureId/components/:componentId')
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Remove a component from a salary structure' })
  removeComponentFromStructure(
    @Param('structureId', ParseUUIDPipe) structureId: string,
    @Param('componentId', ParseUUIDPipe) componentId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.removeComponentFromStructure(structureId, componentId, user?.id);
  }

  // ============================================
  // EMPLOYEE SALARY
  // ============================================

  @Post('employee-salary')
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Assign or update salary for an employee' })
  assignSalary(@Body() dto: AssignEmployeeSalaryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.assignSalary(dto, resolveTenantScopeCompanyId(user), user?.id);
  }

  @Get('employee-salary')
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Get current employee salaries for a company' })
  @ApiQuery({ name: 'companyId', required: true })
  findCompanyEmployeeSalaries(
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    this.assertCompanyScope(user, companyId);
    return this.service.findCompanyEmployeeSalaries(companyId);
  }

  @Get('employee/:employeeId/salaries')
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Get salary history for an employee' })
  findEmployeeSalaries(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.findEmployeeSalaries(employeeId, resolveTenantScopeCompanyId(user));
  }

  @Get('employee/:employeeId/current')
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Get current salary for an employee' })
  findCurrentSalary(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.findCurrentSalary(employeeId, resolveTenantScopeCompanyId(user));
  }

  @Get('employee-salary/:id')
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Get a specific salary record by ID' })
  findEmployeeSalaryById(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.findEmployeeSalaryById(id, resolveTenantScopeCompanyId(user));
  }

  @Put('employee-salary/:id')
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Update an employee salary record' })
  updateEmployeeSalary(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEmployeeSalaryDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.updateEmployeeSalary(
      id,
      dto,
      resolveTenantScopeCompanyId(user),
      user?.id
    );
  }

  // ============================================
  // SALARY CALCULATION
  // ============================================

  @Get('calculate-breakdown')
  @Roles('SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Calculate salary breakdown based on gross and structure' })
  @ApiQuery({ name: 'monthlyGross', required: true, type: Number })
  @ApiQuery({ name: 'structureId', required: true })
  calculateBreakdown(
    @Query('monthlyGross') monthlyGross: number,
    @Query('structureId', ParseUUIDPipe) structureId: string
  ) {
    return this.service.calculateSalaryBreakdown(Number(monthlyGross), structureId);
  }

  /**
   * EmployeeSalary has no companyId column (scoped via employee.companyId) and is not in
   * MULTI_TENANT_MODELS, so a companyId query param is not auto-filtered. Reject one that
   * is outside the actor's tenant; a genuine super-admin (null scope) may target any company.
   */
  private assertCompanyScope(user: AuthenticatedUser, companyId: string) {
    const actorCompanyId = resolveTenantScopeCompanyId(user);
    if (actorCompanyId !== null && companyId !== actorCompanyId) {
      throw new ForbiddenException('Cross-company salary access is not allowed');
    }
  }
}
