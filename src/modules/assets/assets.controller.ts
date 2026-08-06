import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { AssetsService } from './assets.service';
import { AssetDepreciationService } from './asset-depreciation.service';
import {
  AcknowledgeAllocationDto,
  AllocateAssetDto,
  ApproveAssetRequestDto,
  CreateAssetDto,
  CreateAssetMaintenanceRequestDto,
  CreateAssetRequestDto,
  DepreciationReportQueryDto,
  FulfillAssetRequestDto,
  ReturnAssetDto,
  RunDepreciationDto,
  UpdateAssetDto,
  UpdateAssetMaintenanceRequestStatusDto,
} from './dto';

@ApiTags('Assets')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
@Controller('assets')
export class AssetsController {
  constructor(
    private readonly assetsService: AssetsService,
    private readonly depreciationService: AssetDepreciationService
  ) {}

  private readPaginationNumber(value: string | number | undefined, fallback: number) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  // ===== Asset Master =====

  @Post()
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Create a new asset' })
  @ApiResponse({ status: 201, description: 'Asset created successfully' })
  createAsset(@Body() dto: CreateAssetDto, @CurrentUser() user: AuthenticatedUser) {
    return this.assetsService.createAsset(
      dto,
      this.requireEmployeeId(user),
      this.companyIdFor(user)
    );
  }

  @Get('metadata')
  @ApiOperation({ summary: 'Get asset module metadata' })
  @ApiResponse({ status: 200, description: 'Asset metadata for UI option sources' })
  getMetadata() {
    return this.assetsService.getModuleMetadata();
  }

  @Get('dashboard')
  @ApiOperation({ summary: 'Get asset dashboard statistics' })
  @ApiResponse({ status: 200, description: 'Dashboard statistics' })
  getDashboard(@CurrentUser() user?: AuthenticatedUser) {
    return this.assetsService.getDashboardStats(this.toActorContext(user));
  }

  @Get('expiring-warranty')
  @ApiOperation({ summary: 'Get assets with expiring warranty' })
  @ApiResponse({ status: 200, description: 'List of assets with expiring warranty' })
  getExpiringWarranty(@Query('days') days?: number, @CurrentUser() user?: AuthenticatedUser) {
    return this.assetsService.getExpiringWarranty(
      days ? Number(days) : 30,
      this.toActorContext(user)
    );
  }

  @Get('expiring-amc')
  @ApiOperation({ summary: 'Get assets with expiring AMC' })
  @ApiResponse({ status: 200, description: 'List of assets with expiring AMC' })
  getExpiringAmc(@Query('days') days?: number, @CurrentUser() user?: AuthenticatedUser) {
    return this.assetsService.getExpiringAmc(days ? Number(days) : 30, this.toActorContext(user));
  }

  // ===== Allocations =====

  @Post('allocate')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Allocate an asset to an employee' })
  @ApiResponse({ status: 201, description: 'Asset allocated successfully' })
  allocateAsset(@Body() dto: AllocateAssetDto, @CurrentUser() user: AuthenticatedUser) {
    return this.assetsService.allocateAsset(
      dto,
      this.requireEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Patch('allocations/:id/acknowledge')
  @ApiOperation({ summary: 'Acknowledge asset receipt' })
  @ApiResponse({ status: 200, description: 'Allocation acknowledged' })
  acknowledgeAllocation(
    @Param('id') id: string,
    @Body() dto: AcknowledgeAllocationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.assetsService.acknowledgeAllocation(id, dto, this.toActorContext(user, true));
  }

  @Patch('allocations/:id/return')
  @ApiOperation({ summary: 'Return an allocated asset' })
  @ApiResponse({ status: 200, description: 'Asset returned successfully' })
  returnAsset(
    @Param('id') id: string,
    @Body() dto: ReturnAssetDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.assetsService.returnAsset(id, dto, this.toActorContext(user, true));
  }

  @Get('allocations/my')
  @ApiOperation({ summary: 'Get my active asset allocations' })
  @ApiResponse({ status: 200, description: 'List of my active allocations' })
  getMyAllocations(@CurrentUser() user: AuthenticatedUser) {
    return this.assetsService.getEmployeeAllocations(
      this.requireEmployeeId(user),
      this.toActorContext(user, true)
    );
  }

  @Get('allocations/employee/:employeeId')
  @ApiOperation({ summary: 'Get assets allocated to an employee' })
  @ApiResponse({ status: 200, description: 'List of allocated assets' })
  getEmployeeAllocations(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.assetsService.getEmployeeAllocations(employeeId, this.toActorContext(user));
  }

  @Get('allocations/history/:assetId')
  @ApiOperation({ summary: 'Get allocation history for an asset' })
  @ApiResponse({ status: 200, description: 'Allocation history' })
  getAllocationHistory(@Param('assetId') assetId: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.assetsService.getAllocationHistory(assetId, this.toActorContext(user));
  }

  // ===== Asset Requests =====

  @Post('requests')
  @ApiOperation({ summary: 'Create an asset request' })
  @ApiResponse({ status: 201, description: 'Asset request created' })
  createRequest(@Body() dto: CreateAssetRequestDto, @CurrentUser() user: AuthenticatedUser) {
    return this.assetsService.createAssetRequest(dto, this.requireEmployeeId(user));
  }

  @Get('requests')
  @ApiOperation({ summary: 'List asset requests with actor-aware scoping' })
  @ApiResponse({ status: 200, description: 'List of asset requests' })
  findAllRequests(
    @Query('status') status?: string,
    @Query('assetType') assetType?: string,
    @Query('employeeId') employeeId?: string,
    @Query('skip') skip?: string,
    @Query('take') take?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.assetsService.findAllAssetRequests(
      {
        status,
        assetType,
        employeeId,
        skip: this.readPaginationNumber(skip, 0),
        take: this.readPaginationNumber(take, 20),
      },
      this.toActorContext(user)
    );
  }

  @Get('requests/my')
  @ApiOperation({ summary: 'Get my asset requests' })
  @ApiResponse({ status: 200, description: 'List of employee asset requests' })
  getMyRequests(@CurrentUser() user: AuthenticatedUser) {
    return this.assetsService.getMyAssetRequests(this.requireEmployeeId(user));
  }

  @Get('requests/pending')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Get pending asset requests for approval' })
  @ApiResponse({ status: 200, description: 'List of pending requests' })
  getPendingRequests(@CurrentUser() user?: AuthenticatedUser) {
    return this.assetsService.getPendingRequests(this.toActorContext(user));
  }

  @Get('requests/:id/activity')
  @ApiOperation({ summary: 'Get request activity timeline' })
  @ApiResponse({ status: 200, description: 'Chronological request activity' })
  getRequestActivity(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.assetsService.getAssetRequestActivity(id, this.toActorContext(user));
  }

  @Get('requests/:id')
  @ApiOperation({ summary: 'Get asset request details by ID' })
  @ApiResponse({ status: 200, description: 'Asset request details' })
  findOneRequest(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.assetsService.findOneAssetRequest(id, this.toActorContext(user));
  }

  @Patch('requests/:id/approve')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Approve or reject an asset request' })
  @ApiResponse({ status: 200, description: 'Asset request updated' })
  approveRequest(
    @Param('id') id: string,
    @Body() dto: ApproveAssetRequestDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.assetsService.approveAssetRequest(
      id,
      dto,
      this.requireEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Patch('requests/:id/fulfill')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Fulfill an asset request by linking to an asset' })
  @ApiResponse({ status: 200, description: 'Asset request fulfilled' })
  fulfillRequest(
    @Param('id') id: string,
    @Body() dto: FulfillAssetRequestDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.assetsService.fulfillAssetRequest(
      id,
      dto,
      this.requireEmployeeId(user),
      this.toActorContext(user)
    );
  }

  // ===== Maintenance Requests =====

  @Post('maintenance-requests')
  @ApiOperation({ summary: 'Create an asset maintenance request' })
  @ApiResponse({ status: 201, description: 'Maintenance request created' })
  createMaintenanceRequest(
    @Body() dto: CreateAssetMaintenanceRequestDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.assetsService.createMaintenanceRequest(
      dto,
      this.requireEmployeeId(user),
      this.toActorContext(user, true)
    );
  }

  @Get('maintenance-requests')
  @ApiOperation({ summary: 'List asset maintenance requests' })
  @ApiResponse({ status: 200, description: 'List of maintenance requests' })
  listMaintenanceRequests(
    @Query('status') status?: string,
    @Query('priority') priority?: string,
    @Query('assetId') assetId?: string,
    @Query('assetType') assetType?: string,
    @Query('skip') skip?: string,
    @Query('take') take?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.assetsService.listMaintenanceRequests(
      {
        status,
        priority,
        assetId,
        assetType,
        skip: this.readPaginationNumber(skip, 0),
        take: this.readPaginationNumber(take, 20),
      },
      this.toActorContext(user)
    );
  }

  @Get('maintenance-requests/:id')
  @ApiOperation({ summary: 'Get maintenance request details by ID' })
  @ApiResponse({ status: 200, description: 'Maintenance request details' })
  findOneMaintenanceRequest(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.assetsService.findOneMaintenanceRequest(id, this.toActorContext(user));
  }

  @Patch('maintenance-requests/:id/status')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Update maintenance request workflow status' })
  @ApiResponse({ status: 200, description: 'Maintenance request updated' })
  updateMaintenanceRequestStatus(
    @Param('id') id: string,
    @Body() dto: UpdateAssetMaintenanceRequestStatusDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.assetsService.updateMaintenanceRequestStatus(
      id,
      dto,
      this.requireEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Get(':id/history')
  @ApiOperation({ summary: 'Get full lifecycle history for an asset' })
  @ApiResponse({ status: 200, description: 'Asset lifecycle events' })
  getAssetHistory(
    @Param('id') id: string,
    @Query('take') take?: number,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.assetsService.getAssetHistory(
      id,
      take ? Number(take) : 50,
      this.toActorContext(user)
    );
  }

  // ===== Depreciation =====

  @Post('depreciation/run')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({
    summary: 'Run depreciation calculation for all configured assets or a specific asset',
  })
  @ApiResponse({ status: 200, description: 'Depreciation calculated successfully' })
  runDepreciation(@Body() dto: RunDepreciationDto, @CurrentUser() user: AuthenticatedUser) {
    return this.depreciationService.runDepreciation(
      dto,
      this.requireEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Get('depreciation/report')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Get depreciation report across all assets for a period' })
  @ApiResponse({ status: 200, description: 'Depreciation report with asset-wise breakdown' })
  getDepreciationReport(
    @Query() query: DepreciationReportQueryDto,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.depreciationService.getDepreciationReport(query, this.toActorContext(user));
  }

  @Get('depreciation/schedule/:assetId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Get full depreciation schedule for an asset' })
  @ApiResponse({ status: 200, description: 'Period-by-period depreciation schedule' })
  getDepreciationSchedule(
    @Param('assetId') assetId: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.depreciationService.getDepreciationSchedule(assetId, this.toActorContext(user));
  }

  @Get('depreciation/book-value/:assetId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Get book value history over time for an asset' })
  @ApiResponse({ status: 200, description: 'Historical book value data points' })
  getBookValueHistory(@Param('assetId') assetId: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.depreciationService.getBookValueHistory(assetId, this.toActorContext(user));
  }

  @Get('depreciation/forecast/:assetId')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Get depreciation forecast/projection for an asset' })
  @ApiResponse({ status: 200, description: 'Projected future depreciation schedule' })
  getDepreciationForecast(
    @Param('assetId') assetId: string,
    @Query('months') months?: number,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.depreciationService.getDepreciationForecast(
      assetId,
      months ? Number(months) : 24,
      this.toActorContext(user)
    );
  }

  // ===== Asset Master (continued - parameterized routes last) =====

  @Get()
  @ApiOperation({ summary: 'List assets with actor-aware scoping' })
  @ApiResponse({ status: 200, description: 'List of assets' })
  findAll(
    @Query('type') type?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('skip') skip?: string,
    @Query('take') take?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.assetsService.findAllAssets(
      {
        type,
        status,
        search,
        skip: this.readPaginationNumber(skip, 0),
        take: this.readPaginationNumber(take, 20),
      },
      this.toActorContext(user)
    );
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get asset details by ID' })
  @ApiResponse({ status: 200, description: 'Asset details with allocations' })
  findOne(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.assetsService.findOneAsset(id, this.toActorContext(user));
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Update an asset' })
  @ApiResponse({ status: 200, description: 'Asset updated successfully' })
  updateAsset(
    @Param('id') id: string,
    @Body() dto: UpdateAssetDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.assetsService.updateAsset(id, dto, this.toActorContext(user, true));
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Retire/soft-delete an asset' })
  @ApiResponse({ status: 200, description: 'Asset retired successfully' })
  deleteAsset(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.assetsService.deleteAsset(id, this.toActorContext(user, true));
  }

  private requireEmployeeId(user: AuthenticatedUser): string {
    const employeeId = user?.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('Employee profile is required for this operation');
    }
    return employeeId;
  }

  private companyIdFor(user?: AuthenticatedUser): string | undefined {
    const companyId = String(user?.employee?.companyId || user?.companyId || '').trim();
    return companyId || undefined;
  }

  private toActorContext(
    user?: AuthenticatedUser,
    requireEmployee = false
  ): { employeeId?: string; roleCode?: string; companyId?: string } {
    const employeeId = user?.employee?.id;
    if (requireEmployee && !employeeId) {
      throw new BadRequestException('Employee profile is required for this operation');
    }

    const role = user?.role as { code?: string; name?: string } | undefined;
    return {
      employeeId,
      roleCode: role?.code ?? role?.name,
      companyId: this.companyIdFor(user),
    };
  }
}
