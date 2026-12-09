import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { LearningAnalyticsService } from './learning-analytics.service';
import { LEARNING_ANALYTICS_ROLES, LEARNING_ANALYTICS_VIEWER_ROLES } from '../../common/constants/learning-roles';

@ApiTags('Learning Analytics')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles(...LEARNING_ANALYTICS_VIEWER_ROLES)
@Controller('learning-analytics')
export class LearningAnalyticsController {
  constructor(private readonly analyticsService: LearningAnalyticsService) {}

  @Get('dashboard')
  @Roles(...LEARNING_ANALYTICS_ROLES)
  @ApiOperation({ summary: 'Get overall learning analytics dashboard' })
  getOverallDashboard(@CurrentUser() user: AuthenticatedUser) {
    return this.analyticsService.getOverallDashboard(user);
  }

  @Get('course-completion')
  @Roles(...LEARNING_ANALYTICS_ROLES)
  @ApiOperation({ summary: 'Get course completion analytics' })
  getCourseCompletion(@CurrentUser() user: AuthenticatedUser) {
    return this.analyticsService.getCourseCompletionRates(user);
  }

  @Get('time-learning')
  @Roles(...LEARNING_ANALYTICS_ROLES)
  @ApiOperation({ summary: 'Get learning time analytics' })
  getTimeLearning(@CurrentUser() user: AuthenticatedUser) {
    return this.analyticsService.getTimeLearningMetrics(user);
  }

  @Get('assessment-scores')
  @Roles(...LEARNING_ANALYTICS_ROLES)
  @ApiOperation({ summary: 'Get assessment score analytics' })
  getAssessmentScores(@CurrentUser() user: AuthenticatedUser) {
    return this.analyticsService.getAssessmentScoreMetrics(user);
  }

  @Get('skill-improvement')
  @Roles(...LEARNING_ANALYTICS_ROLES)
  @ApiOperation({ summary: 'Get skill improvement analytics' })
  getSkillImprovement(@CurrentUser() user: AuthenticatedUser) {
    return this.analyticsService.getSkillImprovementMetrics(user);
  }

  @Get('training-roi')
  @Roles(...LEARNING_ANALYTICS_ROLES)
  @ApiOperation({ summary: 'Get training ROI analytics' })
  getTrainingROI(@CurrentUser() user: AuthenticatedUser) {
    return this.analyticsService.getTrainingROI(user);
  }

  @Get('compliance')
  @Roles(...LEARNING_ANALYTICS_ROLES)
  @ApiOperation({ summary: 'Get compliance analytics' })
  getComplianceStatus(@CurrentUser() user: AuthenticatedUser) {
    return this.analyticsService.getComplianceStatus(user);
  }

  @Get('budget')
  @Roles(...LEARNING_ANALYTICS_ROLES)
  @ApiOperation({ summary: 'Get learning budget utilization analytics' })
  getBudgetUtilization(@CurrentUser() user: AuthenticatedUser) {
    return this.analyticsService.getLearningBudgetUtilization(user);
  }

  @Get('individual/:employeeId')
  @ApiOperation({ summary: 'Get individual learning analytics by employee ID' })
  getIndividualDashboard(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.analyticsService.getIndividualDashboard(employeeId, user);
  }

  @Get('team/:managerId')
  @Roles(...LEARNING_ANALYTICS_ROLES)
  @ApiOperation({ summary: 'Get team learning analytics by manager ID' })
  getTeamReport(@Param('managerId') managerId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.analyticsService.getTeamLearningReport(managerId, user);
  }
}
