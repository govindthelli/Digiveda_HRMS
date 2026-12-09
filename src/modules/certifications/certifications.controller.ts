import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { CertificationsService } from './certifications.service';
import {
  AssignCertificationDto,
  CreateCertificationDto,
  UpdateCertificationDto,
  UpdateEmployeeCertificationDto,
} from './dto';

const LEARNING_ADMIN_ROLES = ['MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN'];
const LEARNER_ROLES = ['EMPLOYEE', ...LEARNING_ADMIN_ROLES];

@ApiTags('Certifications')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Controller('certifications')
export class CertificationsController {
  constructor(private readonly certificationsService: CertificationsService) {}

  @Post()
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Create a new certification' })
  @ApiResponse({ status: 201, description: 'Certification created successfully' })
  @ApiResponse({ status: 400, description: 'Invalid input data' })
  create(@Body() dto: CreateCertificationDto) {
    return this.certificationsService.create(dto);
  }

  @Get()
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get all certifications with optional filters' })
  @ApiResponse({ status: 200, description: 'Certifications retrieved successfully' })
  findAll(
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @Query('category') category?: string,
    @Query('isInternal') isInternal?: string,
    @Query('search') search?: string
  ) {
    return this.certificationsService.findAll({
      skip,
      take,
      category,
      isInternal: isInternal !== undefined ? isInternal === 'true' : undefined,
      search,
    });
  }

  @Get('dashboard')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Get certifications dashboard statistics' })
  @ApiResponse({ status: 200, description: 'Dashboard statistics retrieved successfully' })
  getDashboard(@CurrentUser() user: AuthenticatedUser) {
    return this.certificationsService.getDashboardStats(user);
  }

  @Get('expiring')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Get certifications expiring within a given number of days' })
  @ApiResponse({ status: 200, description: 'Expiring certifications retrieved successfully' })
  getExpiring(@CurrentUser() user: AuthenticatedUser, @Query('days') days?: number) {
    return this.certificationsService.getExpiringCertifications(days ? Number(days) : 30, user);
  }

  @Get('employee/:employeeId')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get all certifications for an employee' })
  @ApiResponse({ status: 200, description: 'Employee certifications retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Employee not found' })
  getEmployeeCertifications(
    @Param('employeeId') employeeId: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    this.ensureSelfOrLearningAdmin(user, employeeId, 'You can only access your own certifications');
    return this.certificationsService.getEmployeeCertifications(employeeId, user);
  }

  @Get(':id')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Get a certification by ID' })
  @ApiResponse({ status: 200, description: 'Certification retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Certification not found' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.certificationsService.findOne(id, user);
  }

  @Patch(':id')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Update a certification by ID' })
  @ApiResponse({ status: 200, description: 'Certification updated successfully' })
  @ApiResponse({ status: 404, description: 'Certification not found' })
  update(@Param('id') id: string, @Body() dto: UpdateCertificationDto) {
    return this.certificationsService.update(id, dto);
  }

  @Post('assign')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Assign a certification to an employee' })
  @ApiResponse({ status: 201, description: 'Certification assigned successfully' })
  @ApiResponse({ status: 400, description: 'Invalid assignment data' })
  assignToEmployee(@Body() dto: AssignCertificationDto, @CurrentUser() user: AuthenticatedUser) {
    return this.certificationsService.assignToEmployee(dto, user);
  }

  @Patch('employee-certifications/:id')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Update an employee certification record' })
  @ApiResponse({ status: 200, description: 'Employee certification updated successfully' })
  @ApiResponse({ status: 404, description: 'Employee certification not found' })
  async updateEmployeeCertification(
    @Param('id') id: string,
    @Body() dto: UpdateEmployeeCertificationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const record = await this.certificationsService.getEmployeeCertificationRecord(id, user);
    if (this.isLearningAdmin(user)) {
      return this.certificationsService.updateEmployeeCertification(id, dto, user);
    }

    this.ensureSelfOrLearningAdmin(
      user,
      record.employeeId,
      'You can only update your own certification proof'
    );
    return this.certificationsService.updateEmployeeCertification(
      id,
      {
        proofUrl: dto.proofUrl,
        notes: dto.notes,
      },
      user
    );
  }

  @Post('employee-certifications/:id/generate-certificate')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Generate certificate artifact for an employee certification' })
  @ApiResponse({ status: 200, description: 'Certificate generated successfully' })
  @ApiResponse({ status: 404, description: 'Employee certification not found' })
  async generateEmployeeCertificate(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser
  ) {
    const record = await this.certificationsService.getEmployeeCertificationRecord(id, user);
    this.ensureSelfOrLearningAdmin(
      user,
      record.employeeId,
      'You can only generate your own certificates'
    );
    return this.certificationsService.generateEmployeeCertificate(id);
  }

  @Get('certificate-files/:id.pdf')
  @Roles(...LEARNER_ROLES)
  @ApiOperation({ summary: 'Download generated certificate PDF for an employee certification' })
  @ApiResponse({ status: 200, description: 'Certificate PDF returned successfully' })
  @ApiResponse({ status: 404, description: 'Employee certification not found' })
  async downloadEmployeeCertificate(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res() res: Response
  ) {
    const record = await this.certificationsService.getEmployeeCertificationRecord(id, user);
    this.ensureSelfOrLearningAdmin(
      user,
      record.employeeId,
      'You can only download your own certificates'
    );
    const pdf = await this.certificationsService.renderCertificatePdf(id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="certification-${id}.pdf"`);
    res.send(pdf);
  }

  @Post('reminders/renewal')
  @Roles(...LEARNING_ADMIN_ROLES)
  @ApiOperation({ summary: 'Send renewal reminders for expiring certifications' })
  @ApiResponse({ status: 200, description: 'Renewal reminders processed successfully' })
  sendRenewalReminders(@Query('days') days?: number) {
    return this.certificationsService.sendRenewalReminders(days ? Number(days) : 30);
  }

  private isLearningAdmin(user: AuthenticatedUser | null | undefined) {
    const roleCode = String(user?.role?.code || '').toUpperCase();
    return LEARNING_ADMIN_ROLES.includes(roleCode);
  }

  private requireEmployeeId(user: AuthenticatedUser | null | undefined) {
    const employeeId = user?.employee?.id;
    if (!employeeId) {
      throw new ForbiddenException('Employee profile is required for this certification action');
    }
    return employeeId;
  }

  private ensureSelfOrLearningAdmin(
    user: AuthenticatedUser | null | undefined,
    employeeId: string,
    message: string
  ) {
    if (this.isLearningAdmin(user)) return;
    if (this.requireEmployeeId(user) !== employeeId) {
      throw new ForbiddenException(message);
    }
  }
}
