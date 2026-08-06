import {
  Injectable,
  NotFoundException,
  ConflictException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { TenantIsolationMiddleware } from '../../common/middleware/tenant-isolation.middleware';
import { CompanyHierarchyCacheService } from '../../common/services/company-hierarchy-cache.service';
import { resolveMasterData } from '../../common/utils/master-data.util';
import { CreateCompanyDto } from './dto/create-company.dto';
import { UpdateCompanyDto } from './dto/update-company.dto';

@Injectable()
export class CompaniesService {
  constructor(
    private prisma: PrismaService,
    @Optional() private tenantMiddleware?: TenantIsolationMiddleware,
    @Optional() private companyHierarchyCache?: CompanyHierarchyCacheService
  ) {}

  private toJsonValue(value?: Record<string, unknown>): Prisma.InputJsonValue | undefined {
    return value === undefined ? undefined : (value as Prisma.InputJsonValue);
  }

  private normalizeUpper(value?: string | null): string | null {
    const normalized = value?.trim().toUpperCase();
    return normalized ? normalized : null;
  }

  private hasStructuredStatutoryInput(dto: CreateCompanyDto | UpdateCompanyDto) {
    return [
      'pfEnabled',
      'pfRegistrationNumber',
      'pfEstablishmentCode',
      'esiEnabled',
      'esiRegistrationNumber',
      'professionalTaxEnabled',
      'professionalTaxRegistrationNumber',
      'professionalTaxState',
    ].some(key => Object.prototype.hasOwnProperty.call(dto, key));
  }

  private buildStatutoryCompliance(
    dto: CreateCompanyDto | UpdateCompanyDto,
    existing?: Record<string, unknown>
  ): Record<string, unknown> | undefined {
    if (dto.statutoryCompliance === undefined && !this.hasStructuredStatutoryInput(dto)) {
      return undefined;
    }

    const base = {
      ...(existing || {}),
      ...(dto.statutoryCompliance || {}),
    };

    if (dto.pfEnabled !== undefined) base.pfEnabled = dto.pfEnabled;
    const pfRegistrationNumber = this.normalizeUpper(dto.pfRegistrationNumber);
    if (dto.pfRegistrationNumber !== undefined) base.pfRegistrationNumber = pfRegistrationNumber;
    const pfEstablishmentCode = this.normalizeUpper(dto.pfEstablishmentCode);
    if (dto.pfEstablishmentCode !== undefined) base.pfEstablishmentCode = pfEstablishmentCode;

    if (dto.esiEnabled !== undefined) base.esiEnabled = dto.esiEnabled;
    const esiRegistrationNumber = dto.esiRegistrationNumber?.trim() || null;
    if (dto.esiRegistrationNumber !== undefined) base.esiRegistrationNumber = esiRegistrationNumber;

    if (dto.professionalTaxEnabled !== undefined) {
      base.professionalTaxEnabled = dto.professionalTaxEnabled;
    }
    const professionalTaxRegistrationNumber = this.normalizeUpper(
      dto.professionalTaxRegistrationNumber
    );
    if (dto.professionalTaxRegistrationNumber !== undefined) {
      base.professionalTaxRegistrationNumber = professionalTaxRegistrationNumber;
    }
    const professionalTaxState = this.normalizeUpper(dto.professionalTaxState);
    if (dto.professionalTaxState !== undefined) {
      base.professionalTaxState = professionalTaxState;
    }

    return base;
  }

  private isTenantAccessEnforced() {
    return Boolean(this.tenantMiddleware);
  }

  private getTenantContext() {
    return this.tenantMiddleware?.getContext();
  }

  private isSuperAdmin() {
    return Boolean(this.getTenantContext()?.isSuperAdmin);
  }

  private async getAccessibleCompanyIds() {
    const context = this.getTenantContext();
    if (!context) {
      return undefined;
    }
    if (context.accessibleCompanyIds && context.accessibleCompanyIds.length > 0) {
      return Array.from(new Set(context.accessibleCompanyIds));
    }
    if (context.homeCompanyId) {
      return [context.homeCompanyId];
    }
    if (context.companyId) {
      return [context.companyId];
    }
    return [];
  }

  private async assertCompanyAccess(id: string) {
    if (!this.isTenantAccessEnforced() || this.isSuperAdmin()) {
      return;
    }

    const accessibleCompanyIds = await this.getAccessibleCompanyIds();
    if (!accessibleCompanyIds || !accessibleCompanyIds.includes(id)) {
      throw new ForbiddenException('Company is not accessible in the current tenant context');
    }
  }

  /**
   * Write-time scoping for non-super-admins. `assertCompanyAccess` permits any id
   * in the caller's accessibleCompanyIds, which is the whole company hierarchy
   * (root + descendants + transfer-linked companies). That is acceptable for reads
   * but would let an HR_ADMIN of a subsidiary edit the parent's or a sibling's
   * statutory/branding/settings. Restrict mutations to the caller's own home/active
   * company; cross-hierarchy edits remain reserved for SUPER_ADMIN.
   */
  private assertCompanyWriteAccess(id: string) {
    if (!this.isTenantAccessEnforced() || this.isSuperAdmin()) {
      return;
    }

    const context = this.getTenantContext();
    const ownCompanyIds = [
      context?.homeCompanyId,
      context?.activeCompanyId,
      context?.companyId,
    ].filter((value): value is string => Boolean(value));

    if (!ownCompanyIds.includes(id)) {
      throw new ForbiddenException('Company is not editable in the current tenant context');
    }
  }

  /**
   * Collect every descendant company id of `rootId` by walking parentCompanyId
   * links breadth-first. The visited set guards against pre-existing cycles so
   * this never loops infinitely. Mirrors MultiEntityService.getAllDescendantIds
   * and is used to block circular parent assignments in update().
   */
  private async getDescendantCompanyIds(rootId: string): Promise<Set<string>> {
    const companies = await this.prisma.company.findMany({
      select: { id: true, parentCompanyId: true },
    });

    const childrenByParent = new Map<string, string[]>();
    for (const company of companies) {
      if (!company.parentCompanyId) {
        continue;
      }
      const siblings = childrenByParent.get(company.parentCompanyId);
      if (siblings) {
        siblings.push(company.id);
      } else {
        childrenByParent.set(company.parentCompanyId, [company.id]);
      }
    }

    const descendants = new Set<string>();
    const visited = new Set<string>([rootId]);
    const queue: string[] = [...(childrenByParent.get(rootId) ?? [])];

    while (queue.length > 0) {
      const current = queue.shift() as string;
      if (visited.has(current)) {
        continue;
      }
      visited.add(current);
      descendants.add(current);
      const children = childrenByParent.get(current);
      if (children) {
        queue.push(...children);
      }
    }

    return descendants;
  }

  async create(createCompanyDto: CreateCompanyDto) {
    const { code } = createCompanyDto;

    // Check if company code already exists
    const existingCompany = await this.prisma.company.findUnique({
      where: { code },
    });

    if (existingCompany) {
      throw new ConflictException('Company with this code already exists');
    }

    if (createCompanyDto.parentCompanyId) {
      const parent = await this.prisma.company.findUnique({
        where: { id: createCompanyDto.parentCompanyId },
        select: { id: true },
      });
      if (!parent) {
        throw new NotFoundException('Parent company not found');
      }
    }

    const settings: Record<string, unknown> = {};
    if (createCompanyDto.branding !== undefined) {
      settings.branding = createCompanyDto.branding;
    }

    const statutoryCompliance = this.buildStatutoryCompliance(createCompanyDto);

    const data: Prisma.CompanyUncheckedCreateInput = {
      name: createCompanyDto.name.trim(),
      code: createCompanyDto.code.trim().toUpperCase(),
      legalName: createCompanyDto.legalName?.trim(),
      logo: createCompanyDto.logo,
      registeredAddress: createCompanyDto.registeredAddress?.trim(),
      gstin: createCompanyDto.gstin?.trim().toUpperCase(),
      pan: createCompanyDto.pan?.trim().toUpperCase(),
      cin: createCompanyDto.cin?.trim().toUpperCase(),
      tan: createCompanyDto.tan?.trim().toUpperCase(),
      email: createCompanyDto.email?.trim().toLowerCase(),
      phone: createCompanyDto.phone?.trim(),
      website: createCompanyDto.website?.trim(),
      fiscalYearStart: createCompanyDto.fiscalYearStart,
      timezone: createCompanyDto.timezone,
      currency: createCompanyDto.currency.trim().toUpperCase(),
      dateFormat: createCompanyDto.dateFormat,
      timeFormat: createCompanyDto.timeFormat,
      language: createCompanyDto.language,
      workingDays: this.toJsonValue(createCompanyDto.workingDays),
      statutoryCompliance: this.toJsonValue(statutoryCompliance),
      pfEnabled: createCompanyDto.pfEnabled ?? false,
      pfRegistrationNumber: this.normalizeUpper(createCompanyDto.pfRegistrationNumber),
      pfEstablishmentCode: this.normalizeUpper(createCompanyDto.pfEstablishmentCode),
      esiEnabled: createCompanyDto.esiEnabled ?? false,
      esiRegistrationNumber: createCompanyDto.esiRegistrationNumber?.trim(),
      professionalTaxEnabled: createCompanyDto.professionalTaxEnabled ?? false,
      professionalTaxRegistrationNumber: this.normalizeUpper(
        createCompanyDto.professionalTaxRegistrationNumber
      ),
      professionalTaxState: this.normalizeUpper(createCompanyDto.professionalTaxState),
      parentCompanyId: createCompanyDto.parentCompanyId,
      ...(Object.keys(settings).length > 0 ? { settings: this.toJsonValue(settings) } : {}),
    };

    return this.prisma.company.create({
      data,
    });
  }

  async findAll(includeInactive = false) {
    const where: Prisma.CompanyWhereInput | undefined = includeInactive
      ? undefined
      : { isActive: true };

    const accessibleCompanyIds =
      !this.isTenantAccessEnforced() || this.isSuperAdmin()
        ? undefined
        : await this.getAccessibleCompanyIds();

    if (
      this.isTenantAccessEnforced() &&
      !this.isSuperAdmin() &&
      (!accessibleCompanyIds || accessibleCompanyIds.length === 0)
    ) {
      return [];
    }

    return this.prisma.company.findMany({
      where:
        accessibleCompanyIds && accessibleCompanyIds.length > 0
          ? {
              ...(where ?? {}),
              id: { in: accessibleCompanyIds },
            }
          : where,
      orderBy: { name: 'asc' },
      include: {
        _count: {
          select: {
            employees: true,
            departments: true,
            locations: true,
            childCompanies: true,
          },
        },
      },
    });
  }

  async listLegalEntities(includeInactive = false) {
    const companies = await this.findAll(includeInactive);
    return companies.map(company => ({
      ...company,
      canonicalLegalEntityType: 'COMPANY',
      legalEntitySource: 'companies',
    }));
  }

  async findOne(id: string) {
    await this.assertCompanyAccess(id);
    const company = await this.prisma.company.findUnique({
      where: { id },
      include: {
        parentCompany: {
          select: {
            id: true,
            name: true,
            code: true,
          },
        },
        _count: {
          select: {
            employees: true,
            departments: true,
            designations: true,
            grades: true,
            locations: true,
            divisions: true,
            childCompanies: true,
          },
        },
      },
    });

    if (!company) {
      throw new NotFoundException('Company not found');
    }

    return company;
  }

  async update(id: string, updateCompanyDto: UpdateCompanyDto) {
    this.assertCompanyWriteAccess(id);
    const company = await this.prisma.company.findUnique({ where: { id } });

    if (!company) {
      throw new NotFoundException('Company not found');
    }

    const nextParentCompanyId =
      updateCompanyDto.parentCompanyId !== undefined
        ? updateCompanyDto.parentCompanyId.trim() || null
        : undefined;

    if (nextParentCompanyId !== undefined) {
      if (nextParentCompanyId === id) {
        throw new ConflictException('Company cannot be its own parent entity');
      }
      if (nextParentCompanyId) {
        await this.assertCompanyAccess(nextParentCompanyId);
        const parent = await this.prisma.company.findUnique({
          where: { id: nextParentCompanyId },
          select: { id: true },
        });
        if (!parent) {
          throw new NotFoundException('Parent company not found');
        }
        // Reject parent changes that would create a circular hierarchy. Without this,
        // pointing an ancestor's parent at one of its descendants (A->B then A.parent=B)
        // forms a cycle A->B->A, which makes CompanyHierarchyCacheService.getRootCompanyId
        // throw for every non-super-admin user whose company sits in the cycle once the
        // cache expires (tenant-resolution DoS). Mirrors MultiEntityService
        // .ensureNoCircularHierarchy.
        const descendantIds = await this.getDescendantCompanyIds(id);
        if (descendantIds.has(nextParentCompanyId)) {
          throw new ConflictException(
            'Cannot set parent: would create a circular company hierarchy'
          );
        }
      }
    }

    const currentSettings =
      company.settings && typeof company.settings === 'object'
        ? (company.settings as Record<string, unknown>)
        : {};
    const mergedSettings =
      updateCompanyDto.branding !== undefined
        ? { ...currentSettings, branding: updateCompanyDto.branding }
        : currentSettings;

    // Check code uniqueness if being updated
    if (updateCompanyDto.code && updateCompanyDto.code !== company.code) {
      const existingCompany = await this.prisma.company.findUnique({
        where: { code: updateCompanyDto.code },
      });
      if (existingCompany) {
        throw new ConflictException('Company with this code already exists');
      }
    }

    const existingStatutory =
      company.statutoryCompliance && typeof company.statutoryCompliance === 'object'
        ? (company.statutoryCompliance as Record<string, unknown>)
        : {};
    const statutoryCompliance = this.buildStatutoryCompliance(updateCompanyDto, existingStatutory);

    const data: Prisma.CompanyUncheckedUpdateInput = {
      ...(updateCompanyDto.name !== undefined ? { name: updateCompanyDto.name.trim() } : {}),
      ...(updateCompanyDto.code !== undefined
        ? { code: updateCompanyDto.code.trim().toUpperCase() }
        : {}),
      ...(updateCompanyDto.legalName !== undefined
        ? { legalName: updateCompanyDto.legalName?.trim() || null }
        : {}),
      ...(updateCompanyDto.logo !== undefined ? { logo: updateCompanyDto.logo || null } : {}),
      ...(updateCompanyDto.registeredAddress !== undefined
        ? { registeredAddress: updateCompanyDto.registeredAddress?.trim() || null }
        : {}),
      ...(updateCompanyDto.gstin !== undefined
        ? { gstin: updateCompanyDto.gstin?.trim().toUpperCase() || null }
        : {}),
      ...(updateCompanyDto.pan !== undefined
        ? { pan: updateCompanyDto.pan?.trim().toUpperCase() || null }
        : {}),
      ...(updateCompanyDto.cin !== undefined
        ? { cin: updateCompanyDto.cin?.trim().toUpperCase() || null }
        : {}),
      ...(updateCompanyDto.tan !== undefined
        ? { tan: updateCompanyDto.tan?.trim().toUpperCase() || null }
        : {}),
      ...(updateCompanyDto.email !== undefined
        ? { email: updateCompanyDto.email?.trim().toLowerCase() || null }
        : {}),
      ...(updateCompanyDto.phone !== undefined
        ? { phone: updateCompanyDto.phone?.trim() || null }
        : {}),
      ...(updateCompanyDto.website !== undefined
        ? { website: updateCompanyDto.website?.trim() || null }
        : {}),
      ...(updateCompanyDto.fiscalYearStart !== undefined
        ? { fiscalYearStart: updateCompanyDto.fiscalYearStart }
        : {}),
      ...(updateCompanyDto.timezone !== undefined ? { timezone: updateCompanyDto.timezone } : {}),
      ...(updateCompanyDto.currency !== undefined
        ? { currency: updateCompanyDto.currency.trim().toUpperCase() }
        : {}),
      ...(updateCompanyDto.dateFormat !== undefined
        ? { dateFormat: updateCompanyDto.dateFormat }
        : {}),
      ...(updateCompanyDto.timeFormat !== undefined
        ? { timeFormat: updateCompanyDto.timeFormat }
        : {}),
      ...(updateCompanyDto.language !== undefined ? { language: updateCompanyDto.language } : {}),
      ...(updateCompanyDto.workingDays !== undefined
        ? { workingDays: this.toJsonValue(updateCompanyDto.workingDays) }
        : {}),
      ...(updateCompanyDto.statutoryCompliance !== undefined ||
      this.hasStructuredStatutoryInput(updateCompanyDto)
        ? {
            statutoryCompliance: this.toJsonValue(statutoryCompliance),
          }
        : {}),
      ...(updateCompanyDto.pfEnabled !== undefined
        ? { pfEnabled: updateCompanyDto.pfEnabled }
        : {}),
      ...(updateCompanyDto.pfRegistrationNumber !== undefined
        ? { pfRegistrationNumber: this.normalizeUpper(updateCompanyDto.pfRegistrationNumber) }
        : {}),
      ...(updateCompanyDto.pfEstablishmentCode !== undefined
        ? { pfEstablishmentCode: this.normalizeUpper(updateCompanyDto.pfEstablishmentCode) }
        : {}),
      ...(updateCompanyDto.esiEnabled !== undefined
        ? { esiEnabled: updateCompanyDto.esiEnabled }
        : {}),
      ...(updateCompanyDto.esiRegistrationNumber !== undefined
        ? { esiRegistrationNumber: updateCompanyDto.esiRegistrationNumber?.trim() || null }
        : {}),
      ...(updateCompanyDto.professionalTaxEnabled !== undefined
        ? { professionalTaxEnabled: updateCompanyDto.professionalTaxEnabled }
        : {}),
      ...(updateCompanyDto.professionalTaxRegistrationNumber !== undefined
        ? {
            professionalTaxRegistrationNumber: this.normalizeUpper(
              updateCompanyDto.professionalTaxRegistrationNumber
            ),
          }
        : {}),
      ...(updateCompanyDto.professionalTaxState !== undefined
        ? { professionalTaxState: this.normalizeUpper(updateCompanyDto.professionalTaxState) }
        : {}),
      ...(nextParentCompanyId !== undefined ? { parentCompanyId: nextParentCompanyId } : {}),
      ...(updateCompanyDto.branding !== undefined
        ? { settings: this.toJsonValue(mergedSettings) }
        : {}),
      ...(updateCompanyDto.isActive !== undefined ? { isActive: updateCompanyDto.isActive } : {}),
    };

    const updated = await this.prisma.company.update({
      where: { id },
      data,
    });

    // A parent re-link changes root/descendant resolution for every company in
    // the affected branches. CompanyHierarchyCacheService backs the tenant
    // interceptor's accessibleCompanyIds resolution and caches for 5 minutes, so
    // clear it fully (no arg) to avoid stale cross-entity access until expiry.
    if (nextParentCompanyId !== undefined && nextParentCompanyId !== company.parentCompanyId) {
      this.companyHierarchyCache?.invalidate();
    }

    return updated;
  }

  async remove(id: string) {
    await this.assertCompanyAccess(id);
    const company = await this.prisma.company.findUnique({
      where: { id },
      include: { _count: { select: { employees: true } } },
    });

    if (!company) {
      throw new NotFoundException('Company not found');
    }

    if (company._count.employees > 0) {
      // Soft delete
      return this.prisma.company.update({
        where: { id },
        data: { isActive: false },
      });
    }

    // Hard delete if no employees
    await this.prisma.company.delete({ where: { id } });
    return { message: 'Company deleted successfully' };
  }

  async getSettings(id: string) {
    await this.assertCompanyAccess(id);
    const company = await this.prisma.company.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        logo: true,
        parentCompanyId: true,
        fiscalYearStart: true,
        timezone: true,
        currency: true,
        dateFormat: true,
        timeFormat: true,
        language: true,
        workingDays: true,
        statutoryCompliance: true,
        pfEnabled: true,
        pfRegistrationNumber: true,
        pfEstablishmentCode: true,
        esiEnabled: true,
        esiRegistrationNumber: true,
        professionalTaxEnabled: true,
        professionalTaxRegistrationNumber: true,
        professionalTaxState: true,
        settings: true,
      },
    });

    if (!company) {
      throw new NotFoundException('Company not found');
    }

    const settings =
      company.settings && typeof company.settings === 'object'
        ? (company.settings as Record<string, unknown>)
        : {};

    return {
      ...company,
      branding: (settings.branding as Record<string, unknown> | undefined) || null,
    };
  }

  /**
   * Resolve white-label branding for a verified custom domain (Module 25.3). PUBLIC + pre-login,
   * so it intentionally performs a cross-tenant raw lookup that bypasses Prisma tenant middleware.
   */
  async getBrandingByHost(host: string) {
    const normalized = String(host || '')
      .trim()
      .toLowerCase()
      .replace(/:\d+$/, '');
    if (!normalized) {
      return { found: false };
    }

    const rows = await this.prisma.$queryRaw<
      Array<{ id: string; name: string; logo: string | null; settings: unknown }>
    >`
      SELECT id, name, logo, settings FROM "companies"
      WHERE (
          settings -> 'whiteLabeling' ->> 'customDomain' = ${normalized}
          AND settings -> 'whiteLabeling' ->> 'domainStatus' = 'VERIFIED'
        )
        OR (
          settings #>> '{module25,customization,whiteLabeling,customDomain}' = ${normalized}
          AND settings #>> '{module25,customization,whiteLabeling,domainStatus}' = 'VERIFIED'
        )
      LIMIT 1`;

    if (!rows.length) {
      return { found: false };
    }

    const asRecord = (value: unknown): Record<string, unknown> =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
    const readString = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

    const company = rows[0];
    const companySettings = asRecord(company.settings);
    const customization = asRecord(asRecord(companySettings.module25).customization);
    const branding = { ...asRecord(companySettings.branding), ...asRecord(customization.branding) };
    const whiteLabeling = {
      ...asRecord(companySettings.whiteLabeling),
      ...asRecord(customization.whiteLabeling),
    };

    return {
      found: true,
      companyId: company.id,
      companyName: company.name,
      logo: readString(branding.logo) || company.logo || '',
      primaryColor: readString(branding.primaryColor),
      secondaryColor: readString(branding.secondaryColor),
      accentColor: readString(branding.accentColor),
      customCss: readString(branding.customCss),
      partnerName: readString(whiteLabeling.partnerName),
      partnerLogo: readString(whiteLabeling.partnerLogo),
    };
  }

  async getPublicBrandingByCompanyId(id: string) {
    const companyId = String(id || '').trim();
    if (!companyId) {
      return { found: false };
    }

    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        name: string;
        logo: string | null;
        currency: string | null;
        language: string | null;
        dateFormat: string | null;
        timeFormat: string | null;
        settings: unknown;
      }>
    >`
      SELECT id, name, logo, currency, language, "dateFormat", "timeFormat", settings FROM "companies"
      WHERE id = ${companyId} AND "isActive" = true
      LIMIT 1`;

    if (!rows.length) {
      return { found: false };
    }

    const asRecord = (value: unknown): Record<string, unknown> =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
    const readString = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

    const company = rows[0];
    const companySettings = asRecord(company.settings);
    const customization = asRecord(asRecord(companySettings.module25).customization);
    const configurationManagement = asRecord(
      asRecord(companySettings.module25).configurationManagement
    );
    const branding = { ...asRecord(companySettings.branding), ...asRecord(customization.branding) };
    const localization = asRecord(customization.localization);
    const whiteLabeling = {
      ...asRecord(companySettings.whiteLabeling),
      ...asRecord(customization.whiteLabeling),
    };

    return {
      found: true,
      companyId: company.id,
      companyName: company.name,
      logo: readString(branding.logo) || company.logo || '',
      primaryColor: readString(branding.primaryColor),
      secondaryColor: readString(branding.secondaryColor),
      accentColor: readString(branding.accentColor),
      customCss: readString(branding.customCss),
      partnerName: readString(whiteLabeling.partnerName),
      partnerLogo: readString(whiteLabeling.partnerLogo),
      partnerSupportEmail: readString(whiteLabeling.partnerSupportEmail),
      partnerSupportPhone: readString(whiteLabeling.partnerSupportPhone),
      currency: company.currency || '',
      language: company.language || '',
      dateFormat: readString(localization.dateFormat) || company.dateFormat || '',
      timeFormat: readString(localization.timeFormat) || company.timeFormat || '',
      decimalSeparator: readString(localization.decimalSeparator),
      thousandsSeparator: readString(localization.thousandsSeparator),
      decimalPlaces:
        typeof localization.decimalPlaces === 'number' ? localization.decimalPlaces : undefined,
      customTranslations: customization.customTranslations,
      // Resolve against the shipped defaults rather than returning the raw stored blob —
      // that blob is `{}` for any company that never opened Admin Config, which left every
      // web-app picker fed from here (blood group, nationality, country, …) with no options.
      masterData: resolveMasterData(configurationManagement.masterData),
    };
  }

  // Top-level/nested settings paths that this generic endpoint must never mutate. They are
  // owned by dedicated, verification-gated endpoints (admin-config custom-domain verify flow and
  // the role-hierarchy editor, which RolesGuard reads from settings.module25.systemAdministration
  // .roleHierarchy). Allowing a free-form settings merge to write these would let a scoped
  // HR_ADMIN self-verify a white-label domain or self-promote the role hierarchy.
  private static readonly PROTECTED_WHITE_LABEL_KEYS = [
    'customDomain',
    'domainStatus',
    'domainVerificationToken',
    'domainVerifiedAt',
  ] as const;

  // Hard cap on the serialized merged settings to prevent storage bloat / DoS via giant payloads.
  private static readonly MAX_SETTINGS_BYTES = 256 * 1024;

  private static isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  /**
   * Shallow-merge the incoming settings into the persisted blob, but force the verified-domain
   * and role-hierarchy sub-paths to keep their persisted values regardless of what the caller
   * sent. This keeps the dedicated verify/role endpoints as the only authorities for that state.
   */
  private mergeProtectedSettings(
    currentSettings: Record<string, unknown>,
    incoming: Record<string, unknown>
  ): Record<string, unknown> {
    const merged: Record<string, unknown> = { ...currentSettings, ...incoming };

    // Preserve whiteLabeling.{customDomain,domainStatus,domainVerificationToken,domainVerifiedAt}
    const incomingWhiteLabel = incoming.whiteLabeling;
    if (CompaniesService.isPlainObject(incomingWhiteLabel)) {
      const currentWhiteLabel = CompaniesService.isPlainObject(currentSettings.whiteLabeling)
        ? currentSettings.whiteLabeling
        : {};
      const nextWhiteLabel: Record<string, unknown> = { ...incomingWhiteLabel };
      for (const key of CompaniesService.PROTECTED_WHITE_LABEL_KEYS) {
        if (key in currentWhiteLabel) {
          nextWhiteLabel[key] = currentWhiteLabel[key];
        } else {
          delete nextWhiteLabel[key];
        }
      }
      merged.whiteLabeling = nextWhiteLabel;
    }

    // Preserve module25.systemAdministration.roleHierarchy
    const incomingModule25 = incoming.module25;
    if (CompaniesService.isPlainObject(incomingModule25)) {
      const currentModule25 = CompaniesService.isPlainObject(currentSettings.module25)
        ? currentSettings.module25
        : {};
      const nextModule25: Record<string, unknown> = { ...incomingModule25 };

      const incomingSysAdmin = incomingModule25.systemAdministration;
      if (CompaniesService.isPlainObject(incomingSysAdmin)) {
        const currentSysAdmin = CompaniesService.isPlainObject(currentModule25.systemAdministration)
          ? currentModule25.systemAdministration
          : {};
        const nextSysAdmin: Record<string, unknown> = { ...incomingSysAdmin };
        if ('roleHierarchy' in currentSysAdmin) {
          nextSysAdmin.roleHierarchy = currentSysAdmin.roleHierarchy;
        } else {
          delete nextSysAdmin.roleHierarchy;
        }
        nextModule25.systemAdministration = nextSysAdmin;
      }
      merged.module25 = nextModule25;
    }

    return merged;
  }

  async updateSettings(id: string, settings: Record<string, unknown>) {
    this.assertCompanyWriteAccess(id);
    const company = await this.prisma.company.findUnique({ where: { id } });

    if (!company) {
      throw new NotFoundException('Company not found');
    }

    const currentSettings =
      company.settings && typeof company.settings === 'object'
        ? (company.settings as Record<string, unknown>)
        : {};

    const mergedSettings = this.mergeProtectedSettings(currentSettings, settings);

    if (Buffer.byteLength(JSON.stringify(mergedSettings)) > CompaniesService.MAX_SETTINGS_BYTES) {
      throw new ForbiddenException('Company settings payload exceeds the maximum allowed size');
    }

    return this.prisma.company.update({
      where: { id },
      data: { settings: this.toJsonValue(mergedSettings) },
    });
  }
}
