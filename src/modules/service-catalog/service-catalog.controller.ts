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
import { ServiceCatalogService } from './service-catalog.service';
import {
  ApproveServiceRequestDto,
  AssignServiceRequestDto,
  CloseServiceRequestDto,
  CreateServiceCatalogItemDto,
  CreateServiceRequestDto,
  FulfillServiceRequestDto,
  UpdateServiceCatalogItemDto,
  UpdateServiceRequestStatusDto,
} from './dto';

@ApiTags('Service Catalog')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
@Controller('helpdesk/services')
export class ServiceCatalogController {
  constructor(private readonly serviceCatalogService: ServiceCatalogService) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Create service catalog definition' })
  @ApiResponse({ status: 201, description: 'Service definition created' })
  createService(@Body() dto: CreateServiceCatalogItemDto, @CurrentUser() user: AuthenticatedUser) {
    return this.serviceCatalogService.createServiceItem(
      dto,
      this.requireEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Get()
  @ApiOperation({ summary: 'List service catalog definitions' })
  findServices(
    @Query('status') status?: string,
    @Query('category') category?: string,
    @Query('search') search?: string,
    @Query('isActive') isActive?: string,
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.serviceCatalogService.findServiceItems(
      {
        status,
        category,
        search,
        isActive,
        skip,
        take,
      },
      this.toActorContext(user)
    );
  }

  @Get('dashboard')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Service catalog dashboard and analytics' })
  getDashboard(@CurrentUser() user: AuthenticatedUser) {
    return this.serviceCatalogService.getDashboardStats(this.toActorContext(user));
  }

  @Get('analytics')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Per-service analytics and SLA metrics' })
  getAnalytics(@CurrentUser() user: AuthenticatedUser) {
    return this.serviceCatalogService.getServiceAnalytics(this.toActorContext(user));
  }

  @Get('requests')
  @ApiOperation({ summary: 'List service requests' })
  findRequests(
    @Query('serviceId') serviceId?: string,
    @Query('requesterId') requesterId?: string,
    @Query('approverId') approverId?: string,
    @Query('status') status?: string,
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.serviceCatalogService.findServiceRequests(
      {
        serviceId,
        requesterId,
        approverId,
        status,
        skip,
        take,
      },
      this.toActorContext(user)
    );
  }

  @Get('requests/:id')
  @ApiOperation({ summary: 'Get one service request' })
  findRequest(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.serviceCatalogService.findOneServiceRequest(id, this.toActorContext(user));
  }

  @Post('requests/process-sla')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Run service request SLA breach processing now' })
  processRequestSla(@CurrentUser() user: AuthenticatedUser) {
    return this.serviceCatalogService.runServiceRequestSlaProcessing(this.toActorContext(user));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one service definition' })
  findService(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.serviceCatalogService.findOneServiceItem(id, this.toActorContext(user));
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Update service definition' })
  updateService(
    @Param('id') id: string,
    @Body() dto: UpdateServiceCatalogItemDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.serviceCatalogService.updateServiceItem(id, dto, this.toActorContext(user));
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Deactivate service definition' })
  deactivateService(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.serviceCatalogService.deactivateServiceItem(id, this.toActorContext(user));
  }

  @Post(':id/requests')
  @ApiOperation({ summary: 'Create service request from catalog item' })
  createRequest(
    @Param('id') id: string,
    @Body() dto: CreateServiceRequestDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.serviceCatalogService.createServiceRequest(
      id,
      dto,
      this.requireEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Patch('requests/:id/approve')
  @ApiOperation({ summary: 'Approve or reject service request' })
  approveRequest(
    @Param('id') id: string,
    @Body() dto: ApproveServiceRequestDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.serviceCatalogService.approveServiceRequest(
      id,
      dto,
      this.requireEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Patch('requests/:id/assign')
  @ApiOperation({ summary: 'Assign request for execution' })
  assignRequest(
    @Param('id') id: string,
    @Body() dto: AssignServiceRequestDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.serviceCatalogService.assignServiceRequest(id, dto, this.toActorContext(user));
  }

  @Patch('requests/:id/status')
  @ApiOperation({ summary: 'Update request status' })
  updateRequestStatus(
    @Param('id') id: string,
    @Body() dto: UpdateServiceRequestStatusDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.serviceCatalogService.updateServiceRequestStatus(
      id,
      dto,
      this.toActorContext(user)
    );
  }

  @Patch('requests/:id/fulfill')
  @ApiOperation({ summary: 'Mark request as fulfilled' })
  fulfillRequest(
    @Param('id') id: string,
    @Body() dto: FulfillServiceRequestDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.serviceCatalogService.fulfillServiceRequest(id, dto, this.toActorContext(user));
  }

  @Patch('requests/:id/close')
  @ApiOperation({ summary: 'Close service request with feedback' })
  closeRequest(
    @Param('id') id: string,
    @Body() dto: CloseServiceRequestDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.serviceCatalogService.closeServiceRequest(id, dto, this.toActorContext(user));
  }

  private requireEmployeeId(user: AuthenticatedUser): string {
    const employeeId = user?.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('Employee profile is required for this operation');
    }
    return employeeId;
  }

  private toActorContext(user?: AuthenticatedUser): {
    employeeId?: string;
    roleCode?: string;
    companyId?: string;
  } {
    const role = user?.role as { code?: string; name?: string } | undefined;
    return {
      employeeId: user?.employee?.id,
      roleCode: role?.code ?? role?.name,
      companyId: user?.employee?.companyId ?? user?.companyId,
    };
  }
}
