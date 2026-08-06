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
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { GradesService } from './grades.service';
import {
  CreateGradeChangeRequestDto,
  CreateGradeDto,
  GradeChangeRequestFilterDto,
  ReviewGradeChangeRequestDto,
  UpdateGradeDto,
} from './dto';
import { CompanyPaginationDto } from '../../common/dto';

const ORGANIZATION_READ_ROLES = [
  'SUPER_ADMIN',
  'ADMIN',
  'HR_ADMIN',
  'HR_MANAGER',
  'MANAGER',
  'EMPLOYEE',
  'FINANCE_ADMIN',
  'FINANCE_MANAGER',
  'L&D_MANAGER',
];

@ApiTags('Grades')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('SUPER_ADMIN', 'HR_ADMIN')
@Controller('grades')
export class GradesController {
  constructor(private readonly gradesService: GradesService) {}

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

  private requireEmployeeId(user: AuthenticatedUser | null): string {
    const employeeId = user?.employee?.id as string | undefined;
    if (!employeeId) {
      throw new ForbiddenException('Employee profile is required');
    }
    return employeeId;
  }

  /**
   * A caller is "self-service only" when their role is not one of the privileged
   * HR/admin roles that may act on behalf of arbitrary employees. Such callers are
   * restricted to their own employee record for grade-change requests.
   */
  private isSelfServiceOnly(user: AuthenticatedUser | null): boolean {
    const roleCode = String(user?.role?.code || '')
      .trim()
      .toUpperCase();
    return !['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER'].includes(roleCode);
  }

  @Post()
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Create grade' })
  create(@Body() createGradeDto: CreateGradeDto) {
    return this.gradesService.create(createGradeDto);
  }

  @Get()
  @Roles(...ORGANIZATION_READ_ROLES)
  @ApiOperation({ summary: 'Get all grades' })
  @ApiQuery({ name: 'companyId', required: false })
  findAll(@Query() query: CompanyPaginationDto, @CurrentUser() user: AuthenticatedUser | null) {
    const { companyId, page, limit, search, sortBy, sortOrder } = query;
    return this.gradesService.findAll(this.resolveCompanyId(companyId, user), {
      page,
      limit,
      search,
      sortBy,
      sortOrder,
    });
  }

  @Post('change-requests')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'Create grade change request workflow item' })
  async createGradeChangeRequest(
    @Body() dto: CreateGradeChangeRequestDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const requesterEmployeeId = user?.employee?.id as string | undefined;

    // Self-service (EMPLOYEE) callers may only file a grade-change request for
    // themselves: force the target employeeId to the authenticated employee and
    // reject attempts to target a colleague. HR/SUPER_ADMIN may target anyone.
    if (this.isSelfServiceOnly(user)) {
      if (!requesterEmployeeId) {
        throw new ForbiddenException('Employee profile is required');
      }
      if (dto.employeeId && dto.employeeId !== requesterEmployeeId) {
        throw new ForbiddenException('You can only file a grade change request for yourself');
      }
      dto.employeeId = requesterEmployeeId;
    }

    return this.gradesService.createGradeChangeRequest(dto, requesterEmployeeId);
  }

  @Get('change-requests/list')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'EMPLOYEE')
  @ApiOperation({ summary: 'List grade change workflow requests' })
  listGradeChangeRequests(
    @Query() filter: GradeChangeRequestFilterDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const companyId = this.resolveCompanyId(filter.companyId, user);

    // EMPLOYEE callers are always restricted to their own requests; a client-supplied
    // filter.employeeId must never let them read a colleague's grade-change history.
    if (this.isSelfServiceOnly(user)) {
      const employeeId = user?.employee?.id;
      if (!employeeId) {
        throw new ForbiddenException('Employee profile is required');
      }
      return this.gradesService.listGradeChangeRequests(companyId, {
        ...filter,
        employeeId,
      });
    }

    return this.gradesService.listGradeChangeRequests(companyId, filter);
  }

  @Patch('change-requests/:requestId/review')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Approve or reject grade change request' })
  reviewGradeChangeRequest(
    @Param('requestId') requestId: string,
    @Body() dto: ReviewGradeChangeRequestDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    const reviewerEmployeeId = this.requireEmployeeId(user);
    return this.gradesService.reviewGradeChangeRequest(requestId, dto, reviewerEmployeeId);
  }

  @Get(':id/policy')
  @Roles(...ORGANIZATION_READ_ROLES)
  @ApiOperation({ summary: 'Get structured grade policy mappings' })
  getPolicy(@Param('id') id: string) {
    return this.gradesService.getGradePolicy(id);
  }

  @Patch(':id/policy')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Update structured grade policy mappings' })
  updatePolicy(@Param('id') id: string, @Body() updateGradeDto: UpdateGradeDto) {
    return this.gradesService.updateGradePolicy(id, updateGradeDto);
  }

  @Get(':id/career-progression')
  @Roles(...ORGANIZATION_READ_ROLES)
  @ApiOperation({ summary: 'Get career progression options from grade' })
  getCareerProgression(@Param('id') id: string, @Query('employeeId') employeeId?: string) {
    return this.gradesService.getCareerProgressionOptions(id, employeeId);
  }

  @Get(':id')
  @Roles(...ORGANIZATION_READ_ROLES)
  @ApiOperation({ summary: 'Get grade by ID' })
  findOne(@Param('id') id: string) {
    return this.gradesService.findOne(id);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Update grade' })
  update(@Param('id') id: string, @Body() updateGradeDto: UpdateGradeDto) {
    return this.gradesService.update(id, updateGradeDto);
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @ApiOperation({ summary: 'Delete grade' })
  remove(@Param('id') id: string) {
    return this.gradesService.remove(id);
  }
}
