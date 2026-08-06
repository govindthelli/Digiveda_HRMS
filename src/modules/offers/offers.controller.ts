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
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { OffersService } from './offers.service';
import {
  ApproveOfferStepDto,
  CounterOfferDto,
  CreateOfferDto,
  ExpireOfferDto,
  FilterOffersDto,
  OfferDocumentDto,
  OfferEsignDto,
  RejectOfferDto,
  RespondCounterOfferDto,
  UpdateOfferDto,
  WithdrawOfferDto,
} from './dto';

const OFFER_ADMIN_ROLES = ['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER'] as const;

@ApiTags('Offers')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles(...OFFER_ADMIN_ROLES)
@Controller('offers')
export class OffersController {
  constructor(private readonly offersService: OffersService) {}

  @Post()
  @ApiOperation({ summary: 'Create a new offer' })
  @ApiResponse({ status: 201, description: 'Offer created successfully' })
  @ApiResponse({ status: 400, description: 'Invalid input data' })
  create(@Body() dto: CreateOfferDto, @CurrentUser() user: AuthenticatedUser) {
    return this.offersService.create(dto, user);
  }

  @Get()
  @ApiOperation({ summary: 'Get all offers' })
  @ApiResponse({ status: 200, description: 'List of offers returned successfully' })
  findAll(@Query() filters: FilterOffersDto, @CurrentUser() user: AuthenticatedUser) {
    return this.offersService.findAll(filters, user);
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
