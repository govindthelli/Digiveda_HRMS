import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  Request,
  UseGuards,
  ParseUUIDPipe,
  NotFoundException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import {
  AuthenticatedRequest,
  AuthenticatedUser,
} from '@common/interfaces/authenticated-request.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { LeavesService } from './leaves.service';
import {
  CreateLeaveTypeDto,
  UpdateLeaveTypeDto,
  ApplyLeaveDto,
  ApproveLeaveDto,
  BulkApproveLeaveDto,
  LeaveCalendarQueryDto,
  LeaveCalendarExportDto,
  LeaveReportQueryDto,
  RequestLeaveEncashmentDto,
  ApproveLeaveEncashmentDto,
  PayLeaveEncashmentDto,
  ProcessLeaveAccrualDto,
  ProcessCarryForwardDto,
  ProcessLeaveLapseDto,
  LeaveBalanceYearQueryDto,
  ApprovalHistoryQueryDto,
} from './dto';
import { LeaveStatus } from '@prisma/client';
import {
  AddLeaveSchemeTypeDto,
  AssignLeaveSchemeDto,
  CreateLeaveSchemeDto,
  ForwardLeaveDto,
  GrantLeaveDaysDto,
  LockLeaveYearDto,
} from './dto/leave-phase.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PrismaService } from '../../common/prisma';

@ApiTags('Leaves')
@ApiBearerAuth()
@Controller('leaves')
export class LeavesController {
  constructor(
    private readonly leavesService: LeavesService,
    private readonly prisma: PrismaService
  ) {}

  // ============================================
  // LEAVE TYPES ENDPOINTS
  // ============================================

  @Post('types')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create a new leave type (HR/Admin)' })
  createLeaveType(@Body() dto: CreateLeaveTypeDto) {
    return this.leavesService.createLeaveType(dto);
  }

  @Get('types')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get all leave types for a company' })
  @ApiQuery({ name: 'companyId', required: true })
  findAllLeaveTypes(@Query('companyId', ParseUUIDPipe) companyId: string) {
    return this.leavesService.findAllLeaveTypes(companyId);
  }

  @Get('types/:id')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get a leave type by ID' })
  findLeaveTypeById(@Param('id', ParseUUIDPipe) id: string) {
    return this.leavesService.findLeaveTypeById(id);
  }

  @Put('types/:id')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update a leave type' })
  updateLeaveType(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateLeaveTypeDto) {
    return this.leavesService.updateLeaveType(id, dto);
  }

  @Delete('types/:id')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Delete (soft) a leave type' })
  deleteLeaveType(@Param('id', ParseUUIDPipe) id: string) {
    return this.leavesService.deleteLeaveType(id);
  }

  // ============================================
  // LEAVE APPLICATION ENDPOINTS
  // ============================================

  @Post('apply')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Apply for leave' })
  async applyLeave(@Request() req: AuthenticatedRequest, @Body() dto: ApplyLeaveDto) {
    // Get employee ID from the logged-in user
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.leavesService.applyLeave(employeeId, dto);
  }

  @Post('apply/on-behalf/:employeeId')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Apply leave on behalf of an employee' })
  async applyLeaveOnBehalf(
    @Request() req: AuthenticatedRequest,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Body() dto: ApplyLeaveDto
  ) {
    const actorEmployeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.leavesService.applyLeaveOnBehalf(actorEmployeeId, employeeId, dto);
  }

  @Get('my-leaves')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get my leave requests' })
  @ApiQuery({ name: 'status', required: false, enum: LeaveStatus })
  async getMyLeaves(@Request() req: AuthenticatedRequest, @Query('status') status?: LeaveStatus) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.leavesService.getMyLeaves(employeeId, status);
  }

  @Get('employee/:employeeId')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('leave.request.read')
  @ApiOperation({ summary: 'Get leave requests for a specific employee' })
  @ApiQuery({ name: 'status', required: false, enum: LeaveStatus })
  getEmployeeLeaves(
    @CurrentUser() user: AuthenticatedUser,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Query('status') status?: LeaveStatus
  ) {
    return this.leavesService.getEmployeeLeaves(employeeId, status, user);
  }

  @Post(':id/cancel')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Cancel a leave request' })
  async cancelLeave(@Param('id', ParseUUIDPipe) id: string, @Request() req: AuthenticatedRequest) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.leavesService.cancelLeave(id, employeeId);
  }

  // ============================================
  // LEAVE APPROVAL ENDPOINTS
  // ============================================

  @Get('pending-approvals')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('leave.request.read')
  @ApiOperation({ summary: 'Get pending leave approvals (for managers)' })
  getPendingApprovals(@Request() req: AuthenticatedRequest) {
    return this.leavesService.getPendingApprovals(req.user.id);
  }

  @Get('approvals/history')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get approval history for the logged-in approver' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  getApprovalHistory(
    @Request() req: AuthenticatedRequest,
    @Query() query: ApprovalHistoryQueryDto
  ) {
    return this.leavesService.getApprovalHistory(req.user.id, query.limit ?? 20);
  }

  @Post(':id/forward')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('leave.request.approve')
  @ApiOperation({ summary: 'Send a pending leave to another approver in the company' })
  forwardLeave(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: ForwardLeaveDto
  ) {
    return this.leavesService.forwardLeave(req.user.id, id, dto);
  }

  @Post(':id/approve')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('leave.request.approve')
  @ApiOperation({ summary: 'Approve or reject a leave request (manager)' })
  approveLeave(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: ApproveLeaveDto
  ) {
    return this.leavesService.approveLeave(id, req.user.id, dto);
  }

  @Post('approvals/bulk')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Bulk approve/reject leave requests' })
  bulkApproveLeaves(@Request() req: AuthenticatedRequest, @Body() dto: BulkApproveLeaveDto) {
    return this.leavesService.bulkApproveLeaves(req.user.id, dto);
  }

  // ============================================
  // LEAVE BALANCE ENDPOINTS
  // ============================================

  @Get('card')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'My leave card for a year' })
  async getMyLeaveCard(
    @Request() req: AuthenticatedRequest,
    @Query() query: LeaveBalanceYearQueryDto
  ) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.leavesService.getLeaveCard(employeeId, query.year);
  }

  @Get('card/:employeeId')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('leave.request.read')
  @ApiOperation({ summary: 'Leave card for one person' })
  getEmployeeLeaveCard(
    @CurrentUser() user: AuthenticatedUser,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Query() query: LeaveBalanceYearQueryDto
  ) {
    return this.leavesService.getLeaveCard(employeeId, query.year, user);
  }

  @Get('policy/carry-forward-preview')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Preview carry-forward without writing balances' })
  previewCarryForward(
    @CurrentUser() user: AuthenticatedUser,
    @Query('fromYear') fromYear?: string,
    @Query('toYear') toYear?: string
  ) {
    return this.leavesService.previewCarryForward(
      user,
      fromYear ? Number(fromYear) : undefined,
      toYear ? Number(toYear) : undefined
    );
  }

  @Get('schemes')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('leave.scheme.read')
  @ApiOperation({ summary: 'List leave schemes' })
  listLeaveSchemes(@CurrentUser() user: AuthenticatedUser) {
    return this.leavesService.listLeaveSchemes(user);
  }

  @Post('schemes')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('leave.scheme.manage')
  @ApiOperation({ summary: 'Create a leave scheme' })
  createLeaveScheme(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateLeaveSchemeDto) {
    return this.leavesService.createLeaveScheme(user, dto);
  }

  @Post('schemes/:id/types')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('leave.scheme.manage')
  @ApiOperation({ summary: 'Add a leave type to a scheme' })
  addLeaveSchemeType(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddLeaveSchemeTypeDto
  ) {
    return this.leavesService.addLeaveSchemeType(user, id, dto.leaveTypeId);
  }

  @Post('schemes/:id/assignments')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('leave.scheme.manage')
  @ApiOperation({ summary: 'Assign a scheme to a department, grade, or person' })
  assignLeaveScheme(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignLeaveSchemeDto
  ) {
    return this.leavesService.assignLeaveScheme(user, id, dto);
  }

  @Post('grants')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('leave.balance.grant')
  @ApiOperation({ summary: 'Grant or deduct leave days with a reason' })
  grantLeaveDays(@CurrentUser() user: AuthenticatedUser, @Body() dto: GrantLeaveDaysDto) {
    return this.leavesService.grantLeaveDays(user, dto);
  }

  @Get('policy/year-lock')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('leave.year.lock')
  @ApiOperation({ summary: 'See whether a leave year is locked' })
  getLeaveYearLock(@CurrentUser() user: AuthenticatedUser, @Query('year') year?: string) {
    return this.leavesService.getLeaveYearLock(user, year ? Number(year) : new Date().getFullYear());
  }

  @Post('policy/year-lock')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('leave.year.lock')
  @ApiOperation({ summary: 'Lock a leave year so carry-forward will not run' })
  lockLeaveYear(@CurrentUser() user: AuthenticatedUser, @Body() dto: LockLeaveYearDto) {
    return this.leavesService.lockLeaveYear(user, dto.year);
  }

  @Get('balance')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get my leave balances' })
  @ApiQuery({ name: 'year', required: false, type: Number })
  async getMyBalances(
    @Request() req: AuthenticatedRequest,
    @Query() query: LeaveBalanceYearQueryDto
  ) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.leavesService.getLeaveBalances(employeeId, query.year);
  }

  @Get('balance/:employeeId')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get leave balances for an employee (HR/Manager)' })
  @ApiQuery({ name: 'year', required: false, type: Number })
  getEmployeeBalances(
    @CurrentUser() user: AuthenticatedUser,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Query() query: LeaveBalanceYearQueryDto
  ) {
    return this.leavesService.getLeaveBalances(employeeId, query.year, user);
  }

  // ============================================
  // CALENDAR ENDPOINTS
  // ============================================

  @Get('calendar/personal')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get personal leave calendar with balances and holidays' })
  async getPersonalCalendar(
    @Request() req: AuthenticatedRequest,
    @Query() query: LeaveCalendarQueryDto
  ) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.leavesService.getPersonalCalendar(employeeId, query);
  }

  @Get('calendar/team')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get team leave calendar with conflict and capacity data' })
  async getTeamCalendar(
    @Request() req: AuthenticatedRequest,
    @Query() query: LeaveCalendarQueryDto
  ) {
    const managerEmployeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.leavesService.getTeamCalendar(managerEmployeeId, query);
  }

  @Get('calendar/organization')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get organization leave calendar and heat map data' })
  getOrganizationCalendar(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: LeaveCalendarQueryDto
  ) {
    return this.leavesService.getOrganizationCalendar(query, user);
  }

  @Get('calendar/export')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Export personal leave calendar (ICAL/JSON)' })
  async exportCalendar(
    @Request() req: AuthenticatedRequest,
    @Query() query: LeaveCalendarExportDto
  ) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.leavesService.exportCalendar(employeeId, query);
  }

  @Get('calendar/team/export')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Export team leave calendar (ICAL/JSON)' })
  async exportTeamCalendar(
    @Request() req: AuthenticatedRequest,
    @Query() query: LeaveCalendarExportDto
  ) {
    const managerEmployeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.leavesService.exportTeamCalendar(managerEmployeeId, query);
  }

  // ============================================
  // REPORT ENDPOINTS
  // ============================================

  @Get('reports/balance')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Leave balance report' })
  getLeaveBalanceReport(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: LeaveReportQueryDto
  ) {
    return this.leavesService.getLeaveBalanceReport(query, user);
  }

  @Get('reports/utilization')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Leave utilization report' })
  getLeaveUtilizationReport(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: LeaveReportQueryDto
  ) {
    return this.leavesService.getLeaveUtilizationReport(query, user);
  }

  @Get('reports/trend')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Leave trend report' })
  getLeaveTrendReport(@CurrentUser() user: AuthenticatedUser, @Query() query: LeaveReportQueryDto) {
    return this.leavesService.getLeaveTrendReport(query, user);
  }

  @Get('reports/absenteeism')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Absenteeism report' })
  getAbsenteeismReport(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: LeaveReportQueryDto
  ) {
    return this.leavesService.getAbsenteeismReport(query, user);
  }

  @Get('reports/liability')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Leave liability report for finance' })
  getLeaveLiabilityReport(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: LeaveReportQueryDto
  ) {
    return this.leavesService.getLeaveLiabilityReport(query, user);
  }

  @Get('reports/encashment')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Leave encashment report' })
  getLeaveEncashmentReport(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: LeaveReportQueryDto
  ) {
    return this.leavesService.getLeaveEncashmentReport(query, user);
  }

  @Get('reports/department-analysis')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Department-wise leave analysis report' })
  getDepartmentLeaveAnalysisReport(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: LeaveReportQueryDto
  ) {
    return this.leavesService.getDepartmentLeaveAnalysisReport(query, user);
  }

  @Get('reports/approval-tat')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Leave approval TAT report' })
  getApprovalTatReport(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: LeaveReportQueryDto
  ) {
    return this.leavesService.getApprovalTatReport(query, user);
  }

  // ============================================
  // POLICY PROCESSING ENDPOINTS
  // ============================================

  @Post('policy/process-accruals')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Process leave accruals for monthly/quarterly/yearly policies' })
  processLeaveAccruals(@Body() dto: ProcessLeaveAccrualDto) {
    return this.leavesService.processLeaveAccruals(dto);
  }

  @Post('policy/process-carry-forward')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Process leave carry-forward to next year' })
  processCarryForward(@Body() dto: ProcessCarryForwardDto) {
    return this.leavesService.processCarryForward(dto);
  }

  @Post('policy/process-lapse')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Process lapsed leave balances based on expiry rules' })
  processLeaveLapse(@Body() dto: ProcessLeaveLapseDto) {
    return this.leavesService.processLeaveLapse(dto);
  }

  // ============================================
  // LEAVE ENCASHMENT ENDPOINTS
  // ============================================

  @Post('encashments/request')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Request leave encashment' })
  async requestLeaveEncashment(
    @Request() req: AuthenticatedRequest,
    @Body() dto: RequestLeaveEncashmentDto
  ) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.leavesService.requestLeaveEncashment(employeeId, dto);
  }

  @Get('encashments/my')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get my leave encashment requests' })
  async getMyEncashments(
    @Request() req: AuthenticatedRequest,
    @Query() query: LeaveBalanceYearQueryDto
  ) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.leavesService.getMyEncashments(employeeId, query.year);
  }

  @Get('encashments/company/:companyId')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get company leave encashment requests' })
  getCompanyEncashments(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Query() query: LeaveBalanceYearQueryDto
  ) {
    return this.leavesService.getCompanyEncashments(companyId, query.year, user);
  }

  @Post('encashments/:id/approve')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Approve or reject leave encashment request' })
  approveLeaveEncashment(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: ApproveLeaveEncashmentDto
  ) {
    return this.leavesService.approveLeaveEncashment(id, req.user.id, dto);
  }

  @Post('encashments/:id/pay')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Mark leave encashment payout as paid' })
  payLeaveEncashment(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: PayLeaveEncashmentDto
  ) {
    return this.leavesService.payLeaveEncashment(id, req.user.id, dto);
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
