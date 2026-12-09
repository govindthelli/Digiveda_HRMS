import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../common/prisma';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';
import { EmployeeFilterDto } from './dto/employee-filter.dto';
import { PaginatedResponseDto } from '../../common/dto';
import {
  AccountType,
  AddressType,
  ApprovalWorkflowStatus,
  DataVerificationStatus,
  DocumentType,
  EmployeeChangeRequestSection,
  EmployeeDirectoryVisibility,
  EmployeeLifecycleEventType,
  EmployeeVerificationType,
  OrganizationUnitType,
  Prisma,
  Relationship,
  WebhookEventType,
} from '@prisma/client';
import {
  AnalyzeOrgChartScenarioDto,
  CreateEmployeeLifecycleEventDto,
  EmployeeLifecycleEmployeeUpdateDto,
  CreateOrgChartScenarioDto,
  CreateEmployeeProfileChangeRequestDto,
  EmployeeLifecycleEventFilterDto,
  OrgChartScenarioFilterDto,
  EmployeeProfileChangeRequestFilterDto,
  ReviewEmployeeLifecycleEventDto,
  ReviewEmployeeProfileChangeRequestDto,
  UpdateOrgChartScenarioDto,
  UpdateDirectoryPrivacyDto,
} from './dto';
import { FaceVerificationService } from './face-verification.service';
import { IdentityVerificationService } from './identity-verification.service';
import { NotificationsService } from '../notifications/notifications.service';
import { LettersService } from '../letters/letters.service';
import { AdminConfigService } from '../admin-config/admin-config.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import {
  type EmployeeSearchableContactField,
  buildEmployeeContactContainsClauses,
  buildEmployeeContactExactClauses,
  matchesAnyEmployeeContactSearch,
} from '../../common/utils/employee-contact-search.util';
import { safeSortBy } from '../../common/utils/safe-sort.util';

const EMPLOYEE_LIST_SORT_FIELDS = [
  'createdAt',
  'updatedAt',
  'firstName',
  'lastName',
  'employeeCode',
  'dateOfJoining',
  'employmentStatus',
  'employmentType',
  'workMode',
] as const;

type OrgChartEmployeeRecord = {
  id: string;
  employeeCode: string;
  firstName: string;
  lastName: string;
  profilePhoto: string | null;
  reportingManagerId: string | null;
  secondaryManagerId: string | null;
  departmentId: string | null;
  locationId: string | null;
  designation: { name: string } | null;
  department: { id: string; name: string } | null;
  location: { id: string; name: string } | null;
};

type EmployeeCodeClient = {
  company: {
    findUnique: (args: Prisma.CompanyFindUniqueArgs) => Promise<{ code: string } | null>;
  };
  employee: {
    findMany: (args: Prisma.EmployeeFindManyArgs) => Promise<Array<{ employeeCode: string }>>;
  };
};

import { EmployeesSharedService } from './employees-shared.service';

export abstract class EmployeesCoreService extends EmployeesSharedService {
  async sendAccountWelcome(employee: {
    firstName?: string | null;
    lastName?: string | null;
    workEmail?: string | null;
    employeeCode?: string | null;
    companyId?: string | null;
    userId?: string | null;
    user?: { id?: string | null } | null;
  }) {
    const email = employee.workEmail?.trim();
    if (!email || !(employee.userId || employee.user?.id)) return;
    let companyName = 'HRMS';
    if (employee.companyId && this.prisma.company?.findUnique) {
      const company = await this.prisma.company.findUnique({
        where: { id: employee.companyId },
        select: { name: true },
      });
      if (company?.name) companyName = company.name;
    }
    const name = `${employee.firstName || ''} ${employee.lastName || ''}`.trim() || email;
    try {
      await this.notificationsService.sendSystemNotification({
        channels: ['EMAIL'],
        emailRecipients: [email],
        companyId: employee.companyId || undefined,
        recipientPolicy: 'PAYLOAD_ONLY',
        emailTemplate: 'welcome',
        subject: `Welcome to ${companyName}`,
        message: `Your HRMS account is ready. Employee code: ${employee.employeeCode || ''}`,
        templateVariables: {
          name,
          companyName,
          email,
          employeeCode: employee.employeeCode || '',
          year: String(new Date().getFullYear()),
        },
      });
    } catch (error) {
      this.logger.warn(
        `Welcome email failed for ${employee.employeeCode || email}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  async assertEmployeeCompanyScope(employeeId: string, companyId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, companyId: true },
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    if (employee.companyId !== companyId) {
      throw new ForbiddenException('Cross-company employee access is not allowed');
    }

    return employee;
  }

  async create(createEmployeeDto: CreateEmployeeDto) {
    const {
      employeeCode,
      companyId,
      workEmail,
      createUserAccount,
      password,
      roleId,
      ...employeeData
    } = createEmployeeDto;
    const normalizedCode = this.normalizeEmployeeCode(employeeCode);
    const normalizedWorkEmail = this.normalizeOptionalEmail(workEmail);
    const normalizedEmployeeData = this.normalizeEmployeeMutationData(employeeData);
    Object.assign(
      normalizedEmployeeData,
      await this.resolveBusinessUnitAssignment(companyId, employeeData as Record<string, unknown>),
      await this.resolveCostCenterAssignment(companyId, employeeData as Record<string, unknown>),
      await this.resolveTeamAssignment(companyId, employeeData as Record<string, unknown>),
      await this.resolveProfitCenterAssignment(companyId, employeeData as Record<string, unknown>)
    );

    // Check manual employee code uniqueness in this company.
    if (normalizedCode) {
      const existingEmployee = await this.prisma.employee.findFirst({
        where: { employeeCode: normalizedCode, companyId },
      });

      if (existingEmployee) {
        throw new ConflictException('Employee with this code already exists in this company');
      }
    }

    // Check if user already exists when creating user account
    if (createUserAccount && normalizedWorkEmail) {
      const existingUser = await this.prisma.user.findFirst({
        where: { email: normalizedWorkEmail, companyId },
      });
      if (existingUser) {
        throw new ConflictException('User with this email already exists in this company');
      }
    }

    if (createUserAccount && roleId) {
      await this.assertAssignableRole(roleId, companyId);
    }

    const createEmployeeRecord = async (
      tx: Prisma.TransactionClient,
      resolvedEmployeeCode: string
    ) => {
      let userId: string | undefined;

      if (createUserAccount && normalizedWorkEmail && password && roleId) {
        await this.assertPasswordMeetsPolicy(password, companyId);
        const hashedPassword = await bcrypt.hash(password, 10);
        const user = await tx.user.create({
          data: {
            email: normalizedWorkEmail,
            password: hashedPassword,
            roleId,
            companyId,
            isActive: true,
          },
        });
        userId = user.id;
      }

      return tx.employee.create({
        data: {
          employeeCode: resolvedEmployeeCode,
          companyId,
          workEmail: normalizedWorkEmail,
          userId,
          ...normalizedEmployeeData,
        } as Prisma.EmployeeUncheckedCreateInput,
        include: {
          department: { select: { id: true, name: true, code: true } },
          designation: { select: { id: true, name: true, code: true } },
          grade: { select: { id: true, name: true, code: true } },
          location: { select: { id: true, name: true, code: true } },
          division: { select: { id: true, name: true, code: true } },
          businessUnitRef: { select: { id: true, name: true, code: true } },
          reportingManager: {
            select: { id: true, firstName: true, lastName: true, employeeCode: true },
          },
          user: { select: { id: true, email: true, isActive: true } },
        },
      });
    };

    const createEmployeeWithCode = async (resolvedEmployeeCode: string) =>
      this.prisma.$transaction(tx => createEmployeeRecord(tx, resolvedEmployeeCode));

    // Manual code path.
    if (normalizedCode) {
      try {
        const employee = await createEmployeeWithCode(normalizedCode);
        await this.emitEmployeeWebhook(WebhookEventType.EMPLOYEE_CREATED, employee);
        await this.sendAccountWelcome(employee);
        return employee;
      } catch (error) {
        if (this.isEmployeeCodeConflict(error)) {
          throw new ConflictException('Employee with this code already exists in this company');
        }
        throw error;
      }
    }

    // Auto-generation path with retry to avoid rare concurrent collisions.
    const maxAttempts = 3;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const employee = await this.prisma.$transaction(async tx => {
          await this.acquireEmployeeCodeLock(tx, companyId);
          const generatedCode = await this.generateEmployeeCode(companyId, attempt, tx);
          return createEmployeeRecord(tx, generatedCode);
        });
        await this.emitEmployeeWebhook(WebhookEventType.EMPLOYEE_CREATED, employee);
        await this.sendAccountWelcome(employee);
        return employee;
      } catch (error) {
        if (this.isEmployeeCodeConflict(error) && attempt < maxAttempts - 1) {
          continue;
        }
        if (this.isEmployeeCodeConflict(error)) {
          throw new ConflictException('Unable to generate unique employee code. Please retry.');
        }
        throw error;
      }
    }

    throw new ConflictException('Unable to generate unique employee code. Please retry.');
  }

  /**
   * Same employee-code series and user creation as `create`, using the caller's
   * transaction so a hire conversion can roll the employee back with the offer.
   * Does not emit the employee-created webhook; the caller does that after commit.
   */
  async createWithinTransaction(createEmployeeDto: CreateEmployeeDto, tx: Prisma.TransactionClient) {
    const {
      employeeCode,
      companyId,
      workEmail,
      createUserAccount,
      password,
      roleId,
      ...employeeData
    } = createEmployeeDto;
    const normalizedCode = this.normalizeEmployeeCode(employeeCode);
    const normalizedWorkEmail = this.normalizeOptionalEmail(workEmail);
    const normalizedEmployeeData = this.normalizeEmployeeMutationData(employeeData);
    Object.assign(
      normalizedEmployeeData,
      await this.resolveBusinessUnitAssignment(companyId, employeeData as Record<string, unknown>),
      await this.resolveCostCenterAssignment(companyId, employeeData as Record<string, unknown>),
      await this.resolveTeamAssignment(companyId, employeeData as Record<string, unknown>),
      await this.resolveProfitCenterAssignment(companyId, employeeData as Record<string, unknown>)
    );

    if (normalizedCode) {
      const existingEmployee = await tx.employee.findFirst({
        where: { employeeCode: normalizedCode, companyId },
      });
      if (existingEmployee) {
        throw new ConflictException('Employee with this code already exists in this company');
      }
    }

    if (createUserAccount && normalizedWorkEmail) {
      const existingUser = await tx.user.findFirst({
        where: { email: normalizedWorkEmail, companyId },
      });
      if (existingUser) {
        throw new ConflictException('User with this email already exists in this company');
      }
    }

    if (createUserAccount && roleId) {
      await this.assertAssignableRole(roleId, companyId);
    }
    if (createUserAccount && password) {
      await this.assertPasswordMeetsPolicy(password, companyId);
    }

    await this.acquireEmployeeCodeLock(tx, companyId);
    const resolvedEmployeeCode =
      normalizedCode || (await this.generateEmployeeCode(companyId, 0, tx));

    let userId: string | undefined;
    if (createUserAccount && normalizedWorkEmail && password && roleId) {
      const hashedPassword = await bcrypt.hash(password, 10);
      const user = await tx.user.create({
        data: {
          email: normalizedWorkEmail,
          password: hashedPassword,
          roleId,
          companyId,
          isActive: true,
          isVerified: false,
        },
      });
      userId = user.id;
    }

    return tx.employee.create({
      data: {
        employeeCode: resolvedEmployeeCode,
        companyId,
        workEmail: normalizedWorkEmail,
        userId,
        ...normalizedEmployeeData,
      } as Prisma.EmployeeUncheckedCreateInput,
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        workEmail: true,
        userId: true,
      },
    });
  }

  async findAll(filterDto: EmployeeFilterDto, viewer?: { canViewContact?: boolean }) {
    const canViewContact = viewer?.canViewContact !== false;
    const {
      page = 1,
      limit = 10,
      search,
      sortBy = 'createdAt',
      sortOrder = 'desc',
      companyId,
      departmentId,
      designationId,
      gradeId,
      locationId,
      employmentStatus,
      employmentType,
      workMode,
      careerTrack,
      subDepartment,
      businessUnit,
      businessUnitId,
      skills,
      directoryVisibility,
      isActive = true,
    } = filterDto;

    const skip = (page - 1) * limit;
    const skillTerms = this.parseSkillTerms(skills);

    // Non-privileged viewers must never enumerate employees who opted out of the
    // directory (directoryVisibility = PRIVATE), mirroring getDirectory. A client
    // -supplied directoryVisibility filter still applies, but can only narrow the
    // result further (PRIVATE is unreachable for these viewers).
    const visibilityFilter: Prisma.EmployeeWhereInput['directoryVisibility'] = canViewContact
      ? directoryVisibility
      : directoryVisibility && directoryVisibility !== EmployeeDirectoryVisibility.PRIVATE
        ? directoryVisibility
        : { not: EmployeeDirectoryVisibility.PRIVATE };
    const businessUnitFilter = this.buildBusinessUnitFilter(businessUnit);
    const baseWhere: Prisma.EmployeeWhereInput = {
      ...(typeof isActive === 'boolean' ? { isActive } : {}),
      ...(companyId && { companyId }),
      ...(departmentId && { departmentId }),
      ...(designationId && { designationId }),
      ...(gradeId && { gradeId }),
      ...(locationId && { locationId }),
      ...(businessUnitId && { businessUnitId }),
      ...(employmentStatus && { employmentStatus }),
      ...(employmentType && { employmentType }),
      ...(workMode && { workMode }),
      ...(careerTrack && { careerTrack }),
      ...(visibilityFilter !== undefined && { directoryVisibility: visibilityFilter }),
      ...(subDepartment && {
        subDepartment: { contains: subDepartment, mode: 'insensitive' },
      }),
      ...(businessUnitFilter ? { AND: [businessUnitFilter] } : {}),
      ...(skillTerms.length > 0 && {
        employeeSkills: {
          some: {
            skill: {
              OR: skillTerms.map(term => ({
                name: { contains: term, mode: 'insensitive' as const },
              })),
            },
          },
        },
      }),
    };

    const matchedSearchIds = search
      ? await this.resolveEmployeeSearchIds(
          baseWhere,
          search,
          [
            { firstName: { contains: search, mode: 'insensitive' } },
            { lastName: { contains: search, mode: 'insensitive' } },
            { employeeCode: { contains: search, mode: 'insensitive' } },
            { subDepartment: { contains: search, mode: 'insensitive' } },
            { businessUnit: { contains: search, mode: 'insensitive' } },
            { businessUnitRef: { is: { name: { contains: search, mode: 'insensitive' } } } },
            { businessUnitRef: { is: { code: { contains: search, mode: 'insensitive' } } } },
          ],
          ['workEmail', 'mobileWork', 'mobilePersonal']
        )
      : null;

    if (search && matchedSearchIds && matchedSearchIds.length === 0) {
      return new PaginatedResponseDto([], 0, page, limit);
    }

    const where: Prisma.EmployeeWhereInput =
      matchedSearchIds === null ? baseWhere : { ...baseWhere, id: { in: matchedSearchIds } };

    const [employees, total] = await Promise.all([
      this.prisma.employee.findMany({
        where,
        skip,
        take: limit,
        orderBy: safeSortBy(sortBy, EMPLOYEE_LIST_SORT_FIELDS, 'createdAt', sortOrder),
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          middleName: true,
          lastName: true,
          workEmail: true,
          mobileWork: true,
          profilePhoto: true,
          employmentType: true,
          employmentStatus: true,
          workMode: true,
          businessUnit: true,
          businessUnitId: true,
          businessUnitRef: { select: { id: true, name: true, code: true } },
          subDepartment: true,
          careerTrack: true,
          payBand: true,
          dateOfJoining: true,
          isActive: true,
          showEmailInDirectory: true,
          showPhoneInDirectory: true,
          directoryVisibility: true,
          department: { select: { id: true, name: true, code: true } },
          designation: { select: { id: true, name: true, code: true } },
          grade: { select: { id: true, name: true, level: true } },
          location: { select: { id: true, name: true, city: true } },
          reportingManagerId: true,
          reportingManager: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              employeeCode: true,
              profilePhoto: true,
            },
          },
        },
      }),
      this.prisma.employee.count({ where }),
    ]);

    const normalizedEmployees = employees.map(employee => {
      const base = {
        ...employee,
        tenureDays: this.getTenureDays(employee.dateOfJoining),
      };
      if (canViewContact) {
        return base;
      }
      // Non-privileged viewers: honor directory privacy flags and hide pay band.
      return {
        ...base,
        workEmail: employee.showEmailInDirectory ? employee.workEmail : null,
        mobileWork: employee.showPhoneInDirectory ? employee.mobileWork : null,
        payBand: null,
      };
    });

    return new PaginatedResponseDto(normalizedEmployees, total, page, limit);
  }

  private listOrgUnitsByType(companyId: string, unitType: OrganizationUnitType, search?: string) {
    const normalizedSearch = String(search || '').trim();
    return this.prisma.organizationUnit.findMany({
      where: {
        companyId,
        unitType,
        isActive: true,
        ...(normalizedSearch
          ? {
              OR: [
                { name: { contains: normalizedSearch, mode: 'insensitive' } },
                { code: { contains: normalizedSearch, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        name: true,
        code: true,
      },
      orderBy: [{ name: 'asc' }, { code: 'asc' }],
      take: 500,
    });
  }

  async listBusinessUnits(companyId: string, search?: string) {
    return this.listOrgUnitsByType(companyId, OrganizationUnitType.BUSINESS_UNIT, search);
  }

  async listCostCenters(companyId: string, search?: string) {
    return this.listOrgUnitsByType(companyId, OrganizationUnitType.COST_CENTER, search);
  }

  async listTeams(companyId: string, search?: string) {
    return this.listOrgUnitsByType(companyId, OrganizationUnitType.TEAM, search);
  }

  async listProfitCenters(companyId: string, search?: string) {
    return this.listOrgUnitsByType(companyId, OrganizationUnitType.PROFIT_CENTER, search);
  }

  async exportToCsv(filterDto: EmployeeFilterDto): Promise<string> {
    const chunks: string[] = [];
    for await (const chunk of this.streamCsvExport(filterDto)) {
      chunks.push(chunk);
    }
    return chunks.join('').replace(/\n$/, '');
  }

  async *streamCsvExport(filterDto: EmployeeFilterDto): AsyncGenerator<string> {
    yield `${this.getEmployeeCsvHeaders().join(',')}\n`;

    const exportWhere = this.buildEmployeeExportWhere(filterDto);
    const take = this.getEmployeeExportBatchSize();
    const { sortBy = 'createdAt', sortOrder = 'desc' } = filterDto;
    const matchedSearchIds = filterDto.search
      ? await this.resolveEmployeeSearchIds(
          exportWhere,
          filterDto.search,
          [
            { firstName: { contains: filterDto.search, mode: 'insensitive' } },
            { lastName: { contains: filterDto.search, mode: 'insensitive' } },
            { employeeCode: { contains: filterDto.search, mode: 'insensitive' } },
            { subDepartment: { contains: filterDto.search, mode: 'insensitive' } },
            { businessUnit: { contains: filterDto.search, mode: 'insensitive' } },
            {
              businessUnitRef: {
                is: { name: { contains: filterDto.search, mode: 'insensitive' } },
              },
            },
            {
              businessUnitRef: {
                is: { code: { contains: filterDto.search, mode: 'insensitive' } },
              },
            },
          ],
          ['workEmail', 'mobileWork']
        )
      : null;

    if (filterDto.search && matchedSearchIds && matchedSearchIds.length === 0) {
      return;
    }

    const resolvedWhere: Prisma.EmployeeWhereInput =
      matchedSearchIds === null ? exportWhere : { ...exportWhere, id: { in: matchedSearchIds } };

    for (let skip = 0; ; skip += take) {
      const employees = await this.prisma.employee.findMany({
        where: resolvedWhere,
        orderBy: [
          safeSortBy(sortBy, EMPLOYEE_LIST_SORT_FIELDS, 'createdAt', sortOrder),
          { id: 'asc' },
        ],
        skip,
        take,
        select: this.getEmployeeCsvSelect(),
      });

      if (employees.length === 0) {
        return;
      }

      for (const employee of employees) {
        yield `${this.formatEmployeeCsvRow(employee)}\n`;
      }

      if (employees.length < take) {
        return;
      }
    }
  }

  private buildBusinessUnitFilter(search?: string): Prisma.EmployeeWhereInput | null {
    const value = typeof search === 'string' ? search.trim() : '';
    if (!value) {
      return null;
    }

    return {
      OR: [
        { businessUnit: { contains: value, mode: 'insensitive' } },
        { businessUnitRef: { is: { id: value } } },
        { businessUnitRef: { is: { code: { contains: value, mode: 'insensitive' } } } },
        { businessUnitRef: { is: { name: { contains: value, mode: 'insensitive' } } } },
      ],
    };
  }

  private buildEmployeeExportWhere(filterDto: EmployeeFilterDto): Prisma.EmployeeWhereInput {
    const {
      companyId,
      departmentId,
      designationId,
      gradeId,
      locationId,
      employmentStatus,
      employmentType,
      workMode,
      careerTrack,
      subDepartment,
      businessUnit,
      businessUnitId,
      skills,
      directoryVisibility,
      isActive = true,
    } = filterDto;
    const skillTerms = this.parseSkillTerms(skills);
    const businessUnitFilter = this.buildBusinessUnitFilter(businessUnit);

    return {
      ...(typeof isActive === 'boolean' ? { isActive } : {}),
      ...(companyId && { companyId }),
      ...(departmentId && { departmentId }),
      ...(designationId && { designationId }),
      ...(gradeId && { gradeId }),
      ...(locationId && { locationId }),
      ...(businessUnitId && { businessUnitId }),
      ...(employmentStatus && { employmentStatus }),
      ...(employmentType && { employmentType }),
      ...(workMode && { workMode }),
      ...(careerTrack && { careerTrack }),
      ...(directoryVisibility && { directoryVisibility }),
      ...(subDepartment && {
        subDepartment: { contains: subDepartment, mode: 'insensitive' },
      }),
      ...(businessUnitFilter ? { AND: [businessUnitFilter] } : {}),
      ...(skillTerms.length > 0 && {
        employeeSkills: {
          some: {
            skill: {
              OR: skillTerms.map(term => ({
                name: { contains: term, mode: 'insensitive' as const },
              })),
            },
          },
        },
      }),
    };
  }

  private getEmployeeCsvSelect() {
    return {
      id: true,
      employeeCode: true,
      firstName: true,
      lastName: true,
      workEmail: true,
      employmentType: true,
      employmentStatus: true,
      workMode: true,
      subDepartment: true,
      businessUnit: true,
      businessUnitId: true,
      businessUnitRef: { select: { name: true, code: true } },
      payBand: true,
      careerTrack: true,
      dateOfJoining: true,
      department: { select: { name: true } },
      designation: { select: { name: true } },
      location: { select: { name: true, city: true } },
    } satisfies Prisma.EmployeeSelect;
  }

  private getEmployeeCsvHeaders() {
    return [
      'Employee Code',
      'First Name',
      'Last Name',
      'Work Email',
      'Employment Type',
      'Employment Status',
      'Work Mode',
      'Sub Department',
      'Business Unit',
      'Pay Band',
      'Career Track',
      'Date Of Joining',
      'Department',
      'Designation',
      'Location',
    ];
  }

  private getEmployeeExportBatchSize() {
    const parsed = Number(process.env.EMPLOYEE_EXPORT_BATCH_SIZE || 500);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      return 500;
    }
    return Math.min(parsed, 5000);
  }

  private escapeCsvValue(value: unknown) {
    if (value === null || value === undefined) return '';
    const str = String(value);
    if (/[",\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  private formatEmployeeCsvRow(employee: {
    employeeCode?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    workEmail?: string | null;
    employmentType?: string | null;
    employmentStatus?: string | null;
    workMode?: string | null;
    subDepartment?: string | null;
    businessUnit?: string | null;
    businessUnitRef?: { name?: string | null; code?: string | null } | null;
    payBand?: string | null;
    careerTrack?: string | null;
    dateOfJoining?: Date | string | null;
    department?: { name?: string | null } | null;
    designation?: { name?: string | null } | null;
    location?: { name?: string | null; city?: string | null } | null;
  }) {
    const location = employee.location
      ? `${employee.location.name || ''}${employee.location.city ? ` (${employee.location.city})` : ''}`
      : '';

    return [
      this.escapeCsvValue(employee.employeeCode),
      this.escapeCsvValue(employee.firstName),
      this.escapeCsvValue(employee.lastName),
      this.escapeCsvValue(employee.workEmail),
      this.escapeCsvValue(employee.employmentType),
      this.escapeCsvValue(employee.employmentStatus),
      this.escapeCsvValue(employee.workMode),
      this.escapeCsvValue(employee.subDepartment),
      this.escapeCsvValue(employee.businessUnitRef?.name || employee.businessUnit),
      this.escapeCsvValue(employee.payBand),
      this.escapeCsvValue(employee.careerTrack),
      this.escapeCsvValue(
        employee.dateOfJoining ? new Date(employee.dateOfJoining).toISOString().split('T')[0] : ''
      ),
      this.escapeCsvValue(employee.department?.name),
      this.escapeCsvValue(employee.designation?.name),
      this.escapeCsvValue(location),
    ].join(',');
  }

  /**
   * Fetch a single employee.
   *
   * `viewer.canViewSensitive` gates exposure of sensitive PII (bank accounts,
   * salaries, statutory profile, documents, family, lifecycle/verification/change
   * history). Only the employee themselves or an HR-privileged user may see it.
   * Any other authenticated same-company user receives a privacy-masked colleague
   * profile. Defaults to `true` for back-compatible internal callers that pass no
   * viewer context.
   */
  async findOne(id: string, viewer?: { canViewSensitive?: boolean }) {
    const canViewSensitive = viewer?.canViewSensitive !== false;

    const managerSummarySelect = {
      select: {
        id: true,
        firstName: true,
        lastName: true,
        employeeCode: true,
        profilePhoto: true,
        designation: { select: { name: true } },
      },
    } as const;

    const sensitiveInclude = canViewSensitive
      ? ({
          addresses: true,
          documents: true,
          bankAccounts: true,
          statutoryProfile: true,
          familyMembers: true,
          education: true,
          experience: { orderBy: { startDate: 'desc' as const } },
          salaries: {
            orderBy: { effectiveFrom: 'desc' as const },
            take: 12,
            include: {
              components: {
                include: {
                  component: {
                    select: { id: true, name: true, code: true },
                  },
                },
              },
            },
          },
          lifecycleEvents: {
            orderBy: { effectiveDate: 'desc' as const },
            take: 50,
            include: {
              requestedBy: {
                select: { id: true, firstName: true, lastName: true, employeeCode: true },
              },
              approver: {
                select: { id: true, firstName: true, lastName: true, employeeCode: true },
              },
              generatedLetter: {
                select: { id: true, letterType: true, generatedAt: true },
              },
            },
          },
          verificationEvents: {
            orderBy: { createdAt: 'desc' as const },
            take: 25,
            include: {
              verifiedByEmployee: {
                select: {
                  id: true,
                  firstName: true,
                  lastName: true,
                  employeeCode: true,
                  profilePhoto: true,
                  designation: { select: { name: true } },
                },
              },
            },
          },
          profileChangeRequests: {
            orderBy: { createdAt: 'desc' as const },
            take: 50,
            include: {
              requestedBy: {
                select: { id: true, firstName: true, lastName: true, employeeCode: true },
              },
              approver: {
                select: { id: true, firstName: true, lastName: true, employeeCode: true },
              },
            },
          },
          user: { select: { id: true, email: true, isActive: true, lastLoginAt: true } },
        } as Prisma.EmployeeInclude)
      : {};

    const employee = await this.prisma.employee.findUnique({
      where: { id },
      include: {
        company: { select: { id: true, name: true, code: true } },
        department: true,
        designation: true,
        grade: true,
        location: true,
        division: true,
        costCenter: true,
        businessUnitRef: true,
        reportingManager: managerSummarySelect,
        secondaryManager: managerSummarySelect,
        skipLevelManager: managerSummarySelect,
        mentor: managerSummarySelect,
        hrPartner: {
          select: { id: true, firstName: true, lastName: true, employeeCode: true },
        },
        reportees: {
          where: { isActive: true },
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            profilePhoto: true,
            designation: { select: { name: true } },
          },
        },
        ...sensitiveInclude,
      },
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    if (!canViewSensitive) {
      return this.toColleagueProfile(employee);
    }

    return {
      ...employee,
      tenureDays: this.getTenureDays(employee.dateOfJoining),
    };
  }

  /**
   * Reduce a full employee record to a privacy-respecting colleague profile:
   * professional/directory fields only, with contact details masked per the
   * employee's directory-visibility preferences. No financial, statutory,
   * document, family, or HR-workflow data is exposed.
   */
  private toColleagueProfile(employee: Record<string, any>) {
    const showEmail = employee.showEmailInDirectory !== false;
    const showPhone = employee.showPhoneInDirectory !== false;

    return {
      id: employee.id,
      employeeCode: employee.employeeCode,
      firstName: employee.firstName,
      middleName: employee.middleName ?? null,
      lastName: employee.lastName,
      profilePhoto: employee.profilePhoto ?? null,
      bio: employee.bio ?? null,
      workEmail: showEmail ? (employee.workEmail ?? null) : null,
      mobileWork: showPhone ? (employee.mobileWork ?? null) : null,
      employmentType: employee.employmentType,
      employmentStatus: employee.employmentStatus,
      workMode: employee.workMode ?? null,
      careerTrack: employee.careerTrack ?? null,
      subDepartment: employee.subDepartment ?? null,
      businessUnit: employee.businessUnit ?? null,
      businessUnitId: employee.businessUnitId ?? null,
      businessUnitRef: employee.businessUnitRef ?? null,
      languagesKnown: employee.languagesKnown ?? [],
      directoryVisibility: employee.directoryVisibility,
      isActive: employee.isActive,
      dateOfJoining: employee.dateOfJoining,
      tenureDays: this.getTenureDays(employee.dateOfJoining),
      company: employee.company ?? null,
      department: employee.department
        ? {
            id: employee.department.id,
            name: employee.department.name,
            code: employee.department.code,
          }
        : null,
      designation: employee.designation
        ? {
            id: employee.designation.id,
            name: employee.designation.name,
            code: employee.designation.code,
          }
        : null,
      grade: employee.grade
        ? { id: employee.grade.id, name: employee.grade.name, level: employee.grade.level }
        : null,
      location: employee.location
        ? { id: employee.location.id, name: employee.location.name, city: employee.location.city }
        : null,
      division: employee.division
        ? { id: employee.division.id, name: employee.division.name }
        : null,
      reportingManager: employee.reportingManager ?? null,
      secondaryManager: employee.secondaryManager ?? null,
      skipLevelManager: employee.skipLevelManager ?? null,
      mentor: employee.mentor ?? null,
      reportees: employee.reportees ?? [],
    };
  }

  async findByEmployeeCode(employeeCode: string, companyId: string) {
    return this.prisma.employee.findFirst({
      where: { employeeCode, companyId },
      include: {
        department: true,
        designation: true,
        location: true,
        businessUnitRef: true,
      },
    });
  }

  async update(id: string, updateEmployeeDto: UpdateEmployeeDto) {
    const employee = await this.prisma.employee.findUnique({ where: { id } });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    // Check employee code uniqueness if being updated
    if (
      updateEmployeeDto.employeeCode &&
      updateEmployeeDto.employeeCode !== employee.employeeCode
    ) {
      const existing = await this.prisma.employee.findFirst({
        where: {
          employeeCode: updateEmployeeDto.employeeCode,
          companyId: employee.companyId,
          NOT: { id },
        },
      });
      if (existing) {
        throw new ConflictException('Employee with this code already exists');
      }
    }

    const normalizedWorkEmail = this.normalizeOptionalEmail(updateEmployeeDto.workEmail);
    if (
      normalizedWorkEmail &&
      normalizedWorkEmail !== this.normalizeOptionalEmail(employee.workEmail) &&
      employee.userId
    ) {
      const existingUser = await this.prisma.user.findFirst({
        where: {
          email: normalizedWorkEmail,
          companyId: employee.companyId,
          NOT: { id: employee.userId },
        },
        select: { id: true },
      });
      if (existingUser) {
        throw new ConflictException('User with this email already exists in this company');
      }
    }

    if (updateEmployeeDto.reportingManagerId === id) {
      throw new BadRequestException('Employee cannot report to themselves');
    }
    if (updateEmployeeDto.secondaryManagerId === id) {
      throw new BadRequestException('Employee cannot be their own secondary manager');
    }
    if (updateEmployeeDto.skipLevelManagerId === id) {
      throw new BadRequestException('Employee cannot be their own skip-level manager');
    }
    if (updateEmployeeDto.mentorId === id) {
      throw new BadRequestException('Employee cannot be their own mentor');
    }

    // Guard against multi-node reporting cycles (A->B->A). The self-reference
    // check above only blocks direct cycles; walk the proposed manager's chain
    // upward and reject if this employee already appears in it, otherwise
    // getAllReportees would recurse over a cyclic graph indefinitely.
    if (
      updateEmployeeDto.reportingManagerId &&
      updateEmployeeDto.reportingManagerId !== employee.reportingManagerId
    ) {
      const visited = new Set<string>([id]);
      let cursor: string | null = updateEmployeeDto.reportingManagerId;
      while (cursor) {
        if (visited.has(cursor)) {
          throw new BadRequestException(
            'Reporting manager change would create a cycle in the reporting line'
          );
        }
        visited.add(cursor);
        const ancestor: { reportingManagerId: string | null } | null =
          await this.prisma.employee.findUnique({
            where: { id: cursor },
            select: { reportingManagerId: true },
          });
        cursor = ancestor?.reportingManagerId ?? null;
      }
    }

    const normalizedUpdateData = this.normalizeEmployeeMutationData(updateEmployeeDto);
    Object.assign(
      normalizedUpdateData,
      await this.resolveBusinessUnitAssignment(
        employee.companyId,
        updateEmployeeDto as Record<string, unknown>,
        employee.id
      ),
      await this.resolveCostCenterAssignment(
        employee.companyId,
        updateEmployeeDto as Record<string, unknown>,
        employee.id
      ),
      await this.resolveTeamAssignment(
        employee.companyId,
        updateEmployeeDto as Record<string, unknown>,
        employee.id
      ),
      await this.resolveProfitCenterAssignment(
        employee.companyId,
        updateEmployeeDto as Record<string, unknown>,
        employee.id
      )
    );

    const updated = await this.prisma.$transaction(async tx => {
      const nextEmployee = await tx.employee.update({
        where: { id },
        data: normalizedUpdateData as Prisma.EmployeeUncheckedUpdateInput,
        include: {
          department: true,
          designation: true,
          grade: true,
          location: true,
          division: true,
          businessUnitRef: true,
          reportingManager: { select: { id: true, firstName: true, lastName: true } },
          secondaryManager: { select: { id: true, firstName: true, lastName: true } },
          skipLevelManager: { select: { id: true, firstName: true, lastName: true } },
          mentor: { select: { id: true, firstName: true, lastName: true } },
        },
      });

      if (
        employee.userId &&
        normalizedWorkEmail &&
        normalizedWorkEmail !== this.normalizeOptionalEmail(employee.workEmail)
      ) {
        await tx.user.update({
          where: { id: employee.userId },
          data: {
            email: normalizedWorkEmail,
          },
        });
      }

      return nextEmployee;
    });

    await this.emitEmployeeWebhook(WebhookEventType.EMPLOYEE_UPDATED, updated);
    return updated;
  }

  async remove(id: string) {
    const employee = await this.prisma.employee.findUnique({ where: { id } });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    // Use transaction to deactivate employee and user atomically
    await this.prisma.$transaction(async tx => {
      // Soft delete employee
      await tx.employee.update({
        where: { id },
        data: { isActive: false },
      });

      // Deactivate user account if exists
      if (employee.userId) {
        await tx.user.update({
          where: { id: employee.userId },
          data: { isActive: false },
        });
      }
    });

    await this.emitEmployeeWebhook(WebhookEventType.EMPLOYEE_TERMINATED, {
      id: employee.id,
      companyId: employee.companyId,
      employeeCode: employee.employeeCode,
      workEmail: employee.workEmail,
      isActive: false,
    });

    return { message: 'Employee deactivated successfully' };
  }
}
