import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { MultiEntityService } from './multi-entity.service';
import { CreateTransferDto } from './dto/create-transfer.dto';
import { UpdateTransferDto } from './dto/update-transfer.dto';
import { ExchangeRateDto } from './dto/exchange-rate.dto';
import { EntitySwitchDto } from './dto/entity-switch.dto';
import { UpdateEntityConfigurationDto } from './dto/entity-configuration.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { BypassTenantIsolation } from '../../common/decorators/tenant-context.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';

@ApiTags('Multi-Entity Management')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('SUPER_ADMIN')
@BypassTenantIsolation()
@Controller('multi-entity')
export class MultiEntityController {
  constructor(private readonly multiEntityService: MultiEntityService) {}

  // ─── Entity (Company) Hierarchy ────────────────────────────────────────

  @Get('entities')
  @ApiOperation({ summary: 'List all entities (companies) with hierarchy' })
  @ApiResponse({ status: 200, description: 'List of entities with hierarchy information' })
  @ApiQuery({ name: 'companyId', required: false, description: 'Filter by specific company ID' })
  getEntities(@Query('companyId') companyId?: string) {
    return this.multiEntityService.getEntities(companyId);
  }

  @Get('entities/:id/subsidiaries')
  @ApiOperation({ summary: 'Get subsidiaries of a company' })
  @ApiResponse({ status: 200, description: 'List of subsidiary companies' })
  @ApiResponse({ status: 404, description: 'Parent company not found' })
  getSubsidiaries(@Param('id') id: string) {
    return this.multiEntityService.getSubsidiaries(id);
  }

  @Get('entities/:id/configuration')
  @ApiOperation({ summary: 'Get entity-specific configuration' })
  @ApiResponse({ status: 200, description: 'Entity configuration' })
  @ApiResponse({ status: 404, description: 'Company not found' })
  getEntityConfiguration(@Param('id') id: string) {
    return this.multiEntityService.getEntityConfiguration(id);
  }

  @Patch('entities/:id/configuration')
  @ApiOperation({ summary: 'Update entity-specific configuration' })
  @ApiResponse({ status: 200, description: 'Entity configuration updated' })
  @ApiResponse({ status: 404, description: 'Company not found' })
  updateEntityConfiguration(@Param('id') id: string, @Body() dto: UpdateEntityConfigurationDto) {
    return this.multiEntityService.updateEntityConfiguration(id, dto);
  }

  @Post('entities/:parentId/link/:childId')
  @ApiOperation({ summary: 'Link a child entity to a parent entity' })
  @ApiResponse({ status: 200, description: 'Entity linked successfully' })
  @ApiResponse({ status: 404, description: 'Company not found' })
  @ApiResponse({ status: 409, description: 'Entity already has a parent' })
  linkEntity(@Param('parentId') parentId: string, @Param('childId') childId: string) {
    return this.multiEntityService.linkEntity(parentId, childId);
  }

  @Delete('entities/:parentId/unlink/:childId')
  @ApiOperation({ summary: 'Unlink a child entity from a parent entity' })
  @ApiResponse({ status: 200, description: 'Entity unlinked successfully' })
  @ApiResponse({ status: 404, description: 'Company not found' })
  unlinkEntity(@Param('parentId') parentId: string, @Param('childId') childId: string) {
    return this.multiEntityService.unlinkEntity(parentId, childId);
  }

  // ─── Consolidated Report ───────────────────────────────────────────────

  @Get('consolidated-report/:parentCompanyId')
  @ApiOperation({ summary: 'Get consolidated report across all entities under a parent company' })
  @ApiResponse({ status: 200, description: 'Consolidated report with aggregated metrics' })
  @ApiResponse({ status: 404, description: 'Parent company not found' })
  getConsolidatedReport(@Param('parentCompanyId') parentCompanyId: string) {
    return this.multiEntityService.getConsolidatedReport(parentCompanyId);
  }

  @Get('global-payroll/:parentCompanyId')
  @ApiOperation({
    summary:
      'Get global payroll summary across all entities under a parent company (with currency conversion)',
  })
  @ApiResponse({ status: 200, description: 'Global payroll summary' })
  @ApiQuery({ name: 'baseCurrency', required: false })
  @ApiQuery({ name: 'year', required: false })
  @ApiQuery({ name: 'month', required: false })
  getGlobalPayrollSummary(
    @Param('parentCompanyId') parentCompanyId: string,
    @Query('baseCurrency') baseCurrency?: string,
    @Query('year') year?: string,
    @Query('month') month?: string
  ) {
    return this.multiEntityService.getGlobalPayrollSummary(parentCompanyId, {
      baseCurrency,
      year: year ? Number(year) : undefined,
      month: month ? Number(month) : undefined,
    });
  }

  @Get('tax-compliance/:parentCompanyId')
  @ApiOperation({
    summary: 'Get multi-entity tax compliance and statutory filing summary',
  })
  @ApiResponse({ status: 200, description: 'Tax compliance summary' })
  @ApiQuery({ name: 'year', required: false })
  @ApiQuery({ name: 'month', required: false })
  getTaxComplianceSummary(
    @Param('parentCompanyId') parentCompanyId: string,
    @Query('year') year?: string,
    @Query('month') month?: string
  ) {
    return this.multiEntityService.getTaxComplianceSummary(parentCompanyId, {
      year: year ? Number(year) : undefined,
      month: month ? Number(month) : undefined,
    });
  }

  @Post('switch-entity')
  @ApiOperation({ summary: 'Validate and switch active entity context for an employee' })
  @ApiResponse({ status: 200, description: 'Entity context switched successfully' })
  async switchEntity(@Body() dto: EntitySwitchDto, @Res({ passthrough: true }) response: Response) {
    const result = await this.multiEntityService.switchEntityContext(dto);
    const isProduction = process.env.NODE_ENV === 'production';
    response.cookie('activeCompanyId', result.activeCompanyId, {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'strict',
      path: '/',
      signed: true,
    });
    return result;
  }

  @Get('employees')
  @ApiOperation({ summary: 'List accessible employees for multi-entity operations' })
  @ApiQuery({ name: 'companyId', required: false, description: 'Filter by a specific entity' })
  @ApiResponse({ status: 200, description: 'Accessible employee list' })
  getAccessibleEmployees(@Query('companyId') companyId?: string) {
    return this.multiEntityService.getAccessibleEmployees(companyId);
  }

  @Get('entities/:id/locations')
  @ApiOperation({ summary: 'Get locations for an entity with shared/separate policy resolution' })
  @ApiResponse({ status: 200, description: 'Entity location list' })
  getEntityLocations(@Param('id') id: string) {
    return this.multiEntityService.getEntityLocations(id);
  }

  @Get('entities/:id/holidays')
  @ApiOperation({ summary: 'Get holidays for an entity with shared/separate policy resolution' })
  @ApiQuery({ name: 'year', required: false, description: 'Calendar year' })
  @ApiQuery({ name: 'locationId', required: false, description: 'Optional location filter' })
  @ApiResponse({ status: 200, description: 'Entity holiday list' })
  getEntityHolidays(
    @Param('id') id: string,
    @Query('year') year?: string,
    @Query('locationId') locationId?: string
  ) {
    return this.multiEntityService.getEntityHolidays(
      id,
      year ? Number(year) : undefined,
      locationId
    );
  }

  // ─── Inter-Company Transfers ───────────────────────────────────────────

  @Post('transfers')
  @ApiOperation({ summary: 'Create a new inter-company transfer' })
  @ApiResponse({ status: 201, description: 'Transfer created successfully' })
  @ApiResponse({ status: 400, description: 'Invalid transfer data' })
  createTransfer(@Body() createTransferDto: CreateTransferDto) {
    return this.multiEntityService.createTransfer(createTransferDto);
  }

  @Get('transfers')
  @ApiOperation({ summary: 'List inter-company transfers with filters' })
  @ApiResponse({ status: 200, description: 'List of transfers' })
  @ApiQuery({
    name: 'companyId',
    required: false,
    description: 'Filter by company ID (from or to)',
  })
  @ApiQuery({ name: 'status', required: false, description: 'Filter by transfer status' })
  @ApiQuery({ name: 'type', required: false, description: 'Filter by transfer type' })
  getTransfers(
    @Query('companyId') companyId?: string,
    @Query('status') status?: string,
    @Query('type') type?: string
  ) {
    return this.multiEntityService.getTransfers({ companyId, status, type });
  }

  @Get('transfers/:id')
  @ApiOperation({ summary: 'Get transfer details by ID' })
  @ApiResponse({ status: 200, description: 'Transfer details' })
  @ApiResponse({ status: 404, description: 'Transfer not found' })
  getTransfer(@Param('id') id: string) {
    return this.multiEntityService.getTransfer(id);
  }

  @Patch('transfers/:id')
  @ApiOperation({ summary: 'Update an existing transfer' })
  @ApiResponse({ status: 200, description: 'Transfer updated successfully' })
  @ApiResponse({ status: 404, description: 'Transfer not found' })
  updateTransfer(@Param('id') id: string, @Body() updateTransferDto: UpdateTransferDto) {
    return this.multiEntityService.updateTransfer(id, updateTransferDto);
  }

  @Post('transfers/:id/approve')
  @ApiOperation({ summary: 'Approve an inter-company transfer' })
  @ApiResponse({ status: 200, description: 'Transfer approved successfully' })
  @ApiResponse({ status: 404, description: 'Transfer not found' })
  @ApiResponse({ status: 400, description: 'Transfer cannot be approved in current status' })
  approveTransfer(@Param('id') id: string, @Body('approverId') approverId: string) {
    return this.multiEntityService.approveTransfer(id, approverId);
  }

  @Post('transfers/:id/complete')
  @ApiOperation({ summary: 'Complete an inter-company transfer' })
  @ApiResponse({ status: 200, description: 'Transfer completed successfully' })
  @ApiResponse({ status: 404, description: 'Transfer not found' })
  @ApiResponse({ status: 400, description: 'Transfer cannot be completed in current status' })
  completeTransfer(@Param('id') id: string) {
    return this.multiEntityService.completeTransfer(id);
  }

  @Post('transfers/:id/cancel')
  @ApiOperation({ summary: 'Cancel an inter-company transfer' })
  @ApiResponse({ status: 200, description: 'Transfer cancelled successfully' })
  @ApiResponse({ status: 404, description: 'Transfer not found' })
  @ApiResponse({ status: 400, description: 'Transfer cannot be cancelled in current status' })
  cancelTransfer(@Param('id') id: string) {
    return this.multiEntityService.cancelTransfer(id);
  }

  // ─── Currency Exchange Rates ───────────────────────────────────────────

  @Post('exchange-rates')
  @ApiOperation({ summary: 'Create or update an exchange rate' })
  @ApiResponse({ status: 201, description: 'Exchange rate created/updated successfully' })
  upsertExchangeRate(@Body() exchangeRateDto: ExchangeRateDto) {
    return this.multiEntityService.upsertExchangeRate(exchangeRateDto);
  }

  @Get('exchange-rates')
  @ApiOperation({ summary: 'List exchange rates' })
  @ApiResponse({ status: 200, description: 'List of exchange rates' })
  @ApiQuery({ name: 'fromCurrency', required: false, description: 'Filter by source currency' })
  @ApiQuery({ name: 'toCurrency', required: false, description: 'Filter by target currency' })
  getExchangeRates(
    @Query('fromCurrency') fromCurrency?: string,
    @Query('toCurrency') toCurrency?: string
  ) {
    return this.multiEntityService.getExchangeRates(fromCurrency, toCurrency);
  }

  @Get('exchange-rates/convert')
  @ApiOperation({ summary: 'Convert an amount from one currency to another' })
  @ApiResponse({ status: 200, description: 'Converted amount' })
  @ApiResponse({ status: 404, description: 'Exchange rate not found' })
  @ApiQuery({ name: 'from', required: true, description: 'Source currency code' })
  @ApiQuery({ name: 'to', required: true, description: 'Target currency code' })
  @ApiQuery({ name: 'amount', required: true, description: 'Amount to convert' })
  convertCurrency(
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('amount') amount: string
  ) {
    return this.multiEntityService.convertCurrency(from, to, parseFloat(amount));
  }

  @Get('currencies')
  @ApiOperation({ summary: 'List supported currencies' })
  @ApiResponse({ status: 200, description: 'List of supported currencies with names' })
  getSupportedCurrencies() {
    return this.multiEntityService.getSupportedCurrencies();
  }

  @Get('localization/options')
  @ApiOperation({
    summary: 'Get localization options (currencies, timezones, languages) for multi-entity setup',
  })
  @ApiResponse({ status: 200, description: 'Localization options' })
  getLocalizationOptions() {
    return this.multiEntityService.getLocalizationOptions();
  }
}
