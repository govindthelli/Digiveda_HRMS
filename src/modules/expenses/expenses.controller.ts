import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { ExpensesService } from './expenses.service';
import {
  BulkExpenseActionDto,
  CalculateMileageDto,
  CalculatePerDiemDto,
  CreateExpenseClaimDto,
  CreateExpenseCustomCategoryDto,
  CreateExpensePayoutBatchDto,
  CreateExpensePolicyDto,
  CreatePerDiemRateDto,
  CreateTravelPolicyDto,
  CreateTravelRequestDto,
  UpdateExpenseClaimDto,
  UpdateExpenseCustomCategoryDto,
  UpdateExpensePolicyDto,
  UpdatePerDiemRateDto,
  UpdateTravelPolicyDto,
  UpdateTravelRequestDto,
  ApproveExpenseDto,
  PayExpenseDto,
  VerifyExpenseDto,
  ApproveTravelRequestDto,
  SettleTravelRequestDto,
  ScanReceiptDto,
} from './dto';
import { AllowAnyAuthenticated, CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';

@ApiTags('Expenses')
@ApiBearerAuth('JWT-auth')
@Controller('expenses')
export class ExpensesController {
  constructor(private readonly expensesService: ExpensesService) {}

  // ===== Expense Claims =====

  @Post()
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Create a new expense claim' })
  @ApiResponse({ status: 201, description: 'Expense claim created successfully' })
  createExpense(@Body() dto: CreateExpenseClaimDto, @CurrentUser() user: AuthenticatedUser) {
    return this.expensesService.createExpenseClaim(dto, this.requireEmployeeId(user));
  }

  @Get()
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'List all expense claims with filters' })
  @ApiResponse({ status: 200, description: 'List of expense claims' })
  findAllExpenses(
    @Query('status') status?: string,
    @Query('category') category?: string,
    @Query('employeeId') employeeId?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.expensesService.findAllExpenses(
      {
        status,
        category,
        employeeId,
        dateFrom,
        dateTo,
        skip,
        take,
      },
      this.actorFor(user)
    );
  }

  @Get('dashboard')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get expense dashboard statistics' })
  @ApiResponse({ status: 200, description: 'Dashboard statistics' })
  getDashboard(@CurrentUser() user?: AuthenticatedUser) {
    return this.expensesService.getDashboardStats(this.actorFor(user));
  }

  @Get('report')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Generate expense report with date range filters' })
  @ApiResponse({ status: 200, description: 'Expense report data' })
  getReport(
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('employeeId') employeeId?: string,
    @Query('category') category?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.expensesService.getExpenseReport(
      { dateFrom, dateTo, employeeId, category },
      this.actorFor(user)
    );
  }

  @Get('my')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get my expense claims' })
  @ApiResponse({ status: 200, description: 'List of employee expense claims' })
  findMyExpenses(@CurrentUser() user: AuthenticatedUser) {
    return this.expensesService.findMyExpenses(this.requireEmployeeId(user));
  }

  @Get('pending-approval')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'Get expense claims pending approval' })
  @ApiResponse({ status: 200, description: 'List of pending expense claims' })
  findPendingApprovals(@CurrentUser() user: AuthenticatedUser) {
    return this.expensesService.findPendingApprovals(this.actorFor(user));
  }

  @Post('bulk-action')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Bulk submit/approve/reject/verify/pay expense claims' })
  bulkAction(@Body() dto: BulkExpenseActionDto, @CurrentUser() user: AuthenticatedUser) {
    return this.expensesService.bulkAction(
      dto,
      this.requireEmployeeId(user),
      this.roleCodeFor(user),
      this.companyIdFor(user)
    );
  }

  @Patch(':id/verify-finance')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Finance verification for approved expense claim' })
  verifyExpense(
    @Param('id') id: string,
    @Body() dto: VerifyExpenseDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.expensesService.verifyExpense(
      id,
      dto,
      this.requireEmployeeId(user),
      this.roleCodeFor(user),
      this.companyIdFor(user)
    );
  }

  @Get('metadata')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get expense and travel module metadata' })
  getMetadata(
    @Query('companyId') companyId: string | undefined,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.expensesService.getModuleMetadata(this.resolveCompanyId(companyId, user));
  }

  @Post('calculate-mileage')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Calculate mileage reimbursement amount' })
  calculateMileage(@Body() dto: CalculateMileageDto) {
    return this.expensesService.calculateMileage(dto);
  }

  @Post('per-diem/calculate')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Calculate per diem based on configured rates' })
  calculatePerDiem(@Body() dto: CalculatePerDiemDto) {
    return this.expensesService.calculatePerDiem(dto);
  }

  @Post('custom-categories')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Create custom expense category' })
  createCustomCategory(
    @Body() dto: CreateExpenseCustomCategoryDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.expensesService.createExpenseCustomCategory(dto, this.requireEmployeeId(user));
  }

  @Get('custom-categories')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'List custom expense categories' })
  listCustomCategories(
    @Query('companyId') companyId: string | undefined,
    @Query('activeOnly') activeOnly?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.expensesService.listExpenseCustomCategories(
      this.resolveCompanyId(companyId, user),
      activeOnly === 'true'
    );
  }

  @Patch('custom-categories/:id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Update custom expense category' })
  updateCustomCategory(@Param('id') id: string, @Body() dto: UpdateExpenseCustomCategoryDto) {
    return this.expensesService.updateExpenseCustomCategory(id, dto);
  }

  @Post('policies')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Create expense policy rule' })
  createExpensePolicy(@Body() dto: CreateExpensePolicyDto, @CurrentUser() user: AuthenticatedUser) {
    return this.expensesService.createExpensePolicy(dto, this.requireEmployeeId(user));
  }

  @Get('policies')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'List expense policy rules' })
  listExpensePolicies(
    @Query('companyId') companyId: string | undefined,
    @Query('activeOnly') activeOnly?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.expensesService.listExpensePolicies(
      this.resolveCompanyId(companyId, user),
      activeOnly === 'true'
    );
  }

  @Patch('policies/:id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Update expense policy rule' })
  updateExpensePolicy(@Param('id') id: string, @Body() dto: UpdateExpensePolicyDto) {
    return this.expensesService.updateExpensePolicy(id, dto);
  }

  @Post('travel-policies')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Create travel policy rule' })
  createTravelPolicy(@Body() dto: CreateTravelPolicyDto, @CurrentUser() user: AuthenticatedUser) {
    return this.expensesService.createTravelPolicy(dto, this.requireEmployeeId(user));
  }

  @Get('travel-policies')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'List travel policy rules' })
  listTravelPolicies(
    @Query('companyId') companyId: string | undefined,
    @Query('activeOnly') activeOnly?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.expensesService.listTravelPolicies(
      this.resolveCompanyId(companyId, user),
      activeOnly === 'true'
    );
  }

  @Patch('travel-policies/:id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Update travel policy rule' })
  updateTravelPolicy(@Param('id') id: string, @Body() dto: UpdateTravelPolicyDto) {
    return this.expensesService.updateTravelPolicy(id, dto);
  }

  @Post('per-diem-rates')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Create per diem rate' })
  createPerDiemRate(@Body() dto: CreatePerDiemRateDto, @CurrentUser() user: AuthenticatedUser) {
    return this.expensesService.createPerDiemRate(dto, this.requireEmployeeId(user));
  }

  @Get('per-diem-rates')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'List per diem rates' })
  listPerDiemRates(
    @Query('companyId') companyId: string | undefined,
    @Query('activeOnly') activeOnly?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.expensesService.listPerDiemRates(
      this.resolveCompanyId(companyId, user),
      activeOnly === 'true'
    );
  }

  @Patch('per-diem-rates/:id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Update per diem rate' })
  updatePerDiemRate(@Param('id') id: string, @Body() dto: UpdatePerDiemRateDto) {
    return this.expensesService.updatePerDiemRate(id, dto);
  }

  @Post('payout-batches')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Bulk payout approved claims' })
  createPayoutBatch(
    @Body() dto: CreateExpensePayoutBatchDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.expensesService.createPayoutBatch(dto, this.requireEmployeeId(user));
  }

  @Get('payout-batches')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'List reimbursement payout batches' })
  listPayoutBatches(
    @Query('companyId') companyId: string | undefined,
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.expensesService.listPayoutBatches(
      this.resolveCompanyId(companyId, user),
      skip,
      take
    );
  }

  // ===== Travel Requests =====

  @Post('travel')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Create a new travel request' })
  @ApiResponse({ status: 201, description: 'Travel request created successfully' })
  createTravelRequest(@Body() dto: CreateTravelRequestDto, @CurrentUser() user: AuthenticatedUser) {
    return this.expensesService.createTravelRequest(dto, this.requireEmployeeId(user));
  }

  @Get('travel')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'List all travel requests with filters' })
  @ApiResponse({ status: 200, description: 'List of travel requests' })
  findAllTravelRequests(
    @Query('status') status?: string,
    @Query('employeeId') employeeId?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.expensesService.findAllTravelRequests(
      {
        status,
        employeeId,
        dateFrom,
        dateTo,
        skip,
        take,
      },
      this.actorFor(user)
    );
  }

  @Get('travel/my')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get my travel requests' })
  @ApiResponse({ status: 200, description: 'List of employee travel requests' })
  findMyTravelRequests(@CurrentUser() user: AuthenticatedUser) {
    return this.expensesService.findMyTravelRequests(this.requireEmployeeId(user));
  }

  @Get('travel/:id')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get a travel request by ID' })
  @ApiResponse({ status: 200, description: 'Travel request details' })
  findOneTravelRequest(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.expensesService.findOneTravelRequest(id, this.actorFor(user));
  }

  @Patch('travel/:id')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Update a travel request' })
  @ApiResponse({ status: 200, description: 'Travel request updated successfully' })
  updateTravelRequest(
    @Param('id') id: string,
    @Body() dto: UpdateTravelRequestDto,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.expensesService.updateTravelRequest(id, dto, this.actorFor(user));
  }

  @Patch('travel/:id/approve')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'Approve or reject a travel request' })
  @ApiResponse({ status: 200, description: 'Travel request approved/rejected' })
  approveTravelRequest(
    @Param('id') id: string,
    @Body() dto: ApproveTravelRequestDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.expensesService.approveTravelRequest(
      id,
      dto,
      this.requireEmployeeId(user),
      this.roleCodeFor(user)
    );
  }

  @Patch('travel/:id/settle')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Settle travel expenses' })
  @ApiResponse({ status: 200, description: 'Travel request settled' })
  settleTravelRequest(
    @Param('id') id: string,
    @Body() dto: SettleTravelRequestDto,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.expensesService.settleTravelRequest(id, dto, this.actorFor(user));
  }

  // ===== Expense Claim Detail & Actions =====

  @Get(':id')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get an expense claim by ID' })
  @ApiResponse({ status: 200, description: 'Expense claim details' })
  findOneExpense(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.expensesService.findOneExpense(id, this.actorFor(user));
  }

  @Patch(':id')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Update an expense claim' })
  @ApiResponse({ status: 200, description: 'Expense claim updated successfully' })
  updateExpense(
    @Param('id') id: string,
    @Body() dto: UpdateExpenseClaimDto,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.expensesService.updateExpense(id, dto, this.actorFor(user));
  }

  @Patch(':id/submit')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Submit expense claim for approval' })
  @ApiResponse({ status: 200, description: 'Expense claim submitted' })
  submitExpense(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.expensesService.submitExpense(id, this.actorFor(user));
  }

  @Patch(':id/approve')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER')
  @ApiOperation({ summary: 'Approve or reject an expense claim' })
  @ApiResponse({ status: 200, description: 'Expense claim approved/rejected' })
  approveExpense(
    @Param('id') id: string,
    @Body() dto: ApproveExpenseDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.expensesService.approveExpense(
      id,
      dto,
      this.requireEmployeeId(user),
      this.roleCodeFor(user)
    );
  }

  @Patch(':id/pay')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Mark expense claim as paid' })
  @ApiResponse({ status: 200, description: 'Expense claim marked as paid' })
  payExpense(
    @Param('id') id: string,
    @Body() dto: PayExpenseDto,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.expensesService.payExpense(
      id,
      dto,
      this.roleCodeFor(user),
      this.companyIdFor(user)
    );
  }

  @Post('receipts/scan')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'OCR scan receipt and parse expense details' })
  @ApiResponse({ status: 201, description: 'Receipt scanned successfully' })
  scanReceipt(@Body() dto: ScanReceiptDto, @CurrentUser() user: AuthenticatedUser) {
    return this.expensesService.scanReceipt(
      dto,
      this.requireEmployeeId(user),
      this.roleCodeFor(user),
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

  private resolveCompanyId(companyId: string | undefined, user?: AuthenticatedUser): string {
    const resolved = companyId ?? user?.companyId ?? String(user?.employee?.companyId || '').trim();
    if (!resolved) {
      throw new BadRequestException('companyId is required');
    }
    return resolved;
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
