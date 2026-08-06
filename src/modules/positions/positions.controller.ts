import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PositionsService } from './positions.service';
import {
  AssignPositionDto,
  ClonePositionDto,
  CreatePositionDto,
  CreatePositionRequisitionDto,
  PositionFilterDto,
  PositionApprovalStepInputDto,
  ReviewPositionApprovalStepDto,
  UpdatePositionDto,
  UpdatePositionWorkflowDto,
} from './dto';

@ApiTags('Positions')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
@Controller('positions')
export class PositionsController {
  constructor(private readonly positionsService: PositionsService) {}

  private resolveCompanyId(
    companyIdFromQuery: string | undefined,
    user: AuthenticatedUser | null
  ): string {
    const companyId =
      companyIdFromQuery || (user?.employee?.companyId as string | undefined) || user?.companyId;
    if (!companyId) {
      throw new BadRequestException('companyId is required');
    }
    return companyId;
  }

  private requireActorEmployee(user: AuthenticatedUser | null): string {
    const actorEmployeeId = user?.employee?.id as string | undefined;
    if (!actorEmployeeId) {
      throw new ForbiddenException('Employee profile is required');
    }
    return actorEmployeeId;
  }

  @Post()
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Create position' })
  @ApiResponse({ status: 201, description: 'Position created successfully' })
  create(@Body() dto: CreatePositionDto, @CurrentUser() user: AuthenticatedUser | null) {
    return this.positionsService.create(dto, user?.employee?.id as string | undefined);
  }

  @Get()
  @ApiOperation({ summary: 'Get positions (paginated with filters)' })
  @ApiQuery({ name: 'companyId', required: false })
  findAll(@Query() filterDto: PositionFilterDto, @CurrentUser() user: AuthenticatedUser | null) {
    const companyId = this.resolveCompanyId(filterDto.companyId, user);
    return this.positionsService.findAll(companyId, filterDto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get position by ID' })
  findOne(@Param('id') id: string) {
    return this.positionsService.findOne(id);
  }

  @Get(':id/approval-steps')
  @ApiOperation({ summary: 'Get position approval chain' })
  getApprovalSteps(@Param('id') id: string) {
    return this.positionsService.getApprovalSteps(id);
  }

  @Patch(':id/approval-steps')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Replace position approval chain' })
  setApprovalSteps(
    @Param('id') id: string,
    @Body() steps: PositionApprovalStepInputDto[],
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.positionsService.setApprovalSteps(
      id,
      steps,
      user?.employee?.id as string | undefined
    );
  }

  @Patch(':id/approval-steps/:stepId/review')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Approve or reject a position approval step' })
  reviewApprovalStep(
    @Param('id') id: string,
    @Param('stepId') stepId: string,
    @Body() dto: ReviewPositionApprovalStepDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const actorEmployeeId = this.requireActorEmployee(user);
    return this.positionsService.reviewApprovalStep(id, stepId, dto, actorEmployeeId);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Update position' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdatePositionDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.positionsService.update(id, dto, user?.employee?.id as string | undefined);
  }

  @Patch(':id/workflow')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Update position workflow status' })
  updateWorkflow(
    @Param('id') id: string,
    @Body() dto: UpdatePositionWorkflowDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.positionsService.updateWorkflow(id, dto, user?.employee?.id as string | undefined);
  }

  @Patch(':id/assign')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Assign or unassign employee from position' })
  assignEmployee(
    @Param('id') id: string,
    @Body() dto: AssignPositionDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.positionsService.assignEmployee(id, dto, user?.employee?.id as string | undefined);
  }

  @Post(':id/clone')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Clone position' })
  clone(
    @Param('id') id: string,
    @Body() dto: ClonePositionDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.positionsService.clone(id, dto, user?.employee?.id as string | undefined);
  }

  @Post(':id/requisition')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Create requisition from position' })
  createRequisition(
    @Param('id') id: string,
    @Body() dto: CreatePositionRequisitionDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const actorEmployeeId = this.requireActorEmployee(user);
    return this.positionsService.createRequisitionFromPosition(id, dto, actorEmployeeId);
  }

  @Get(':id/history')
  @ApiOperation({ summary: 'Get position history' })
  getHistory(@Param('id') id: string) {
    return this.positionsService.getHistory(id);
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Delete position (soft delete when dependencies exist)' })
  remove(@Param('id') id: string) {
    return this.positionsService.remove(id);
  }
}
