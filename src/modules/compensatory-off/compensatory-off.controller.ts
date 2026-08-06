import {
  Controller,
  Get,
  Post,
  Put,
  Body,
  Param,
  Query,
  Request,
  ParseUUIDPipe,
  ParseIntPipe,
  DefaultValuePipe,
  UseGuards,
  NotFoundException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { AuthenticatedRequest } from '@common/interfaces/authenticated-request.interface';
import { CompensatoryOffService } from './compensatory-off.service';
import {
  CreateCompOffDto,
  UpdateCompOffDto,
  ApproveCompOffDto,
  UtilizeCompOffDto,
  ProcessCompOffExpiryAlertsDto,
} from './dto';
import { CompOffStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';

@ApiTags('Compensatory Off')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller(['comp-offs', 'compensatory-off'])
export class CompensatoryOffController {
  constructor(
    private readonly compOffService: CompensatoryOffService,
    private readonly prisma: PrismaService
  ) {}

  // ============================================
  // CREATE COMP-OFF
  // ============================================

  @Post()
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create a new comp-off (when employee works on holiday/weekend)' })
  create(@Body() dto: CreateCompOffDto, @Request() req: AuthenticatedRequest) {
    return this.compOffService.create(dto, req.user);
  }

  @Get()
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Legacy route: list comp-offs (employee or company scope)' })
  @ApiQuery({ name: 'companyId', required: false })
  @ApiQuery({ name: 'status', required: false, enum: CompOffStatus })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async findAll(
    @Request() req: AuthenticatedRequest,
    @Query('companyId') companyId?: string,
    @Query('status') status?: CompOffStatus,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page?: number,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit?: number
  ) {
    if (companyId) {
      return this.compOffService.findByCompany(companyId, req.user, status, page, limit);
    }
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.compOffService.findByEmployee(employeeId, req.user, status);
  }

  // ============================================
  // EMPLOYEE ENDPOINTS
  // ============================================

  @Get('my')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get my comp-offs' })
  @ApiQuery({ name: 'status', required: false, enum: CompOffStatus })
  async getMyCompOffs(
    @Request() req: AuthenticatedRequest,
    @Query('status') status?: CompOffStatus
  ) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.compOffService.findByEmployee(employeeId, req.user, status);
  }

  @Get('my/available')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get my available (unused) comp-offs' })
  async getMyAvailableCompOffs(@Request() req: AuthenticatedRequest) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.compOffService.findAvailable(employeeId);
  }

  @Get('my/stats')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get my comp-off statistics' })
  async getMyStats(@Request() req: AuthenticatedRequest) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.compOffService.getEmployeeStats(employeeId, req.user);
  }

  @Post(':id/cancel')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Cancel my comp-off' })
  async cancelMyCompOff(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest
  ) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.compOffService.cancel(id, employeeId);
  }

  // ============================================
  // MANAGER ENDPOINTS
  // ============================================

  @Get('pending-approvals')
  @Roles('MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get pending comp-off approvals for my reportees' })
  async getPendingApprovals(@Request() req: AuthenticatedRequest) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.compOffService.findPendingApprovals(employeeId);
  }

  @Post(':id/approve')
  @Roles('MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Approve or reject a comp-off request' })
  async approveCompOff(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: ApproveCompOffDto
  ) {
    return this.compOffService.approve(id, req.user.id, dto);
  }

  // ============================================
  // HR / ADMIN ENDPOINTS
  // ============================================

  @Get('company/:companyId')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get all comp-offs for a company (HR/Admin)' })
  @ApiQuery({ name: 'status', required: false, enum: CompOffStatus })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  getByCompany(
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Request() req: AuthenticatedRequest,
    @Query('status') status?: CompOffStatus,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page?: number,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit?: number
  ) {
    return this.compOffService.findByCompany(companyId, req.user, status, page, limit);
  }

  @Get('employee/:employeeId')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get comp-offs for a specific employee (HR/Manager)' })
  @ApiQuery({ name: 'status', required: false, enum: CompOffStatus })
  getByEmployee(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Request() req: AuthenticatedRequest,
    @Query('status') status?: CompOffStatus
  ) {
    return this.compOffService.findByEmployee(employeeId, req.user, status);
  }

  @Get('employee/:employeeId/stats')
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get comp-off statistics for an employee' })
  getEmployeeStats(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Request() req: AuthenticatedRequest
  ) {
    return this.compOffService.getEmployeeStats(employeeId, req.user);
  }

  // ============================================
  // COMP-OFF CRUD
  // ============================================

  @Get(':id')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get a comp-off by ID' })
  findById(@Param('id', ParseUUIDPipe) id: string, @Request() req: AuthenticatedRequest) {
    return this.compOffService.findById(id, req.user);
  }

  @Put(':id')
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update a comp-off' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCompOffDto) {
    return this.compOffService.update(id, dto);
  }

  @Post(':id/utilize')
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Utilize a comp-off (link to a leave request)' })
  utilize(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UtilizeCompOffDto,
    @Request() req: AuthenticatedRequest
  ) {
    return this.compOffService.utilize(id, dto, req.user);
  }

  // ============================================
  // SCHEDULED JOBS
  // ============================================

  @Post('process-expired')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'Process and mark expired comp-offs (scheduled job)' })
  processExpired() {
    return this.compOffService.processExpiredCompOffs();
  }

  @Post('process-expiry-alerts')
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Send comp-off expiry alerts for upcoming lapses' })
  processExpiryAlerts(
    @Body() dto: ProcessCompOffExpiryAlertsDto,
    @Request() req: AuthenticatedRequest
  ) {
    return this.compOffService.processExpiryAlerts(dto, req.user);
  }

  // ============================================
  // HELPER METHODS
  // ============================================

  private async getEmployeeIdFromUser(userId: string): Promise<string> {
    const employee = await this.prisma.employee.findFirst({
      where: { userId },
    });
    if (!employee) {
      throw new NotFoundException('Employee record not found for user');
    }
    return employee.id;
  }
}
