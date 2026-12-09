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
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  AuthenticatedRequest,
  AuthenticatedUser,
} from '@common/interfaces/authenticated-request.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Permissions } from '../../common/decorators/permissions.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CandidatesService } from './candidates.service';
import {
  AddCandidateActivityDto,
  AnonymizeCandidateDto,
  CreateCandidateDto,
  DetectDuplicateCandidatesDto,
  FilterCandidatesDto,
  MergeCandidatesDto,
  ParseResumeDto,
  RunRetentionDto,
  SaveCandidateSearchDto,
  UpdateCandidateDto,
  UpdateCandidateTagsDto,
} from './dto';

const CANDIDATE_RECRUITER_ROLES = ['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'MANAGER'] as const;
const CANDIDATE_DESTRUCTIVE_ROLES = ['SUPER_ADMIN', 'HR_ADMIN'] as const;

@ApiTags('Candidates')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles(...CANDIDATE_RECRUITER_ROLES)
@Controller('candidates')
export class CandidatesController {
  constructor(private readonly candidatesService: CandidatesService) {}

  @Post()
  @UseGuards(RolesGuard, PermissionsGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @Permissions('candidates:create')
  @ApiOperation({ summary: 'Create a new candidate profile' })
  @ApiResponse({ status: 201, description: 'Candidate created successfully' })
  create(@Body() dto: CreateCandidateDto) {
    return this.candidatesService.create(dto);
  }

  @Get()
  @RequirePermission('recruitment.candidate.read')
  @ApiOperation({ summary: 'Get candidate talent pool with advanced filters' })
  findAll(
    @Query() filters: FilterCandidatesDto,
    @CurrentUser() user: AuthenticatedUser | null
  ) {
    return this.candidatesService.findAll(filters, user ?? undefined);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get candidate details by ID' })
  @ApiResponse({ status: 404, description: 'Candidate not found' })
  findOne(@Param('id') id: string) {
    return this.candidatesService.findOne(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update candidate profile' })
  update(@Param('id') id: string, @Body() dto: UpdateCandidateDto) {
    return this.candidatesService.update(id, dto);
  }

  @Patch(':id/tags')
  @ApiOperation({ summary: 'Update candidate tags' })
  updateTags(@Param('id') id: string, @Body() dto: UpdateCandidateTagsDto) {
    return this.candidatesService.updateTags(id, dto.tags || []);
  }

  @Post(':id/activity')
  @ApiOperation({ summary: 'Append activity/notes entry to candidate timeline' })
  addActivity(@Param('id') id: string, @Body() dto: AddCandidateActivityDto) {
    return this.candidatesService.addActivity(id, dto);
  }

  @Post(':id/parse-resume')
  @ApiOperation({ summary: 'Parse resume text and extract skills into candidate profile' })
  parseResume(
    @Param('id') id: string,
    @Body() dto: ParseResumeDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.candidatesService.parseResume(id, dto, user);
  }

  @Post(':id/anonymize')
  @Roles(...CANDIDATE_DESTRUCTIVE_ROLES)
  @ApiOperation({ summary: 'GDPR anonymize candidate profile data' })
  anonymize(@Param('id') id: string, @Body() dto: AnonymizeCandidateDto) {
    return this.candidatesService.anonymize(id, dto.reason);
  }

  @Post('retention/run')
  @UseGuards(RolesGuard, PermissionsGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @Permissions('candidates:update')
  @ApiOperation({ summary: 'Run GDPR retention policy and anonymize expired candidates' })
  runRetention(@Body() dto: RunRetentionDto) {
    return this.candidatesService.runRetentionPolicy(dto.referenceDate);
  }

  @Post('duplicates/detect')
  @ApiOperation({ summary: 'Detect candidate duplicates by email/phone/name' })
  detectDuplicates(@Body() dto: DetectDuplicateCandidatesDto) {
    return this.candidatesService.detectDuplicates(dto);
  }

  @Post('duplicates/merge')
  @Roles(...CANDIDATE_DESTRUCTIVE_ROLES)
  @ApiOperation({ summary: 'Merge duplicate candidates into one primary record' })
  mergeDuplicates(@Body() dto: MergeCandidatesDto) {
    return this.candidatesService.mergeDuplicates(dto);
  }

  @Get('saved-searches/me')
  @ApiOperation({ summary: 'Get saved candidate searches for current employee' })
  getSavedSearches(@Request() req: AuthenticatedRequest) {
    const employeeId = req.user.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('Employee context missing on authenticated user');
    }
    return this.candidatesService.getSavedSearches(employeeId);
  }

  @Post('saved-searches/me')
  @ApiOperation({ summary: 'Save a candidate search for current employee' })
  saveSearch(@Request() req: AuthenticatedRequest, @Body() dto: SaveCandidateSearchDto) {
    const employeeId = req.user.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('Employee context missing on authenticated user');
    }
    return this.candidatesService.saveSearch(employeeId, dto);
  }

  @Delete('saved-searches/me/:searchId')
  @ApiOperation({ summary: 'Delete a saved candidate search for current employee' })
  deleteSavedSearch(@Request() req: AuthenticatedRequest, @Param('searchId') searchId: string) {
    const employeeId = req.user.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('Employee context missing on authenticated user');
    }
    return this.candidatesService.deleteSavedSearch(employeeId, searchId);
  }

  @Delete(':id')
  @Roles(...CANDIDATE_DESTRUCTIVE_ROLES)
  @ApiOperation({ summary: 'Delete candidate profile' })
  delete(@Param('id') id: string) {
    return this.candidatesService.delete(id);
  }
}
