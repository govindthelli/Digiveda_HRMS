import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { AuthenticatedRequest } from '@common/interfaces/authenticated-request.interface';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { JobRequisitionsService } from './job-requisitions.service';
import {
  ApproveRequisitionDto,
  CreateJobRequisitionDto,
  UpdateJobRequisitionDto,
  FilterJobRequisitionsDto,
  RejectRequisitionDto,
} from './dto';

@ApiTags('Job Requisitions')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
@Controller('job-requisitions')
export class JobRequisitionsController {
  constructor(private readonly jobRequisitionsService: JobRequisitionsService) {}

  @Post()
  @ApiOperation({ summary: 'Create a new job requisition' })
  @ApiResponse({ status: 201, description: 'Job requisition created successfully' })
  @ApiResponse({ status: 400, description: 'Invalid input data' })
  create(@Request() req: AuthenticatedRequest, @Body() dto: CreateJobRequisitionDto) {
    const employeeId = req.user.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('Employee context missing on authenticated user');
    }
    return this.jobRequisitionsService.create(employeeId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Get all job requisitions' })
  @ApiResponse({ status: 200, description: 'List of job requisitions returned successfully' })
  findAll(@Query() filters: FilterJobRequisitionsDto) {
    return this.jobRequisitionsService.findAll(filters);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a job requisition by ID' })
  @ApiResponse({ status: 200, description: 'Job requisition returned successfully' })
  @ApiResponse({ status: 404, description: 'Job requisition not found' })
  findOne(@Param('id') id: string) {
    return this.jobRequisitionsService.findOne(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a job requisition' })
  @ApiResponse({ status: 200, description: 'Job requisition updated successfully' })
  @ApiResponse({ status: 404, description: 'Job requisition not found' })
  update(@Param('id') id: string, @Body() dto: UpdateJobRequisitionDto) {
    return this.jobRequisitionsService.update(id, dto);
  }

  @Post(':id/submit')
  @ApiOperation({ summary: 'Submit a job requisition for approval' })
  @ApiResponse({ status: 200, description: 'Job requisition submitted for approval' })
  @ApiResponse({ status: 404, description: 'Job requisition not found' })
  submitForApproval(@Param('id') id: string) {
    return this.jobRequisitionsService.submitForApproval(id);
  }

  @Post(':id/approve')
  @ApiOperation({ summary: 'Approve a job requisition' })
  @ApiResponse({ status: 200, description: 'Job requisition approved successfully' })
  @ApiResponse({ status: 404, description: 'Job requisition not found' })
  approve(
    @Param('id') id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: ApproveRequisitionDto
  ) {
    const employeeId = req.user.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('Employee context missing on authenticated user');
    }
    return this.jobRequisitionsService.approve(id, employeeId, dto.stepType, dto.remarks, req.user);
  }

  @Post(':id/reject')
  @ApiOperation({ summary: 'Reject a job requisition' })
  @ApiResponse({ status: 200, description: 'Job requisition rejected successfully' })
  @ApiResponse({ status: 404, description: 'Job requisition not found' })
  reject(
    @Param('id') id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: RejectRequisitionDto
  ) {
    const employeeId = req.user.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('Employee context missing on authenticated user');
    }
    return this.jobRequisitionsService.reject(id, dto.reason, dto.stepType, employeeId, req.user);
  }

  @Post(':id/open')
  @ApiOperation({ summary: 'Open a job requisition' })
  @ApiResponse({ status: 200, description: 'Job requisition opened successfully' })
  @ApiResponse({ status: 404, description: 'Job requisition not found' })
  open(@Param('id') id: string) {
    return this.jobRequisitionsService.open(id);
  }

  @Post(':id/close')
  @ApiOperation({ summary: 'Close a job requisition' })
  @ApiResponse({ status: 200, description: 'Job requisition closed successfully' })
  @ApiResponse({ status: 404, description: 'Job requisition not found' })
  close(@Param('id') id: string) {
    return this.jobRequisitionsService.close(id);
  }

  @Post(':id/hold')
  @ApiOperation({ summary: 'Put a job requisition on hold' })
  @ApiResponse({ status: 200, description: 'Job requisition put on hold successfully' })
  @ApiResponse({ status: 404, description: 'Job requisition not found' })
  hold(@Param('id') id: string) {
    return this.jobRequisitionsService.hold(id);
  }

  @Post(':id/send-back')
  @ApiOperation({ summary: 'Send a pending requisition back to draft with a comment' })
  sendBack(
    @Param('id') id: string,
    @Request() req: AuthenticatedRequest,
    @Body() dto: RejectRequisitionDto
  ) {
    const employeeId = req.user.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('Employee context missing on authenticated user');
    }
    return this.jobRequisitionsService.sendBack(id, dto.reason, employeeId, req.user);
  }

  @Post(':id/resume')
  @ApiOperation({ summary: 'Resume a requisition that is on hold' })
  resume(@Param('id') id: string) {
    return this.jobRequisitionsService.resume(id);
  }
}
