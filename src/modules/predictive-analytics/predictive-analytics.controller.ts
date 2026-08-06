import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PredictiveAnalyticsService } from './predictive-analytics.service';
import { PredictionFilterDto, AcknowledgePredictionDto } from './dto';
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AnalyticsAccessGuard } from '../../common/guards/analytics-access.guard';
import { AnalyticsFeatureAccess } from '../../common/decorators/analytics-feature.decorator';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';

@ApiTags('Predictive Analytics')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard, AnalyticsAccessGuard)
@AnalyticsFeatureAccess('predictive')
@Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN', 'FINANCE_ADMIN')
@Controller('predictive-analytics')
export class PredictiveAnalyticsController {
  constructor(private readonly service: PredictiveAnalyticsService) {}

  @Post('attrition/run/:companyId')
  @ApiOperation({ summary: 'Run attrition prediction model for a company' })
  runAttritionPrediction(
    @Param('companyId') companyId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.runAttritionPrediction(companyId, this.toActorContext(user));
  }

  @Get('attrition')
  @ApiOperation({ summary: 'Get attrition predictions with filters' })
  getAttritionPredictions(
    @Query() filters: PredictionFilterDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.getAttritionPredictions(filters, this.toActorContext(user));
  }

  @Get('attrition/summary/:companyId')
  @ApiOperation({ summary: 'Get attrition risk summary by risk level' })
  getAttritionSummary(
    @Param('companyId') companyId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.getAttritionSummary(companyId, this.toActorContext(user));
  }

  @Post('attrition/:id/acknowledge')
  @ApiOperation({ summary: 'Acknowledge an attrition prediction and record action' })
  acknowledgePrediction(
    @Param('id') id: string,
    @Body() dto: AcknowledgePredictionDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.acknowledgePrediction(id, dto, this.toActorContext(user));
  }

  @Post('workforce-forecast/run/:companyId')
  @ApiOperation({ summary: 'Run workforce forecast model' })
  runWorkforceForecast(
    @Param('companyId') companyId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.runWorkforceForecast(companyId, this.toActorContext(user));
  }

  @Get('workforce-forecast/:companyId')
  @ApiOperation({ summary: 'Get workforce forecasts' })
  getWorkforceForecasts(
    @Param('companyId') companyId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('departmentId') departmentId?: string
  ) {
    return this.service.getWorkforceForecasts(companyId, this.toActorContext(user), departmentId);
  }

  @Get('performance-trajectory/:companyId')
  @ApiOperation({ summary: 'Get performance trajectory analysis' })
  getPerformanceTrajectory(
    @Param('companyId') companyId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.getPerformanceTrajectory(companyId, this.toActorContext(user));
  }

  @Get('absenteeism-patterns/:companyId')
  @ApiOperation({ summary: 'Get absenteeism pattern analysis' })
  getAbsenteeismPatterns(
    @Param('companyId') companyId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.getAbsenteeismPatterns(companyId, this.toActorContext(user));
  }

  @Get('early-warning-alerts/:companyId')
  @ApiOperation({ summary: 'Get early warning alerts for high-risk attrition cases' })
  getEarlyWarningAlerts(
    @Param('companyId') companyId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.getEarlyWarningAlerts(companyId, this.toActorContext(user));
  }

  @Get('performance-predictions/:companyId')
  @ApiOperation({ summary: 'Get high performer identification and development needs prediction' })
  getPerformancePredictions(
    @Param('companyId') companyId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.getPerformancePredictions(companyId, this.toActorContext(user));
  }

  @Get('workforce-planning-insights/:companyId')
  @ApiOperation({
    summary: 'Get demand forecasting, supply analysis, gap prediction, and hiring recommendations',
  })
  getWorkforcePlanningInsights(
    @Param('companyId') companyId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.getWorkforcePlanningInsights(companyId, this.toActorContext(user));
  }

  private toActorContext(user: AuthenticatedUser) {
    const employeeId = user?.employee?.id;
    if (!employeeId) {
      throw new BadRequestException(
        'Employee profile is required for predictive analytics operations'
      );
    }

    const companyId = String(user?.employee?.companyId || user?.companyId || '').trim();
    if (!companyId) {
      throw new BadRequestException(
        'Company context is required for predictive analytics operations'
      );
    }

    const role = user?.role as { code?: string; name?: string } | undefined;
    return {
      employeeId,
      companyId,
      roleCode: role?.code ?? role?.name ?? null,
    };
  }
}
