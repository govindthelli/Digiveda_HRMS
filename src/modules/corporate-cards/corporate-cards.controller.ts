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
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { CorporateCardsService } from './corporate-cards.service';
import {
  CategorizeCardTransactionDto,
  CreateCardStatementDto,
  CreateCorporateCardDto,
  ImportCardTransactionsDto,
  ManageCardLimitDto,
  ReconcileStatementDto,
  UpdateCorporateCardDto,
} from './dto';

@ApiTags('Corporate Cards')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN', 'SUPER_ADMIN')
@Controller('expenses/corporate-cards')
export class CorporateCardsController {
  constructor(private readonly corporateCardsService: CorporateCardsService) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Create a corporate card' })
  @ApiResponse({ status: 201, description: 'Corporate card created' })
  createCard(@Body() dto: CreateCorporateCardDto, @CurrentUser() user: AuthenticatedUser) {
    return this.corporateCardsService.createCard(
      dto,
      this.requireEmployeeId(user),
      this.actorFor(user)
    );
  }

  @Get()
  @ApiOperation({ summary: 'List corporate cards' })
  findCards(
    @Query('cardholderId') cardholderId?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.corporateCardsService.findAllCards(
      { cardholderId, status, search, skip, take },
      this.actorFor(user)
    );
  }

  @Get('dashboard')
  @ApiOperation({ summary: 'Corporate card dashboard' })
  getDashboard(@CurrentUser() user?: AuthenticatedUser) {
    return this.corporateCardsService.getDashboardStats(this.actorFor(user));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get corporate card details' })
  findCard(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.corporateCardsService.findOneCard(id, this.actorFor(user));
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Update corporate card details' })
  updateCard(
    @Param('id') id: string,
    @Body() dto: UpdateCorporateCardDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.corporateCardsService.updateCard(id, dto, this.actorFor(user));
  }

  @Patch(':id/limit')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Manage corporate card limits/status' })
  manageLimit(
    @Param('id') id: string,
    @Body() dto: ManageCardLimitDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.corporateCardsService.manageLimit(id, dto, this.actorFor(user));
  }

  @Post(':id/transactions/import')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Import corporate card transactions' })
  importTransactions(
    @Param('id') id: string,
    @Body() dto: ImportCardTransactionsDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.corporateCardsService.importTransactions(id, dto, this.actorFor(user));
  }

  @Get('transactions/all')
  @ApiOperation({ summary: 'List corporate card transactions' })
  findTransactions(
    @Query('cardId') cardId?: string,
    @Query('status') status?: string,
    @Query('expenseCategory') expenseCategory?: string,
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.corporateCardsService.findTransactions(
      {
        cardId,
        status,
        expenseCategory,
        skip,
        take,
      },
      this.actorFor(user)
    );
  }

  @Patch('transactions/:id/categorize')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Categorize/reconcile one card transaction' })
  categorizeTransaction(
    @Param('id') id: string,
    @Body() dto: CategorizeCardTransactionDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.corporateCardsService.categorizeTransaction(id, dto, this.actorFor(user));
  }

  @Post('statements')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Create card statement record' })
  createStatement(@Body() dto: CreateCardStatementDto, @CurrentUser() user: AuthenticatedUser) {
    return this.corporateCardsService.createStatement(dto, this.actorFor(user));
  }

  @Get('statements/all')
  @ApiOperation({ summary: 'List card statements' })
  findStatements(
    @Query('cardId') cardId?: string,
    @Query('status') status?: string,
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.corporateCardsService.findStatements(
      { cardId, status, skip, take },
      this.actorFor(user)
    );
  }

  @Patch('statements/:id/reconcile')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN')
  @ApiOperation({ summary: 'Reconcile card statement' })
  reconcileStatement(
    @Param('id') id: string,
    @Body() dto: ReconcileStatementDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.corporateCardsService.reconcileStatement(
      id,
      dto,
      this.requireEmployeeId(user),
      this.actorFor(user)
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
