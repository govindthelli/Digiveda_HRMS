import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  Patch,
  Delete,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { ClientLocationsService, ClientLocationActor } from './client-locations.service';
import {
  CreateClientLocationDto,
  UpdateClientLocationDto,
  CreateClientVisitDto,
  ApprovalDto,
  CheckInOutDto,
  LinkExpenseDto,
} from './dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';

const APPROVER_ROLE_CODES = new Set(['MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN']);

@ApiTags('Client Locations & Visits')
@ApiBearerAuth()
@Controller('client-locations')
export class ClientLocationsController {
  constructor(private readonly service: ClientLocationsService) {}

  /**
   * Build the tenant/actor scope for client visit operations from the authenticated
   * user. Employee identity and company are taken from the JWT, never from the body.
   */
  private actor(user?: AuthenticatedUser | null): ClientLocationActor {
    const roleCode = String(user?.role?.code || '')
      .trim()
      .toUpperCase();
    return {
      companyId: resolveTenantScopeCompanyId(user ?? undefined),
      employeeId: (user?.employee?.id as string | undefined) ?? null,
      isApprover: APPROVER_ROLE_CODES.has(roleCode),
    };
  }

  // ============ Locations ============

  @Post()
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create a client location request' })
  createLocation(@Body() createDto: CreateClientLocationDto) {
    return this.service.createLocation(createDto);
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get all client locations' })
  findAllLocations(
    @Query('companyId') companyId: string,
    @Query('isApproved') isApproved?: string
  ) {
    return this.service.findAllLocations(
      companyId,
      isApproved !== undefined ? isApproved === 'true' : undefined
    );
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Update a client location' })
  updateLocation(@Param('id') id: string, @Body() updateDto: UpdateClientLocationDto) {
    return this.service.updateLocation(id, updateDto);
  }

  @Patch(':id/approve')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Approve a client location' })
  approveLocation(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser | null) {
    // Approver is always the authenticated user, never a client-supplied id.
    return this.service.approveLocation(id, this.actor(user).employeeId);
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Delete a client location (soft delete)' })
  deleteLocation(@Param('id') id: string) {
    return this.service.deleteLocation(id);
  }

  // ============ Visits ============

  @Post('visits')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Create a client visit' })
  createVisit(
    @Body() createDto: CreateClientVisitDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.createVisit(createDto, this.actor(user));
  }

  @Get('visits')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get all client visits' })
  findAllVisits(
    @CurrentUser() user: AuthenticatedUser | null,
    @Query('employeeId') employeeId?: string,
    @Query('clientLocationId') clientLocationId?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string
  ) {
    return this.service.findAllVisits(employeeId, clientLocationId, status, this.actor(user), {
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Post('visits/:id/check-in')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Check-in at client location' })
  checkInVisit(
    @Param('id') id: string,
    @Body() checkInDto: CheckInOutDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.checkInVisit(
      id,
      checkInDto.latitude,
      checkInDto.longitude,
      checkInDto.photo,
      checkInDto.travelStartTime,
      checkInDto.travelEndTime,
      this.actor(user)
    );
  }

  @Post('visits/:id/check-out')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Check-out from client location' })
  checkOutVisit(
    @Param('id') id: string,
    @Body() checkOutDto: CheckInOutDto & { outcome?: string },
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.checkOutVisit(
      id,
      checkOutDto.latitude,
      checkOutDto.longitude,
      checkOutDto.photo,
      checkOutDto.outcome,
      this.actor(user)
    );
  }

  @Patch('visits/:id/approve')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Approve a client visit' })
  approveVisit(
    @Param('id') id: string,
    @Body() approvalDto: ApprovalDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.approveVisit(id, approvalDto, this.actor(user));
  }

  @Patch('visits/:id/reject')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Reject a client visit' })
  rejectVisit(
    @Param('id') id: string,
    @Body() approvalDto: ApprovalDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.rejectVisit(id, approvalDto, this.actor(user));
  }

  @Patch('visits/:id/start-travel')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Mark travel start for a client visit' })
  startTravel(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser | null,
    @Body('startedAt') startedAt?: string
  ) {
    return this.service.startTravel(id, startedAt, this.actor(user));
  }

  @Patch('visits/:id/end-travel')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Mark travel end for a client visit' })
  endTravel(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser | null,
    @Body('endedAt') endedAt?: string
  ) {
    return this.service.endTravel(id, endedAt, this.actor(user));
  }

  @Patch('visits/:id/link-expense')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Link an expense claim to a client visit' })
  linkExpense(
    @Param('id') id: string,
    @Body() body: LinkExpenseDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.service.linkExpense(id, body.expenseClaimId, this.actor(user));
  }

  @Get('visits/reports/company/:companyId')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get client visit reports and travel analytics' })
  getVisitReports(
    @Param('companyId') companyId: string,
    @CurrentUser() user: AuthenticatedUser | null,
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string
  ) {
    return this.service.getVisitReports(companyId, startDate, endDate, this.actor(user));
  }

  @Get(':id')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Get client location by ID' })
  findOneLocation(@Param('id') id: string) {
    return this.service.findOneLocation(id);
  }
}
