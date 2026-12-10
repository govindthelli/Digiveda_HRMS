import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Redirect,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  AllowAnyAuthenticated,
  CurrentUser,
  RequirePermission,
  Roles,
} from '../../../common/decorators';
import { AnalyticsFeatureAccess } from '../../../common/decorators/analytics-feature.decorator';
import { AnalyticsAccessGuard } from '../../../common/guards/analytics-access.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../../common/interfaces/authenticated-request.interface';
import { getRequestIpAddress } from '../../../common/utils/request-ip.util';
import {
  ListScheduledReportDeliveriesQueryDto,
  ListScheduledReportRunsQueryDto,
  ResendScheduledReportDeliveryDto,
  ScheduledDeliveryCompanyQueryDto,
  UpdateScheduledDeliverySettingsDto,
} from '../dto/scheduled-delivery.dto';
import {
  RequestMeta,
  SCHEDULED_DELIVERY_PERMISSIONS,
  ScheduledReportDeliveriesService,
} from './scheduled-report-deliveries.service';

/**
 * Role gate (compat). The permission decides: reports.scheduled_delivery.read for HR and
 * company administrators, .resend for designated report administrators (granted on
 * /settings/roles), .manage for company administrators. ADMIN gets no bypass.
 */
const READ_ROLES = ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN'];
const MANAGE_ROLES = ['SUPER_ADMIN', 'ADMIN'];

type RequestLike = {
  ip?: string;
  socket?: { remoteAddress?: string };
  headers?: Record<string, string | string[] | undefined>;
  originalUrl?: string;
  url?: string;
  method?: string;
};

export function requestMeta(request: RequestLike): RequestMeta {
  const agent = request?.headers?.['user-agent'];
  return {
    ipAddress: getRequestIpAddress(request as never),
    userAgent: Array.isArray(agent) ? agent[0] : agent,
    requestPath: String(request?.originalUrl || request?.url || '').split('?')[0],
    requestMethod: request?.method,
  };
}

@ApiTags('Report Deliveries')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard, AnalyticsAccessGuard)
@AnalyticsFeatureAccess('reports')
@Controller('report-deliveries')
export class ScheduledReportDeliveriesController {
  constructor(private readonly deliveries: ScheduledReportDeliveriesService) {}

  @Get('summary')
  @Roles(...READ_ROLES)
  @RequirePermission(SCHEDULED_DELIVERY_PERMISSIONS.read)
  @ApiOperation({
    summary: 'Delivery ledger health for the company: counts, oldest due row, paused runs',
  })
  summary(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ScheduledDeliveryCompanyQueryDto,
    @Req() request: RequestLike
  ) {
    return this.deliveries.getSummary(user, query.companyId, requestMeta(request));
  }

  @Get('runs')
  @Roles(...READ_ROLES)
  @RequirePermission(SCHEDULED_DELIVERY_PERMISSIONS.read)
  @ApiOperation({ summary: 'List scheduled report runs' })
  listRuns(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListScheduledReportRunsQueryDto,
    @Req() request: RequestLike
  ) {
    return this.deliveries.listRuns(user, query, requestMeta(request));
  }

  @Get('runs/:runId')
  @Roles(...READ_ROLES)
  @RequirePermission(SCHEDULED_DELIVERY_PERMISSIONS.read)
  @ApiOperation({ summary: 'One run with its per-recipient deliveries' })
  getRun(
    @CurrentUser() user: AuthenticatedUser,
    @Param('runId', ParseUUIDPipe) runId: string,
    @Query() query: ScheduledDeliveryCompanyQueryDto,
    @Req() request: RequestLike
  ) {
    return this.deliveries.getRun(user, runId, query.companyId, requestMeta(request));
  }

  @Get('deliveries')
  @Roles(...READ_ROLES)
  @RequirePermission(SCHEDULED_DELIVERY_PERMISSIONS.read)
  @ApiOperation({ summary: 'List deliveries, e.g. status=UNCERTAIN or status=FAILED' })
  listDeliveries(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListScheduledReportDeliveriesQueryDto,
    @Req() request: RequestLike
  ) {
    return this.deliveries.listDeliveries(user, query, requestMeta(request));
  }

  @Get('deliveries/:deliveryId/attempts')
  @Roles(...READ_ROLES)
  @RequirePermission(SCHEDULED_DELIVERY_PERMISSIONS.read)
  @ApiOperation({ summary: 'Attempt history for one delivery' })
  listAttempts(
    @CurrentUser() user: AuthenticatedUser,
    @Param('deliveryId', ParseUUIDPipe) deliveryId: string,
    @Query() query: ScheduledDeliveryCompanyQueryDto,
    @Req() request: RequestLike
  ) {
    return this.deliveries.listAttempts(user, deliveryId, query.companyId, requestMeta(request));
  }

  @Post('deliveries/:deliveryId/resend')
  @Roles(...READ_ROLES)
  @RequirePermission(SCHEDULED_DELIVERY_PERMISSIONS.resend)
  @ApiOperation({
    summary: 'Queue a FAILED or UNCERTAIN delivery to be sent again (reason required, audited)',
  })
  resend(
    @CurrentUser() user: AuthenticatedUser,
    @Param('deliveryId', ParseUUIDPipe) deliveryId: string,
    @Body() dto: ResendScheduledReportDeliveryDto,
    @Req() request: RequestLike
  ) {
    return this.deliveries.resend(user, deliveryId, dto, requestMeta(request));
  }

  @Get('settings')
  @Roles(...READ_ROLES)
  @RequirePermission(SCHEDULED_DELIVERY_PERMISSIONS.read)
  @ApiOperation({ summary: 'Delivery ledger flag for the company' })
  getSettings(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ScheduledDeliveryCompanyQueryDto
  ) {
    return this.deliveries.getSettings(user, query.companyId);
  }

  @Put('settings')
  @Roles(...MANAGE_ROLES)
  @RequirePermission(SCHEDULED_DELIVERY_PERMISSIONS.manage)
  @ApiOperation({ summary: 'Turn the delivery ledger on or off for the company (audited)' })
  updateSettings(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateScheduledDeliverySettingsDto,
    @Req() request: RequestLike
  ) {
    return this.deliveries.updateSettings(user, dto, requestMeta(request));
  }
}

/**
 * Recipient download of an oversized export (D5). Any signed-in user may call it; the service
 * returns 404 unless the caller is that delivery's recipient in that company.
 */
@ApiTags('Report Deliveries')
@ApiBearerAuth('JWT-auth')
@Controller('report-deliveries/downloads')
export class ScheduledReportExportDownloadController {
  constructor(private readonly deliveries: ScheduledReportDeliveriesService) {}

  @Get(':deliveryId')
  @AllowAnyAuthenticated()
  @Redirect()
  @ApiOperation({ summary: 'Download a scheduled report export that was too large to attach' })
  async download(
    @CurrentUser() user: AuthenticatedUser,
    @Param('deliveryId', ParseUUIDPipe) deliveryId: string,
    @Req() request: RequestLike
  ) {
    const { url } = await this.deliveries.createRecipientDownload(
      user,
      deliveryId,
      requestMeta(request)
    );
    return { url, statusCode: 302 };
  }
}
