import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
  Headers,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { CurrentUser, Public, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { BackgroundVerificationService } from './background-verification.service';
import {
  AdverseActionDto,
  CompleteBGVDto,
  CreateBGVDto,
  FilterBGVDto,
  InitiateVendorSyncDto,
  UpdateBGVDto,
} from './dto';

@ApiTags('Background Verification')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
@Controller('background-verification')
export class BackgroundVerificationController {
  constructor(private readonly bgvService: BackgroundVerificationService) {}

  @Post()
  @ApiOperation({ summary: 'Create a new background verification request' })
  @ApiResponse({ status: 201, description: 'Background verification request created successfully' })
  @ApiResponse({ status: 400, description: 'Invalid input data' })
  create(@Body() dto: CreateBGVDto, @CurrentUser() user: AuthenticatedUser) {
    return this.bgvService.create(dto, user);
  }

  @Get()
  @ApiOperation({ summary: 'Get all background verification requests' })
  @ApiResponse({
    status: 200,
    description: 'List of background verification requests returned successfully',
  })
  findAll(@Query() filters: FilterBGVDto, @CurrentUser() user: AuthenticatedUser) {
    return this.bgvService.findAll(filters, user);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a background verification request by ID' })
  @ApiResponse({
    status: 200,
    description: 'Background verification request returned successfully',
  })
  @ApiResponse({ status: 404, description: 'Background verification request not found' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.bgvService.findOne(id, user);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a background verification request' })
  @ApiResponse({ status: 200, description: 'Background verification request updated successfully' })
  @ApiResponse({ status: 404, description: 'Background verification request not found' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateBGVDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.bgvService.update(id, dto, user);
  }

  @Post(':id/start')
  @ApiOperation({ summary: 'Start a background verification' })
  @ApiResponse({ status: 200, description: 'Background verification started successfully' })
  @ApiResponse({ status: 404, description: 'Background verification request not found' })
  start(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.bgvService.startVerification(id, user);
  }

  @Post(':id/complete')
  @ApiOperation({ summary: 'Complete a background verification' })
  @ApiResponse({ status: 200, description: 'Background verification completed successfully' })
  @ApiResponse({ status: 404, description: 'Background verification request not found' })
  complete(
    @Param('id') id: string,
    @Body() dto: CompleteBGVDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.bgvService.complete(id, dto, user);
  }

  @Post(':id/vendor-sync')
  @ApiOperation({
    summary: 'Initiate background verification vendor sync via integration endpoint',
  })
  @ApiResponse({ status: 200, description: 'Vendor sync executed successfully' })
  vendorSync(
    @Param('id') id: string,
    @Body() dto: InitiateVendorSyncDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.bgvService.initiateVendorSync(id, dto, user);
  }

  @Post('vendor-webhooks/:integrationId')
  @Public()
  @ApiOperation({ summary: 'Receive background verification result webhook from vendor' })
  @ApiResponse({ status: 200, description: 'Vendor webhook accepted successfully' })
  vendorWebhook(
    @Param('integrationId') integrationId: string,
    @Body() payload: Record<string, unknown>,
    @Headers() headers: Record<string, unknown>
  ) {
    return this.bgvService.handleVendorWebhook(integrationId, payload, headers);
  }

  @Post(':id/adverse-action')
  @ApiOperation({ summary: 'Update adverse action workflow details for verification case' })
  @ApiResponse({ status: 200, description: 'Adverse action workflow updated successfully' })
  adverseAction(
    @Param('id') id: string,
    @Body() dto: AdverseActionDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.bgvService.updateAdverseAction(id, dto, user);
  }

  @Get('flagged/cases')
  @ApiOperation({ summary: 'List red/amber flagged and adverse-action verification cases' })
  @ApiResponse({ status: 200, description: 'Flagged cases returned successfully' })
  flaggedCases(@CurrentUser() user: AuthenticatedUser) {
    return this.bgvService.getFlaggedCases(user);
  }
}
