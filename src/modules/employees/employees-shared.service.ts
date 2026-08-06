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

export abstract class EmployeesSharedService {
  protected readonly logger = new Logger('EmployeesService');

  constructor(
    protected readonly prisma: PrismaService,
    protected readonly faceVerificationService: FaceVerificationService,
    protected readonly identityVerificationService: IdentityVerificationService,
    protected readonly notificationsService: NotificationsService,
    protected readonly lettersService: LettersService,
    protected readonly adminConfigService: AdminConfigService,
    protected readonly webhooksService: WebhooksService
  ) {}

  protected normalizeEmployeeCode(employeeCode?: string | null): string | null {
    const normalized = employeeCode?.trim().toUpperCase();
    return normalized && normalized.length > 0 ? normalized : null;
  }

  protected normalizeOptionalEmail(email?: string | null): string | null {
    return typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : null;
  }

  protected async acquireEmployeeCodeLock(tx: Prisma.TransactionClient, companyId: string) {
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`employee-code:${companyId}`}))`
    );
  }

  protected async generateEmployeeCode(
    companyId: string,
    attempt: number,
    client: EmployeeCodeClient = this.prisma
  ): Promise<string> {
    const company = await client.company.findUnique({
      where: { id: companyId },
      select: { code: true },
    });

    if (!company) {
      throw new NotFoundException('Company not found');
    }

    const year = new Date().getFullYear();
    const configuredPattern = await this.resolveEmployeeCodePattern(companyId);
    const patternTemplate =
      configuredPattern ||
      process.env.EMPLOYEE_CODE_PATTERN?.trim().toUpperCase() ||
      '{COMPANY}-{YYYY}-{SEQ4}';
    const seqTokenRegex = /\{SEQ(\d+)?\}/;
    const patternWithSeq = seqTokenRegex.test(patternTemplate)
      ? patternTemplate
      : `${patternTemplate}-{SEQ4}`;
    const seqTokenMatch = patternWithSeq.match(seqTokenRegex);
    const seqToken = seqTokenMatch?.[0] || '{SEQ4}';
    const seqLength = Math.max(1, Number(seqTokenMatch?.[1] || 4));

    const companyCode = this.sanitizeCodeSegment(company.code);
    const patternWithMarker = patternWithSeq.replace(seqToken, '__SEQ__');
    const resolvedPattern = patternWithMarker
      .replace(/\{COMPANY\}/g, companyCode)
      .replace(/\{YYYY\}/g, String(year))
      .replace(/\{YY\}/g, String(year).slice(-2));

    const markerIndex = resolvedPattern.indexOf('__SEQ__');
    const prefix =
      markerIndex >= 0 ? resolvedPattern.slice(0, markerIndex) : `${companyCode}-${year}-`;
    const suffix = markerIndex >= 0 ? resolvedPattern.slice(markerIndex + '__SEQ__'.length) : '';

    const existingCodes = await client.employee.findMany({
      where: {
        companyId,
        employeeCode: {
          startsWith: prefix,
          ...(suffix ? { endsWith: suffix } : {}),
        },
      },
      select: { employeeCode: true },
    });

    const codeRegex = new RegExp(
      `^${this.escapeRegExp(prefix)}(\\d{${Math.max(1, seqLength)},})${this.escapeRegExp(suffix)}$`
    );

    let maxExistingSequence = 0;
    for (const item of existingCodes) {
      const match = item.employeeCode.match(codeRegex);
      if (!match) continue;
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed) && parsed > maxExistingSequence) {
        maxExistingSequence = parsed;
      }
    }

    const nextSequence = maxExistingSequence + 1 + attempt;
    return `${prefix}${String(nextSequence).padStart(seqLength, '0')}${suffix}`;
  }

  protected sanitizeCodeSegment(value?: string | null): string {
    const sanitized = (value || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    return sanitized || 'EMP';
  }

  protected escapeRegExp(input: string): string {
    return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  protected isEmployeeCodeConflict(error: unknown): boolean {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
      return false;
    }
    if (error.code !== 'P2002') {
      return false;
    }

    const target = Array.isArray(error.meta?.target)
      ? error.meta?.target.join(',')
      : String(error.meta?.target || '');

    return (
      target.includes('employeeCode') ||
      target.includes('companyId') ||
      target.includes('employees')
    );
  }

  protected async resolveEmployeeCodePattern(companyId: string) {
    try {
      const numberingSchemes = await this.adminConfigService.getNumberingSchemes(companyId);
      const configured = numberingSchemes.employeeCodeFormat?.pattern;
      if (typeof configured === 'string' && configured.trim()) {
        return configured.trim().toUpperCase();
      }
    } catch {
      // Fallback to environment/default pattern when admin configuration is unavailable.
    }
    return undefined;
  }

  protected async assertPasswordMeetsPolicy(password: string, companyId: string) {
    const policy = await this.adminConfigService.getSecurityPolicy(companyId);

    const checks = [
      {
        valid: password.length >= Number(policy.minPasswordLength || 12),
        message: `Password must be at least ${Number(policy.minPasswordLength || 12)} characters long`,
      },
      {
        valid: !policy.requireUppercase || /[A-Z]/.test(password),
        message: 'Password must contain at least one uppercase character',
      },
      {
        valid: !policy.requireLowercase || /[a-z]/.test(password),
        message: 'Password must contain at least one lowercase character',
      },
      {
        valid: !policy.requireNumber || /\d/.test(password),
        message: 'Password must contain at least one number',
      },
      {
        valid: !policy.requireSpecial || /[^A-Za-z0-9]/.test(password),
        message: 'Password must contain at least one special character',
      },
    ];

    const failure = checks.find(entry => !entry.valid);
    if (failure) {
      throw new BadRequestException(failure.message);
    }
  }

  protected async assertAssignableRole(roleId: string, companyId: string) {
    const role = await this.prisma.role.findFirst({
      where: {
        id: roleId,
        OR: [{ companyId }, { companyId: null, isSystem: true }],
      },
      select: { id: true },
    });

    if (!role) {
      throw new NotFoundException('Role not found in company context');
    }
  }

  protected async emitEmployeeWebhook(
    eventType: WebhookEventType,
    employee: Record<string, unknown>
  ) {
    const companyId = typeof employee.companyId === 'string' ? employee.companyId : null;
    if (!companyId) {
      return;
    }

    try {
      await this.webhooksService.emitEvent(companyId, eventType, {
        id: employee.id,
        employeeCode: employee.employeeCode,
        firstName: employee.firstName,
        lastName: employee.lastName,
        workEmail: employee.workEmail,
        departmentId: employee.departmentId,
        designationId: employee.designationId,
        locationId: employee.locationId,
        isActive: employee.isActive,
      });
    } catch (error) {
      this.logger.warn(
        `Employee webhook emission failed for ${eventType}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  // Directory - employee list for org chart / directory / who's who

  /**
   * Employee DateTime columns whose DTO fields are validated with @IsDateString() (documented
   * as YYYY-MM-DD). The global ValidationPipe runs with enableImplicitConversion:false, so they
   * arrive as raw strings; Prisma's DateTime rejects a bare date-only string, which crashed
   * employee create/update with a 500. Coerce them to Date in normalizeEmployeeMutationData.
   */
  private static readonly EMPLOYEE_DATE_FIELDS = [
    'dateOfBirth',
    'visaExpiryDate',
    'profileVerifiedAt',
    'dateOfJoining',
    'confirmationDate',
    'probationEndDate',
    'contractStartDate',
    'contractEndDate',
    'lastPromotionDate',
    'lastIncrementDate',
    'noticePeriodStartDate',
    'lastWorkingDate',
    'remoteWorkAgreementAcceptedAt',
  ] as const;

  protected normalizeEmployeeMutationData(
    payload: Partial<CreateEmployeeDto | UpdateEmployeeDto>
  ): Record<string, unknown> {
    const { socialProfiles, languagesKnown, hybridSchedule, flexibleHoursAgreement, ...rest } =
      payload as Record<string, unknown>;

    const normalizedDates: Record<string, unknown> = {};
    for (const field of EmployeesSharedService.EMPLOYEE_DATE_FIELDS) {
      const value = rest[field];
      if (typeof value === 'string' && value.trim().length > 0) {
        normalizedDates[field] = new Date(value);
      }
    }

    return {
      ...rest,
      ...(typeof rest.workEmail === 'string'
        ? { workEmail: this.normalizeOptionalEmail(rest.workEmail) }
        : {}),
      ...(typeof rest.personalEmail === 'string'
        ? { personalEmail: this.normalizeOptionalEmail(rest.personalEmail) }
        : {}),
      ...(typeof rest.secondaryEmail === 'string'
        ? { secondaryEmail: this.normalizeOptionalEmail(rest.secondaryEmail) }
        : {}),
      ...(socialProfiles !== undefined ? { socialProfiles: this.toJsonValue(socialProfiles) } : {}),
      ...(languagesKnown !== undefined ? { languagesKnown: this.toJsonValue(languagesKnown) } : {}),
      ...(hybridSchedule !== undefined ? { hybridSchedule: this.toJsonValue(hybridSchedule) } : {}),
      ...(flexibleHoursAgreement !== undefined
        ? { flexibleHoursAgreement: this.toJsonValue(flexibleHoursAgreement) }
        : {}),
      ...normalizedDates,
    };
  }

  /**
   * Enforce a unit's configured headcountLimit when assigning an employee to it.
   * No-op when the unit has no positive limit. `excludeEmployeeId` skips the employee
   * being updated so re-saving the same unit never trips the limit.
   */
  protected async assertHeadcountAvailable(
    unitId: string,
    headcountLimit: number | null | undefined,
    field: 'businessUnitId' | 'costCenterId' | 'teamId' | 'profitCenterId' | 'divisionId',
    excludeEmployeeId?: string
  ): Promise<void> {
    if (!headcountLimit || headcountLimit <= 0) {
      return;
    }
    const current = await this.prisma.employee.count({
      where: {
        [field]: unitId,
        isActive: true,
        ...(excludeEmployeeId ? { id: { not: excludeEmployeeId } } : {}),
      },
    });
    if (current >= headcountLimit) {
      throw new BadRequestException(
        `Assignment exceeds the configured headcount limit (${headcountLimit}) for this organization unit`
      );
    }
  }

  protected async resolveBusinessUnitAssignment(
    companyId: string,
    payload: Record<string, unknown>,
    excludeEmployeeId?: string
  ): Promise<Pick<Prisma.EmployeeUncheckedCreateInput, 'businessUnit' | 'businessUnitId'>> {
    const hasBusinessUnitId = Object.prototype.hasOwnProperty.call(payload, 'businessUnitId');
    const hasBusinessUnitLabel = Object.prototype.hasOwnProperty.call(payload, 'businessUnit');
    if (!hasBusinessUnitId && !hasBusinessUnitLabel) {
      return {};
    }

    const rawId = typeof payload.businessUnitId === 'string' ? payload.businessUnitId.trim() : '';
    const rawLabel = typeof payload.businessUnit === 'string' ? payload.businessUnit.trim() : '';

    if (!rawId && !rawLabel) {
      return { businessUnit: null, businessUnitId: null };
    }

    const businessUnit = rawId
      ? await this.prisma.organizationUnit.findFirst({
          where: {
            id: rawId,
            companyId,
            unitType: OrganizationUnitType.BUSINESS_UNIT,
            isActive: true,
          },
          select: { id: true, name: true, headcountLimit: true },
        })
      : await this.prisma.organizationUnit.findFirst({
          where: {
            companyId,
            unitType: OrganizationUnitType.BUSINESS_UNIT,
            isActive: true,
            OR: [
              { id: rawLabel },
              { code: { equals: rawLabel, mode: 'insensitive' } },
              { name: { equals: rawLabel, mode: 'insensitive' } },
            ],
          },
          select: { id: true, name: true, headcountLimit: true },
          orderBy: { createdAt: 'desc' },
        });

    if (!businessUnit) {
      throw new BadRequestException(
        'Business unit must reference an active business-unit organization unit in the employee company'
      );
    }

    await this.assertHeadcountAvailable(
      businessUnit.id,
      businessUnit.headcountLimit,
      'businessUnitId',
      excludeEmployeeId
    );

    return {
      businessUnitId: businessUnit.id,
      businessUnit: businessUnit.name,
    };
  }

  /**
   * Resolves an employee cost-center assignment against the canonical
   * organization_units table (unitType = COST_CENTER) — the same units the
   * organization-structure UI manages. Returns {} when the caller did not
   * touch costCenterId, { costCenterId: null } to clear it, or the validated id.
   */
  protected async resolveCostCenterAssignment(
    companyId: string,
    payload: Record<string, unknown>,
    excludeEmployeeId?: string
  ): Promise<Pick<Prisma.EmployeeUncheckedCreateInput, 'costCenterId'>> {
    return this.resolveOrgUnitFkAssignment(
      companyId,
      payload,
      'costCenterId',
      OrganizationUnitType.COST_CENTER,
      'cost-center',
      excludeEmployeeId
    );
  }

  /**
   * Resolves an employee team membership against organization_units (unitType = TEAM).
   */
  protected async resolveTeamAssignment(
    companyId: string,
    payload: Record<string, unknown>,
    excludeEmployeeId?: string
  ): Promise<Pick<Prisma.EmployeeUncheckedCreateInput, 'teamId'>> {
    return this.resolveOrgUnitFkAssignment(
      companyId,
      payload,
      'teamId',
      OrganizationUnitType.TEAM,
      'team',
      excludeEmployeeId
    );
  }

  /**
   * Resolves an employee profit-center membership against organization_units (unitType = PROFIT_CENTER).
   */
  protected async resolveProfitCenterAssignment(
    companyId: string,
    payload: Record<string, unknown>,
    excludeEmployeeId?: string
  ): Promise<Pick<Prisma.EmployeeUncheckedCreateInput, 'profitCenterId'>> {
    return this.resolveOrgUnitFkAssignment(
      companyId,
      payload,
      'profitCenterId',
      OrganizationUnitType.PROFIT_CENTER,
      'profit-center',
      excludeEmployeeId
    );
  }

  /**
   * Shared id-based resolver for single-FK org-unit assignments (cost center / team / profit center).
   * Returns {} when untouched, { [field]: null } to clear, or the validated id (with headcount enforced).
   */
  private async resolveOrgUnitFkAssignment(
    companyId: string,
    payload: Record<string, unknown>,
    field: 'costCenterId' | 'teamId' | 'profitCenterId',
    unitType: OrganizationUnitType,
    label: string,
    excludeEmployeeId?: string
  ): Promise<Record<string, string | null>> {
    if (!Object.prototype.hasOwnProperty.call(payload, field)) {
      return {};
    }

    const rawId = typeof payload[field] === 'string' ? (payload[field] as string).trim() : '';
    if (!rawId) {
      return { [field]: null };
    }

    const unit = await this.prisma.organizationUnit.findFirst({
      where: { id: rawId, companyId, unitType, isActive: true },
      select: { id: true, headcountLimit: true },
    });

    if (!unit) {
      throw new BadRequestException(
        `${label} must reference an active ${label} organization unit in the employee company`
      );
    }

    await this.assertHeadcountAvailable(unit.id, unit.headcountLimit, field, excludeEmployeeId);

    return { [field]: unit.id };
  }

  protected async resolveEmployeeSearchIds(
    baseWhere: Prisma.EmployeeWhereInput,
    search: string,
    nonContactClauses: Prisma.EmployeeWhereInput[],
    contactFields: readonly EmployeeSearchableContactField[]
  ) {
    const matchedIds = new Set<string>();

    if (nonContactClauses.length > 0) {
      const rows = await this.prisma.employee.findMany({
        where: {
          ...baseWhere,
          OR: nonContactClauses,
        },
        select: { id: true },
      });
      for (const row of rows) {
        matchedIds.add(row.id);
      }
    }

    const contactClauses = buildEmployeeContactContainsClauses(search, contactFields);
    if (contactClauses.length > 0) {
      const rows = await this.prisma.employee.findMany({
        where: {
          ...baseWhere,
          OR: contactClauses as Prisma.EmployeeWhereInput[],
        },
        select: {
          id: true,
          workEmail: true,
          personalEmail: true,
          mobileWork: true,
          mobilePersonal: true,
        },
      });

      for (const row of rows) {
        if (matchesAnyEmployeeContactSearch(row, search, contactFields)) {
          matchedIds.add(row.id);
        }
      }
    }

    return [...matchedIds];
  }

  protected parseSkillTerms(skills?: string): string[] {
    if (!skills) return [];
    return skills
      .split(',')
      .map(term => term.trim())
      .filter(Boolean)
      .slice(0, 10);
  }

  protected async ensureEmployeeExists(employeeId: string) {
    const employee = await this.prisma.employee.findUnique({ where: { id: employeeId } });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    return employee;
  }

  protected isValidIfscCode(ifscCode: string): boolean {
    return /^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifscCode);
  }

  protected normalizeIfscCode(ifscCode: string): string {
    const normalized = String(ifscCode || '')
      .trim()
      .toUpperCase();
    if (!this.isValidIfscCode(normalized)) {
      throw new BadRequestException('Invalid IFSC code format');
    }
    return normalized;
  }

  protected humanizeVerificationType(verificationType: EmployeeVerificationType): string {
    return String(verificationType)
      .split('_')
      .map(part => part.charAt(0) + part.slice(1).toLowerCase())
      .join(' ');
  }

  protected parseAddressType(value: unknown): AddressType | null {
    if (typeof value !== 'string') {
      return null;
    }
    return Object.values(AddressType).find(type => type === value.trim().toUpperCase()) ?? null;
  }

  protected parseAccountType(value: unknown): AccountType {
    if (typeof value !== 'string') {
      return AccountType.SAVINGS;
    }
    return (
      Object.values(AccountType).find(type => type === value.trim().toUpperCase()) ??
      AccountType.SAVINGS
    );
  }

  protected parseDocumentType(value: unknown): DocumentType {
    if (typeof value !== 'string') {
      return DocumentType.OTHER;
    }
    return (
      Object.values(DocumentType).find(type => type === value.trim().toUpperCase()) ??
      DocumentType.OTHER
    );
  }

  protected parseRelationship(value: unknown): Relationship {
    if (typeof value !== 'string') {
      return Relationship.OTHER;
    }
    return (
      Object.values(Relationship).find(type => type === value.trim().toUpperCase()) ??
      Relationship.OTHER
    );
  }

  protected parseVerificationStatus(value: unknown): DataVerificationStatus | undefined {
    if (typeof value !== 'string') {
      return undefined;
    }
    return Object.values(DataVerificationStatus).find(
      status => status === value.trim().toUpperCase()
    );
  }

  protected getTenureDays(dateOfJoining?: Date | null): number | null {
    if (!dateOfJoining) return null;
    const now = Date.now();
    const joined = dateOfJoining.getTime();
    if (!Number.isFinite(joined) || joined > now) return 0;
    return Math.floor((now - joined) / (24 * 60 * 60 * 1000));
  }

  protected calculateYearsOfService(dateOfJoining?: Date | null): number | null {
    if (!dateOfJoining) return null;
    const today = new Date();
    let years = today.getFullYear() - dateOfJoining.getFullYear();
    const anniversaryThisYear = new Date(
      today.getFullYear(),
      dateOfJoining.getMonth(),
      dateOfJoining.getDate()
    );
    if (today < anniversaryThisYear) years -= 1;
    return Math.max(0, years);
  }

  protected calculateAge(dateOfBirth?: Date | null): number | null {
    if (!dateOfBirth) return null;
    const today = new Date();
    let age = today.getFullYear() - dateOfBirth.getFullYear();
    const birthdayThisYear = new Date(
      today.getFullYear(),
      dateOfBirth.getMonth(),
      dateOfBirth.getDate()
    );
    if (today < birthdayThisYear) age -= 1;
    return Math.max(0, age);
  }

  protected ensureObject(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }
    return value as Record<string, unknown>;
  }

  protected toJsonValue(
    value: unknown
  ): Prisma.InputJsonValue | typeof Prisma.JsonNull | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (value === null) {
      return Prisma.JsonNull;
    }
    return value as Prisma.InputJsonValue;
  }
}
