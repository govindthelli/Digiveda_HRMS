import {
  BadRequestException,
  Controller,
  Get,
  Headers,
  Post,
  Patch,
  Body,
  Param,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import {
  AuthenticatedRequest,
  AuthenticatedUser,
} from '@common/interfaces/authenticated-request.interface';
import { CurrentUser, RequirePermission, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { OfferConversionService } from './offer-conversion.service';
import { OffersService } from './offers.service';
import {
  ApproveOfferStepDto,
  ConvertOfferDto,
  CounterOfferDto,
  CreateOfferDto,
  ExpireOfferDto,
  FilterOffersDto,
  JoiningDateDto,
  OfferDocumentDto,
  OfferEsignDto,
  RejectOfferDto,
  RespondCounterOfferDto,
  RevokeHireDto,
  UpdateOfferDto,
  WithdrawOfferDto,
} from './dto';

const OFFER_ADMIN_ROLES = ['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER'] as const;
const OFFER_CONVERT_ROLES = ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER'] as const;

@ApiTags('Offers')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles(...OFFER_ADMIN_ROLES)
@Controller('offers')
export class OffersController {
  constructor(
    private readonly offersService: OffersService,
    private readonly offerConversionService: OfferConversionService
  ) {}

  @Post()
  @RequirePermission('recruitment.offer.create')
  @ApiOperation({ summary: 'Create a new offer' })
  @ApiResponse({ status: 201, description: 'Offer created successfully' })
  @ApiResponse({ status: 400, description: 'Invalid input data' })
  create(@Body() dto: CreateOfferDto, @CurrentUser() user: AuthenticatedUser) {
    return this.offersService.create(dto, user);
  }

  @Get()
  @RequirePermission('recruitment.offer.read')
  @ApiOperation({ summary: 'Get all offers' })
  @ApiResponse({ status: 200, description: 'List of offers returned successfully' })
  findAll(@Query() filters: FilterOffersDto, @CurrentUser() user: AuthenticatedUser) {
    return this.offersService.findAll(filters, user);
  }

  @Get('salary-structures')
  @ApiOperation({ summary: 'Salary structures available to attach to an offer' })
  listSalaryStructures(@CurrentUser() user: AuthenticatedUser) {
    return this.offersService.listSalaryStructures(user);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get an offer by ID' })
  @ApiResponse({ status: 200, description: 'Offer returned successfully' })
  @ApiResponse({ status: 404, description: 'Offer not found' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.offersService.findOne(id, user);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update an offer' })
  @ApiResponse({ status: 200, description: 'Offer updated successfully' })
  @ApiResponse({ status: 404, description: 'Offer not found' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateOfferDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.offersService.update(id, dto, user);
  }

  @Post(':id/submit')
  @ApiOperation({ summary: 'Submit an offer for approval' })
  @ApiResponse({ status: 200, description: 'Offer submitted for approval' })
  @ApiResponse({ status: 404, description: 'Offer not found' })
  submitForApproval(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.offersService.submitForApproval(id, user);
  }

  @Post(':id/approve')
  @ApiOperation({ summary: 'Approve an offer' })
  @ApiResponse({ status: 200, description: 'Offer approved successfully' })
  @ApiResponse({ status: 404, description: 'Offer not found' })
  approve(
    @Param('id') id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: ApproveOfferStepDto
  ) {
    const employeeId = req.user.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('Employee context missing on authenticated user');
    }
    return this.offersService.approve(id, employeeId, dto, req.user);
  }

  @Post(':id/send')
  @ApiOperation({ summary: 'Send an offer to the candidate' })
  @ApiResponse({ status: 200, description: 'Offer sent to candidate successfully' })
  @ApiResponse({ status: 404, description: 'Offer not found' })
  send(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.offersService.send(id, user);
  }

  @Get(':id/conversion-preview')
  @Roles(...OFFER_CONVERT_ROLES)
  @RequirePermission('recruitment.offer.convert')
  @ApiOperation({ summary: 'Preview hire conversion and missing fields' })
  conversionPreview(
    @Param('id') id: string,
    @Query() query: ConvertOfferDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.offerConversionService.preview(id, query, user);
  }

  @Post(':id/convert')
  @Roles(...OFFER_CONVERT_ROLES)
  @RequirePermission('recruitment.offer.convert')
  @ApiOperation({ summary: 'Convert an accepted offer into an employee and onboarding case' })
  convert(
    @Param('id') id: string,
    @Body() dto: ConvertOfferDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.offerConversionService.convert(id, dto, user);
  }

  @Post(':id/joining-date')
  @Roles(...OFFER_CONVERT_ROLES)
  @RequirePermission('recruitment.offer.convert')
  @ApiOperation({ summary: 'Change the joining date for an accepted offer' })
  changeJoiningDate(
    @Param('id') id: string,
    @Body() dto: JoiningDateDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.offerConversionService.changeJoiningDate(id, dto, user);
  }

  @Post(':id/no-show')
  @Roles(...OFFER_CONVERT_ROLES)
  @RequirePermission('recruitment.offer.convert')
  @ApiOperation({ summary: 'Mark an accepted hire as a no-show' })
  markNoShow(
    @Param('id') id: string,
    @Body() dto: RevokeHireDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.offerConversionService.markNoShow(id, dto, user);
  }

  @Post(':id/adverse-bgv')
  @Roles(...OFFER_CONVERT_ROLES)
  @RequirePermission('recruitment.offer.convert')
  @ApiOperation({ summary: 'Cancel pre-joining after an adverse background check' })
  markAdverseBackgroundCheck(
    @Param('id') id: string,
    @Body() dto: RevokeHireDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.offerConversionService.markAdverseBackgroundCheck(id, dto, user);
  }

  @Post(':id/revoke-hire')
  @Roles(...OFFER_CONVERT_ROLES)
  @RequirePermission('recruitment.offer.convert')
  @ApiOperation({ summary: 'Revoke an accepted offer and suspend the employee record' })
  revokeHire(
    @Param('id') id: string,
    @Body() dto: RevokeHireDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.offerConversionService.revokeHire(id, dto, user);
  }

  @Post(':id/accept')
  @ApiOperation({ summary: 'Accept an offer' })
  @ApiResponse({ status: 200, description: 'Offer accepted successfully' })
  @ApiResponse({ status: 404, description: 'Offer not found' })
  accept(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.offersService.accept(id, user);
  }

  @Post(':id/reject')
  @ApiOperation({ summary: 'Reject an offer' })
  @ApiResponse({ status: 200, description: 'Offer rejected successfully' })
  @ApiResponse({ status: 404, description: 'Offer not found' })
  reject(
    @Param('id') id: string,
    @Body() dto: RejectOfferDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.offersService.reject(id, dto.reason, dto.stepType, user);
  }

  @Post(':id/withdraw')
  @ApiOperation({ summary: 'Withdraw an offer' })
  @ApiResponse({ status: 200, description: 'Offer withdrawn successfully' })
  @ApiResponse({ status: 404, description: 'Offer not found' })
  withdraw(
    @Param('id') id: string,
    @Body() dto: WithdrawOfferDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.offersService.withdraw(id, dto.reason, user);
  }

  @Post(':id/counter-offer')
  @ApiOperation({ summary: 'Submit candidate/company counter-offer' })
  @ApiResponse({ status: 200, description: 'Counter-offer submitted successfully' })
  submitCounterOffer(
    @Param('id') id: string,
    @Body() dto: CounterOfferDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.offersService.submitCounterOffer(id, dto, user);
  }

  @Post(':id/counter-offer/respond')
  @ApiOperation({ summary: 'Respond to latest counter-offer' })
  @ApiResponse({ status: 200, description: 'Counter-offer response processed successfully' })
  respondCounterOffer(
    @Param('id') id: string,
    @Body() dto: RespondCounterOfferDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.offersService.respondCounterOffer(id, dto, user);
  }

  @Post(':id/document')
  @ApiOperation({ summary: 'Collect post-offer document from candidate' })
  @ApiResponse({ status: 200, description: 'Offer document captured successfully' })
  addDocument(
    @Param('id') id: string,
    @Body() dto: OfferDocumentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.offersService.addDocument(id, dto, user);
  }

  @Post(':id/esign')
  @ApiOperation({ summary: 'Update e-signature status from provider callback' })
  @ApiResponse({ status: 200, description: 'E-signature status updated successfully' })
  updateEsignStatus(
    @Param('id') id: string,
    @Body() dto: OfferEsignDto,
    @CurrentUser() user: AuthenticatedUser,
    @Headers() headers: Record<string, unknown>
  ) {
    return this.offersService.updateEsignStatus(id, dto, user, headers);
  }

  @Post(':id/expire')
  @ApiOperation({ summary: 'Expire an active sent offer' })
  @ApiResponse({ status: 200, description: 'Offer expired successfully' })
  expire(
    @Param('id') id: string,
    @Body() dto: ExpireOfferDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.offersService.expire(id, dto.reason, user);
  }

  @Post('process-expired')
  @ApiOperation({ summary: 'Bulk process all expired sent offers' })
  @ApiResponse({ status: 200, description: 'Expired offers processed successfully' })
  processExpiredOffers(@CurrentUser() user: AuthenticatedUser) {
    return this.offersService.processExpiredOffers(user);
  }
}
