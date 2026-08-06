import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AiRecommendationsService } from './ai-recommendations.service';
import { RecommendationFilterDto } from './dto';
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';

@ApiTags('AI Recommendations')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN', 'SUPER_ADMIN', 'ADMIN')
@Controller('ai-recommendations')
export class AiRecommendationsController {
  constructor(private readonly service: AiRecommendationsService) {}

  @Post('generate/employee/:employeeId')
  @ApiOperation({ summary: 'Generate AI recommendations for an employee' })
  generateForEmployee(
    @Param('employeeId') employeeId: string,
    @Query('companyId') companyId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.generateForEmployee(employeeId, companyId, this.toActorContext(user));
  }

  @Post('generate/company/:companyId')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Generate AI recommendations for all employees in a company' })
  generateForCompany(
    @Param('companyId') companyId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.generateForCompany(companyId, this.toActorContext(user));
  }

  @Get('my')
  @ApiOperation({ summary: 'Get recommendations for the current user' })
  getMyRecommendations(
    @CurrentUser() user: AuthenticatedUser,
    @Query() filters: RecommendationFilterDto
  ) {
    const actor = this.toActorContext(user);
    return this.service.getForEmployee(actor.employeeId, filters, actor);
  }

  @Get('employee/:employeeId')
  @ApiOperation({ summary: 'Get recommendations for a specific employee' })
  getForEmployee(
    @Param('employeeId') employeeId: string,
    @Query() filters: RecommendationFilterDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.service.getForEmployee(employeeId, filters, this.toActorContext(user));
  }

  @Post(':id/view')
  @ApiOperation({ summary: 'Mark recommendation as viewed' })
  markAsViewed(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.markAsViewed(id, this.toActorContext(user));
  }

  @Post(':id/dismiss')
  @ApiOperation({ summary: 'Dismiss a recommendation' })
  dismiss(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.dismiss(id, this.toActorContext(user));
  }

  @Post(':id/acted')
  @ApiOperation({ summary: 'Mark recommendation as acted upon' })
  markAsActedUpon(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.markAsActedUpon(id, this.toActorContext(user));
  }

  @Get('stats/:companyId')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'FINANCE_ADMIN', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Get recommendation statistics' })
  getStats(@Param('companyId') companyId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.getRecommendationStats(companyId, this.toActorContext(user));
  }

  private toActorContext(user: AuthenticatedUser) {
    const employeeId = user?.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('Employee profile is required for recommendation operations');
    }

    const companyId = String(user?.employee?.companyId || user?.companyId || '').trim();
    if (!companyId) {
      throw new BadRequestException('Company context is required for recommendation operations');
    }

    const role = user?.role as { code?: string; name?: string } | undefined;
    return {
      employeeId,
      companyId,
      roleCode: role?.code ?? role?.name ?? null,
    };
  }
}
