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
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { ShiftsService } from './shifts.service';
import {
  CreateShiftDto,
  UpdateShiftDto,
  AssignShiftDto,
  BulkAssignShiftDto,
  SaveRosterDayDto,
  ClearRosterDayDto,
} from './dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';

@ApiTags('Shifts')
@ApiBearerAuth()
@Controller('shifts')
export class ShiftsController {
  constructor(private readonly shiftsService: ShiftsService) {}

  @Post('rotations/apply')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.scheme.manage')
  @ApiOperation({ summary: 'Apply this week of each rotating assignment in the company' })
  applyRotations(@CurrentUser() user: AuthenticatedUser) {
    const companyId = String(user.employee?.companyId || user.companyId || '');
    return this.shiftsService.applyShiftRotations(new Date(), companyId || undefined);
  }

  @Post()
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create a new shift' })
  create(@Body() createShiftDto: CreateShiftDto) {
    return this.shiftsService.create(createShiftDto);
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get all shifts for a company' })
  findAll(
    @Query('companyId') companyId: string,
    @Query('includeInactive') includeInactive?: string
  ) {
    return this.shiftsService.findAll(companyId, includeInactive === 'true');
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update a shift' })
  update(@Param('id') id: string, @Body() updateShiftDto: UpdateShiftDto) {
    return this.shiftsService.update(id, updateShiftDto);
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Delete a shift (soft delete)' })
  remove(@Param('id') id: string) {
    return this.shiftsService.remove(id);
  }

  @Post('assign')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.shift.assign')
  @ApiOperation({ summary: 'Assign shift to an employee' })
  assignToEmployee(@Body() assignShiftDto: AssignShiftDto, @CurrentUser() user: AuthenticatedUser) {
    return this.shiftsService.assignToEmployee(assignShiftDto, user);
  }

  @Get(':id/employees')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.shift.read')
  @ApiOperation({ summary: 'Get all employees in a shift' })
  getShiftEmployees(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.shiftsService.getShiftEmployees(id, user);
  }

  @Get('employee/:employeeId/current')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.shift.read')
  @ApiOperation({ summary: 'Get current shift for an employee' })
  getEmployeeCurrentShift(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.shiftsService.getEmployeeCurrentShift(employeeId, user);
  }

  @Post(':id/bulk-assign')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.shift.assign')
  @ApiOperation({ summary: 'Bulk assign shift to multiple employees' })
  bulkAssign(
    @Param('id') id: string,
    @Body() body: BulkAssignShiftDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.shiftsService.bulkAssignShift(id, body.employeeIds, body.effectiveFrom, user);
  }

  @Get('calendar/view')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get shift calendar for date range' })
  getShiftCalendar(
    @CurrentUser() user: AuthenticatedUser,
    @Query('companyId') companyId: string,
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string
  ) {
    return this.shiftsService.getShiftCalendar(
      companyId,
      new Date(startDate),
      new Date(endDate),
      user
    );
  }

  @Post('swap-requests')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create a shift swap request' })
  createSwapRequest(
    @CurrentUser() user: AuthenticatedUser,
    @Body()
    body: {
      requesterEmployeeId: string;
      targetEmployeeId?: string;
      fromShiftId: string;
      toShiftId: string;
      swapDate: string;
      reason?: string;
    }
  ) {
    return this.shiftsService.createSwapRequest(
      {
        ...body,
        swapDate: new Date(body.swapDate),
      },
      user
    );
  }

  @Get('swap-requests')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List shift swap requests' })
  findSwapRequests(
    @CurrentUser() user: AuthenticatedUser,
    @Query('companyId') companyId?: string,
    @Query('requesterEmployeeId') requesterEmployeeId?: string,
    @Query('status') status?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'
  ) {
    return this.shiftsService.findSwapRequests(
      {
        companyId,
        requesterEmployeeId,
        status,
      },
      user
    );
  }

  @Patch('swap-requests/:id/approve')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Approve a shift swap request' })
  approveSwapRequest(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body('approverId') approverId: string,
    @Body('comments') comments?: string
  ) {
    return this.shiftsService.approveSwapRequest(id, approverId, comments, user);
  }

  @Patch('swap-requests/:id/reject')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Reject a shift swap request' })
  rejectSwapRequest(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body('approverId') approverId: string,
    @Body('comments') comments?: string
  ) {
    return this.shiftsService.rejectSwapRequest(id, approverId, comments, user);
  }

  @Post('bid-requests')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create a shift bid request' })
  createBidRequest(
    @CurrentUser() user: AuthenticatedUser,
    @Body()
    body: {
      employeeId: string;
      shiftId: string;
      bidDate: string;
      bidPriority?: number;
      reason?: string;
    }
  ) {
    return this.shiftsService.createBidRequest(
      {
        ...body,
        bidDate: new Date(body.bidDate),
      },
      user
    );
  }

  @Get('bid-requests')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'List shift bid requests' })
  findBidRequests(
    @CurrentUser() user: AuthenticatedUser,
    @Query('companyId') companyId?: string,
    @Query('employeeId') employeeId?: string,
    @Query('status') status?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'
  ) {
    return this.shiftsService.findBidRequests(
      {
        companyId,
        employeeId,
        status,
      },
      user
    );
  }

  @Get('roster/overrides')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.shift.read')
  @ApiOperation({ summary: 'Roster day overrides, including cleared cells' })
  listRosterOverrides(
    @CurrentUser() user: AuthenticatedUser,
    @Query('from') from: string,
    @Query('to') to: string
  ) {
    return this.shiftsService.listRosterOverrides(user, from, to);
  }

  @Get('roster')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.shift.read')
  @ApiOperation({ summary: 'Shift roster for a date range' })
  getRoster(
    @CurrentUser() user: AuthenticatedUser,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('departmentId') departmentId?: string
  ) {
    return this.shiftsService.getRoster(user, from, to, departmentId);
  }

  @Post('roster/day')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.shift.assign')
  @ApiOperation({ summary: 'Set one roster day' })
  saveRosterDay(@CurrentUser() user: AuthenticatedUser, @Body() body: SaveRosterDayDto) {
    return this.shiftsService.saveRosterDay(user, body);
  }

  @Post('roster/day/clear')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.shift.assign')
  @ApiOperation({ summary: 'Clear one roster day override' })
  clearRosterDay(@CurrentUser() user: AuthenticatedUser, @Body() body: ClearRosterDayDto) {
    return this.shiftsService.clearRosterDay(user, body.employeeId, body.date);
  }

  @Get(':id')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get shift by ID' })
  findOne(@Param('id') id: string) {
    return this.shiftsService.findOne(id);
  }

  @Patch('bid-requests/:id/approve')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Approve a shift bid request' })
  approveBidRequest(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body('approverId') approverId: string,
    @Body('comments') comments?: string
  ) {
    return this.shiftsService.approveBidRequest(id, approverId, comments, user);
  }

  @Patch('bid-requests/:id/reject')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Reject a shift bid request' })
  rejectBidRequest(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body('approverId') approverId: string,
    @Body('comments') comments?: string
  ) {
    return this.shiftsService.rejectBidRequest(id, approverId, comments, user);
  }
}
