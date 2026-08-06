import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthenticatedRequest } from '@common/interfaces/authenticated-request.interface';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { ManpowerPlanningService } from './manpower-planning.service';
import {
  ApproveManpowerPlanDto,
  CreateManpowerPlanDto,
  FilterManpowerPlansDto,
  RejectManpowerPlanDto,
  UpdateManpowerPlanDto,
  ValidateRequisitionAgainstPlanDto,
} from './dto';

@ApiTags('Manpower Planning')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
@Controller('manpower-plans')
export class ManpowerPlanningController {
  constructor(private readonly manpowerPlanningService: ManpowerPlanningService) {}

  @Post()
  @ApiOperation({ summary: 'Create annual manpower plan with department budget/headcount details' })
  @ApiResponse({ status: 201, description: 'Manpower plan created successfully' })
  create(@Request() req: AuthenticatedRequest, @Body() dto: CreateManpowerPlanDto) {
    return this.manpowerPlanningService.create(req.user.employee?.id, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List manpower plans by filters' })
  findAll(@Query() filters: FilterManpowerPlansDto) {
    return this.manpowerPlanningService.findAll(filters);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get manpower plan detail' })
  findOne(@Param('id') id: string) {
    return this.manpowerPlanningService.findOne(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update draft manpower plan' })
  update(@Param('id') id: string, @Body() dto: UpdateManpowerPlanDto) {
    return this.manpowerPlanningService.update(id, dto);
  }

  @Post(':id/submit')
  @ApiOperation({ summary: 'Submit manpower plan for approval' })
  submit(@Param('id') id: string) {
    return this.manpowerPlanningService.submit(id);
  }

  @Post(':id/approve')
  @ApiOperation({ summary: 'Approve submitted manpower plan' })
  approve(
    @Param('id') id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: ApproveManpowerPlanDto
  ) {
    return this.manpowerPlanningService.approve(id, req.user.employee?.id, dto.remarks);
  }

  @Post(':id/reject')
  @ApiOperation({ summary: 'Reject submitted manpower plan' })
  reject(@Param('id') id: string, @Body() dto: RejectManpowerPlanDto) {
    return this.manpowerPlanningService.reject(id, dto.reason);
  }

  @Post(':id/close')
  @ApiOperation({ summary: 'Close approved manpower plan' })
  close(@Param('id') id: string) {
    return this.manpowerPlanningService.close(id);
  }

  @Get(':id/gap-analysis')
  @ApiOperation({ summary: 'Compute workforce gap analysis and vacancy tracking' })
  gapAnalysis(@Param('id') id: string) {
    return this.manpowerPlanningService.getGapAnalysis(id);
  }

  @Post('validate-requisition')
  @ApiOperation({ summary: 'Validate requisition against approved manpower and department budget' })
  validateRequisition(@Body() payload: ValidateRequisitionAgainstPlanDto) {
    if (!payload.companyId || !payload.departmentId) {
      throw new BadRequestException('companyId and departmentId are required');
    }
    return this.manpowerPlanningService.validateRequisitionAgainstPlan(payload);
  }
}
