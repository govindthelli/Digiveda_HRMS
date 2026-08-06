import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AllowAnyAuthenticated, CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { AdvancesService } from './advances.service';
import {
  ApproveAdvanceDto,
  CreateAdvanceDto,
  DisburseAdvanceDto,
  RecoverAdvanceDto,
  SettleAdvanceDto,
} from './dto';

@ApiTags('Advances')
@ApiBearerAuth('JWT-auth')
@Controller('expenses/advances')
export class AdvancesController {
  constructor(private readonly advancesService: AdvancesService) {}

  @Post()
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Create an advance request' })
  @ApiResponse({ status: 201, description: 'Advance request created' })
  create(@Body() dto: CreateAdvanceDto, @CurrentUser() user: AuthenticatedUser) {
    return this.advancesService.create(dto, this.requireEmployeeId(user));
  }

  @Get()
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'List all advance requests' })
  findAll(
    @Query('status') status?: string,
    @Query('type') type?: string,
    @Query('employeeId') employeeId?: string,
    @Query('skip') skip?: string,
    @Query('take') take?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.advancesService.findAll(
      {
        status,
        type,
        employeeId,
        skip: Number.isFinite(Number(skip)) ? Number(skip) : 0,
        take: Number.isFinite(Number(take)) ? Number(take) : 20,
      },
      this.actorFor(user)
    );
  }

  @Get('my')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'List my advance requests' })
  findMine(@CurrentUser() user: AuthenticatedUser) {
    return this.advancesService.findMyAdvances(this.requireEmployeeId(user));
  }

  @Get('dashboard')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get advance dashboard stats' })
  getDashboard(@CurrentUser() user?: AuthenticatedUser) {
    return this.advancesService.getDashboardStats(this.actorFor(user));
  }

  @Get(':id')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get one advance request' })
  findOne(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.advancesService.findOne(id, this.actorFor(user));
  }

  @Patch(':id/approve')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'Approve or reject an advance request' })
  approve(
    @Param('id') id: string,
    @Body() dto: ApproveAdvanceDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.advancesService.approve(
      id,
      dto,
      this.requireEmployeeId(user),
      this.roleCodeFor(user),
      this.companyIdFor(user)
    );
  }

  @Patch(':id/disburse')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Disburse an approved advance' })
  disburse(
    @Param('id') id: string,
    @Body() dto: DisburseAdvanceDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.advancesService.disburse(
      id,
      dto,
      this.requireEmployeeId(user),
      this.roleCodeFor(user),
      this.companyIdFor(user)
    );
  }

  @Patch(':id/settle')
  @UseGuards(RolesGuard)
  // Spec 12.3: the owning employee (and their manager) may settle their own advance against
  // submitted bills, in addition to finance/HR admins. Ownership is enforced in the service
  // via assertAdvanceAccess, so broadening the role gate does not allow cross-employee settlement.
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN', 'HR_MANAGER', 'MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Settle a disbursed advance' })
  settle(
    @Param('id') id: string,
    @Body() dto: SettleAdvanceDto,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.advancesService.settle(id, dto, this.actorFor(user));
  }

  @Patch(':id/recover')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Recover outstanding balance from advance' })
  recover(
    @Param('id') id: string,
    @Body() dto: RecoverAdvanceDto,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.advancesService.recoverBalance(
      id,
      dto,
      this.roleCodeFor(user),
      user?.employee?.id ?? null,
      this.companyIdFor(user)
    );
  }

  private requireEmployeeId(user: AuthenticatedUser): string {
    const employeeId = user?.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('Employee profile is required for this operation');
    }
    return employeeId;
  }

  private roleCodeFor(user?: AuthenticatedUser): string | null {
    const roleCode = String(user?.role?.code || '').trim();
    return roleCode || null;
  }

  private companyIdFor(user?: AuthenticatedUser): string | null {
    const companyId = String(user?.employee?.companyId || user?.companyId || '').trim();
    return companyId || null;
  }

  private actorFor(user?: AuthenticatedUser) {
    return {
      employeeId: user?.employee?.id ?? null,
      roleCode: this.roleCodeFor(user),
      companyId: this.companyIdFor(user),
    };
  }
}
