import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AlumniStatus } from '@prisma/client';
import { CurrentUser } from '../../common/decorators';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import {
  CreateAlumniProfileDto,
  SendAlumniCommunicationDto,
  SendBulkAlumniCommunicationDto,
  UpdateAlumniProfileDto,
} from './dto';
import { AlumniService } from './alumni.service';

@ApiTags('Alumni')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Roles('HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
@Controller('alumni')
export class AlumniController {
  constructor(private readonly alumniService: AlumniService) {}

  @Post()
  @ApiOperation({ summary: 'Create or upsert an alumni profile for a resignation' })
  create(@Body() dto: CreateAlumniProfileDto, @CurrentUser() user: AuthenticatedUser) {
    return this.alumniService.create(dto, resolveTenantScopeCompanyId(user));
  }

  @Get()
  @ApiOperation({ summary: 'Get alumni network profiles' })
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @Query('status') status?: AlumniStatus,
    @Query('rehireEligible') rehireEligible?: string,
    @Query('search') search?: string
  ) {
    return this.alumniService.findAll({
      skip: skip ? Number(skip) : undefined,
      take: take ? Number(take) : undefined,
      status,
      rehireEligible: rehireEligible !== undefined ? rehireEligible === 'true' : undefined,
      search,
      companyId: resolveTenantScopeCompanyId(user),
    });
  }

  @Get('rehire-eligible')
  @ApiOperation({ summary: 'Get rehire-eligible alumni profiles' })
  getRehireEligible(@CurrentUser() user: AuthenticatedUser) {
    return this.alumniService.getRehireEligible(resolveTenantScopeCompanyId(user));
  }

  @Get('resignation/:resignationId')
  @ApiOperation({ summary: 'Get alumni profile by resignation ID' })
  findByResignation(
    @Param('resignationId', ParseUUIDPipe) resignationId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.alumniService.findByResignation(resignationId, resolveTenantScopeCompanyId(user));
  }

  @Post('communications/broadcast')
  @ApiOperation({ summary: 'Send bulk/broadcast alumni communication' })
  sendBulkCommunication(
    @Body() dto: SendBulkAlumniCommunicationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.alumniService.sendBulkCommunication(
      dto,
      user?.id,
      resolveTenantScopeCompanyId(user)
    );
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get alumni profile by ID' })
  findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.alumniService.findOne(id, resolveTenantScopeCompanyId(user));
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update alumni profile' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAlumniProfileDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.alumniService.update(id, dto, resolveTenantScopeCompanyId(user));
  }

  @Post(':id/communications')
  @ApiOperation({ summary: 'Send alumni communication (email/sms)' })
  sendCommunication(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendAlumniCommunicationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.alumniService.sendCommunication(
      id,
      dto,
      user?.id,
      resolveTenantScopeCompanyId(user)
    );
  }

  @Get(':id/communications')
  @ApiOperation({ summary: 'Get communication history for an alumni profile' })
  getCommunications(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.alumniService.getCommunications(id, resolveTenantScopeCompanyId(user));
  }
}
