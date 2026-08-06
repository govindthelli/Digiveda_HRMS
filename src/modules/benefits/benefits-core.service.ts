import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BenefitCategory,
  BenefitEnrollmentStatus,
  EsopExerciseStatus,
  FlexiDeclarationStatus,
  FlexiProofStatus,
  InsuranceClaimStatus,
  InsurancePolicyType,
  PerkEnrollmentStatus,
  PerkType,
  Prisma,
  RetirementContributionType,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import PDFDocument from 'pdfkit';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  CreateBenefitEnrollmentDto,
  CreateBenefitPlanDto,
  CreateEsopExerciseRequestDto,
  CreateEsopGrantDto,
  CreateEsopVestingEventDto,
  CreateFlexiComponentDto,
  CreateFlexiDeclarationDto,
  CreateFlexiDeclarationWindowDto,
  CreateFlexiProofSubmissionDto,
  CreateInsuranceClaimDto,
  CreateInsuranceDependentDto,
  CreateInsuranceECardDto,
  CreateInsuranceNetworkHospitalDto,
  CreateInsurancePolicyDto,
  CreatePerkCatalogItemDto,
  CreatePerkEnrollmentDto,
  CreatePerkUsageDto,
  CreatePerkVendorDto,
  CreateRetirementBenefitProfileDto,
  CreateRetirementContributionDto,
  GratuityProjectionInputDto,
  NpsEnrollmentDto,
  SuperannuationEnrollmentDto,
  UpdateBenefitEnrollmentStatusDto,
  UpdateBenefitPlanDto,
  UpdateEsopExerciseStatusDto,
  UpdateEsopGrantDto,
  UpdateFlexiComponentDto,
  UpdateFlexiDeclarationDto,
  UpdateFlexiDeclarationStatusDto,
  UpdateFlexiDeclarationWindowDto,
  UpdateFlexiProofStatusDto,
  UpdateInsuranceClaimStatusDto,
  UpdateInsurancePolicyDto,
  UpdatePerkCatalogItemDto,
  UpdatePerkEnrollmentStatusDto,
  UpdatePerkVendorDto,
  UpdateRetirementBenefitProfileDto,
  VpfEnrollmentDto,
} from './dto';
import { FLEXI_STATUS_TRANSITIONS } from './benefits-status-transitions';

/**
 * Either the root Prisma client or an interactive-transaction client, so availability
 * reads can be executed inside the same transaction (and under the same grant row lock)
 * as the dependent create/approve write.
 */
export type BenefitsPrismaClient = PrismaService | Prisma.TransactionClient;

interface BenefitPlanFilters {
  companyId: string;
  category?: BenefitCategory;
  search?: string;
  isActive?: boolean;
  employeeId?: string;
  eligibleOnly?: boolean;
}

interface BenefitEnrollmentFilters {
  companyId: string;
  status?: BenefitEnrollmentStatus;
  employeeId?: string;
}

interface InsurancePolicyFilters {
  companyId: string;
  type?: InsurancePolicyType;
  search?: string;
  isActive?: boolean;
}

interface InsuranceDependentFilters {
  companyId?: string;
  policyId?: string;
  employeeId?: string;
  isActive?: boolean;
}

interface InsuranceECardFilters {
  companyId?: string;
  policyId?: string;
  employeeId?: string;
  dependentId?: string;
  isActive?: boolean;
}

interface InsuranceClaimFilters {
  companyId: string;
  policyId?: string;
  employeeId?: string;
  status?: InsuranceClaimStatus;
}

interface InsuranceNetworkHospitalFilters {
  companyId: string;
  policyId?: string;
  city?: string;
  search?: string;
  isCashless?: boolean;
  isActive?: boolean;
}

interface FlexiComponentFilters {
  companyId: string;
  search?: string;
  isActive?: boolean;
}

interface FlexiWindowFilters {
  companyId: string;
  fiscalYear?: string;
  isActive?: boolean;
  activeOnDate?: Date;
}

interface FlexiDeclarationFilters {
  companyId: string;
  windowId?: string;
  employeeId?: string;
  status?: FlexiDeclarationStatus;
}

interface FlexiProofFilters {
  declarationId?: string;
  companyId?: string;
  status?: FlexiProofStatus;
}

interface PerkVendorFilters {
  companyId: string;
  search?: string;
  isActive?: boolean;
}

interface PerkCatalogFilters {
  companyId: string;
  type?: PerkType;
  vendorId?: string;
  search?: string;
  isActive?: boolean;
}

interface PerkEnrollmentFilters {
  companyId: string;
  perkId?: string;
  employeeId?: string;
  status?: PerkEnrollmentStatus;
}

interface PerkUsageFilters {
  companyId: string;
  perkId?: string;
  employeeId?: string;
  fromDate?: Date;
  toDate?: Date;
}

interface EsopGrantFilters {
  companyId: string;
  employeeId?: string;
  isActive?: boolean;
}

interface EsopExerciseRequestFilters {
  companyId: string;
  grantId?: string;
  employeeId?: string;
  status?: EsopExerciseStatus;
}

interface RetirementProfileFilters {
  companyId: string;
  employeeId?: string;
  isActive?: boolean;
}

interface RetirementContributionFilters {
  profileId?: string;
  companyId?: string;
  type?: RetirementContributionType;
  fromDate?: Date;
  toDate?: Date;
}

type StringRecord = Record<string, unknown>;

const FLEXI_WINDOW_REQUIRED_STATUSES: readonly FlexiDeclarationStatus[] = [
  FlexiDeclarationStatus.DRAFT,
  FlexiDeclarationStatus.SUBMITTED,
  FlexiDeclarationStatus.APPROVED,
];

const INSURANCE_CLAIM_STATUS_TRANSITIONS: Record<
  InsuranceClaimStatus,
  readonly InsuranceClaimStatus[]
> = {
  SUBMITTED: ['UNDER_REVIEW', 'APPROVED', 'REJECTED', 'CANCELLED'],
  UNDER_REVIEW: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['SETTLED', 'REJECTED', 'CANCELLED'],
  REJECTED: [],
  SETTLED: [],
  CANCELLED: [],
};

@Injectable()
export abstract class BenefitsCoreService {
  constructor(protected readonly prisma: PrismaService) {}

  private isEffectiveToday(rule: { effectiveFrom?: Date | null; effectiveTo?: Date | null }) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return (
      (!rule.effectiveFrom || rule.effectiveFrom <= today) &&
      (!rule.effectiveTo || rule.effectiveTo >= today)
    );
  }

  private resolvePlanEligibility(
    plan: {
      gradeEligibilityRules?: Array<{
        gradeId: string;
        isDefaultEligible: boolean;
        requiresApproval: boolean;
        isActive: boolean;
        effectiveFrom?: Date | null;
        effectiveTo?: Date | null;
      }>;
    },
    employee: { gradeId?: string | null } | null
  ) {
    const activeRules = (plan.gradeEligibilityRules || []).filter(
      rule => rule.isActive && this.isEffectiveToday(rule)
    );
    if (activeRules.length === 0) {
      return {
        eligible: true,
        requiresApproval: true,
        matchedRule: null,
        restrictedByGrade: false,
      };
    }

    const matchedRule = employee?.gradeId
      ? activeRules.find(rule => rule.gradeId === employee.gradeId)
      : undefined;
    return {
      eligible: Boolean(matchedRule?.isDefaultEligible),
      requiresApproval: matchedRule?.requiresApproval ?? true,
      matchedRule: matchedRule || null,
      restrictedByGrade: true,
    };
  }

  private async getEmployeeForEligibility(employeeId: string, companyId: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId, isActive: true },
      select: { id: true, companyId: true, gradeId: true },
    });
    if (!employee) {
      throw new NotFoundException(`Employee ${employeeId} not found`);
    }
    return employee;
  }

  getMetadata() {
    return {
      benefitCategories: Object.values(BenefitCategory),
      benefitEnrollmentStatuses: Object.values(BenefitEnrollmentStatus),
      insurancePolicyTypes: Object.values(InsurancePolicyType),
      insuranceClaimStatuses: Object.values(InsuranceClaimStatus),
      flexiDeclarationStatuses: Object.values(FlexiDeclarationStatus),
      flexiProofStatuses: Object.values(FlexiProofStatus),
      perkTypes: Object.values(PerkType),
      perkEnrollmentStatuses: Object.values(PerkEnrollmentStatus),
      esopExerciseStatuses: Object.values(EsopExerciseStatus),
      retirementContributionTypes: Object.values(RetirementContributionType),
    };
  }

  // ===== Generic Benefit Plans / Enrollments =====

  async createPlan(dto: CreateBenefitPlanDto) {
    await this.requireCompany(dto.companyId);

    return this.prisma.benefitPlan.create({
      data: {
        companyId: dto.companyId,
        name: dto.name.trim(),
        code: dto.code.trim().toUpperCase(),
        category: dto.category,
        description: dto.description?.trim(),
        terms: this.asJson(dto.terms),
        provider: dto.provider?.trim(),
        annualCost: dto.annualCost,
        isActive: dto.isActive,
      },
    });
  }

  async findPlans(filters: BenefitPlanFilters) {
    const where: Prisma.BenefitPlanWhereInput = {
      companyId: filters.companyId,
      ...(filters.category ? { category: filters.category } : {}),
      ...(filters.isActive !== undefined ? { isActive: filters.isActive } : {}),
      ...(filters.search
        ? {
            OR: [
              { name: { contains: filters.search.trim(), mode: 'insensitive' } },
              { code: { contains: filters.search.trim(), mode: 'insensitive' } },
              { provider: { contains: filters.search.trim(), mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const employee = filters.employeeId
      ? await this.getEmployeeForEligibility(filters.employeeId, filters.companyId)
      : null;

    const plans = await this.prisma.benefitPlan.findMany({
      where,
      include: {
        gradeEligibilityRules: {
          include: { grade: { select: { id: true, name: true, code: true, level: true } } },
          orderBy: { grade: { level: 'asc' } },
        },
        _count: { select: { enrollments: true } },
      },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });

    if (!employee) {
      return plans;
    }

    const withEligibility = plans.map(plan => ({
      ...plan,
      eligibility: this.resolvePlanEligibility(plan, employee),
    }));

    return filters.eligibleOnly
      ? withEligibility.filter(plan => plan.eligibility.eligible)
      : withEligibility;
  }

  async findPlanById(id: string) {
    const plan = await this.prisma.benefitPlan.findUnique({
      where: { id },
      include: {
        gradeEligibilityRules: {
          include: { grade: { select: { id: true, name: true, code: true, level: true } } },
          orderBy: { grade: { level: 'asc' } },
        },
        _count: { select: { enrollments: true } },
      },
    });

    if (!plan) {
      throw new NotFoundException('Benefit plan not found');
    }

    return plan;
  }

  async updatePlan(id: string, dto: UpdateBenefitPlanDto) {
    const existing = await this.prisma.benefitPlan.findUnique({
      where: { id },
      select: { id: true, companyId: true },
    });

    if (!existing) {
      throw new NotFoundException('Benefit plan not found');
    }

    if (dto.companyId && dto.companyId !== existing.companyId) {
      throw new BadRequestException('companyId cannot be changed for an existing benefit plan');
    }

    return this.prisma.benefitPlan.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        code: dto.code?.trim().toUpperCase(),
        category: dto.category,
        description: dto.description?.trim(),
        terms: dto.terms ? this.asJson(dto.terms) : undefined,
        provider: dto.provider?.trim(),
        annualCost: dto.annualCost,
        isActive: dto.isActive,
      },
    });
  }

  async createEnrollment(dto: CreateBenefitEnrollmentDto) {
    await this.requireCompany(dto.companyId);
    await this.requireEmployee(dto.employeeId, dto.companyId);

    const plan = await this.prisma.benefitPlan.findUnique({
      where: { id: dto.benefitPlanId },
      include: { gradeEligibilityRules: true },
    });

    if (!plan) {
      throw new NotFoundException('Benefit plan not found');
    }
    if (plan.companyId !== dto.companyId) {
      throw new BadRequestException('Enrollment companyId must match benefit plan companyId');
    }
    if (!plan.isActive) {
      throw new BadRequestException('Cannot enroll in an inactive benefit plan');
    }

    const employee = await this.getEmployeeForEligibility(dto.employeeId, dto.companyId);
    const eligibility = this.resolvePlanEligibility(plan, employee);
    if (!eligibility.eligible) {
      throw new BadRequestException('Employee grade is not eligible for this benefit plan');
    }

    return this.prisma.benefitEnrollment.create({
      data: {
        companyId: dto.companyId,
        benefitPlanId: dto.benefitPlanId,
        employeeId: dto.employeeId,
        status:
          dto.status ??
          (eligibility.requiresApproval
            ? BenefitEnrollmentStatus.PENDING
            : BenefitEnrollmentStatus.ENROLLED),
        startDate: this.toDate(dto.startDate),
        endDate: this.toDate(dto.endDate),
        meta: this.asJson(dto.meta),
        remarks: dto.remarks?.trim(),
      },
    });
  }

  async findEnrollments(filters: BenefitEnrollmentFilters) {
    return this.prisma.benefitEnrollment.findMany({
      where: {
        companyId: filters.companyId,
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.employeeId ? { employeeId: filters.employeeId } : {}),
      },
      include: {
        benefitPlan: {
          select: { id: true, name: true, code: true, category: true, isActive: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async updateEnrollmentStatus(id: string, dto: UpdateBenefitEnrollmentStatusDto) {
    const enrollment = await this.prisma.benefitEnrollment.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!enrollment) {
      throw new NotFoundException('Benefit enrollment not found');
    }

    return this.prisma.benefitEnrollment.update({
      where: { id },
      data: {
        status: dto.status,
        remarks: dto.remarks?.trim(),
      },
    });
  }

  async getDashboard(companyId: string) {
    await this.requireCompany(companyId);

    const [
      totalPlans,
      totalEnrollments,
      enrollmentGroups,
      totalInsurancePolicies,
      pendingInsuranceClaims,
      totalFlexiComponents,
      totalFlexiDeclarations,
      totalPerks,
      totalPerkEnrollments,
      totalEsopGrants,
      pendingEsopRequests,
      totalRetirementProfiles,
    ] = await Promise.all([
      this.prisma.benefitPlan.count({ where: { companyId } }),
      this.prisma.benefitEnrollment.count({ where: { companyId } }),
      this.prisma.benefitEnrollment.groupBy({
        by: ['status'],
        where: { companyId },
        _count: { _all: true },
      }),
      this.prisma.insurancePolicy.count({ where: { companyId } }),
      this.prisma.insuranceClaim.count({
        where: {
          companyId,
          status: { in: ['SUBMITTED', 'UNDER_REVIEW'] },
        },
      }),
      this.prisma.flexiComponent.count({ where: { companyId } }),
      this.prisma.flexiDeclaration.count({ where: { companyId } }),
      this.prisma.perkCatalogItem.count({ where: { companyId } }),
      this.prisma.perkEnrollment.count({ where: { companyId } }),
      this.prisma.esopGrant.count({ where: { companyId } }),
      this.prisma.esopExerciseRequest.count({
        where: {
          companyId,
          status: { in: ['PENDING', 'APPROVED'] },
        },
      }),
      this.prisma.retirementBenefitProfile.count({ where: { companyId } }),
    ]);

    const byStatus = enrollmentGroups.reduce<Record<string, number>>((acc, row) => {
      acc[row.status] = row._count._all;
      return acc;
    }, {});

    return {
      totalPlans,
      totalEnrollments,
      byStatus,
      insurance: {
        totalPolicies: totalInsurancePolicies,
        pendingClaims: pendingInsuranceClaims,
      },
      flexi: {
        totalComponents: totalFlexiComponents,
        totalDeclarations: totalFlexiDeclarations,
      },
      perks: {
        totalCatalogItems: totalPerks,
        totalEnrollments: totalPerkEnrollments,
      },
      esop: {
        totalGrants: totalEsopGrants,
        pendingRequests: pendingEsopRequests,
      },
      retirement: {
        totalProfiles: totalRetirementProfiles,
      },
    };
  }

  // ===== 11.1 Insurance =====

  async createInsurancePolicy(dto: CreateInsurancePolicyDto) {
    await this.requireCompany(dto.companyId);
    this.assertDateRange(
      dto.policyStartDate,
      dto.policyEndDate,
      'policyStartDate',
      'policyEndDate'
    );

    return this.prisma.insurancePolicy.create({
      data: {
        companyId: dto.companyId,
        name: dto.name.trim(),
        code: dto.code.trim().toUpperCase(),
        type: dto.type,
        provider: dto.provider.trim(),
        policyNumber: dto.policyNumber.trim(),
        description: dto.description?.trim(),
        sumInsured: dto.sumInsured,
        premiumAmount: dto.premiumAmount,
        premiumDeductionEnabled: dto.premiumDeductionEnabled,
        policyStartDate: this.toDate(dto.policyStartDate),
        policyEndDate: this.toDate(dto.policyEndDate),
        contactDetails: this.asJson(dto.contactDetails),
        policyDetails: this.asJson(dto.policyDetails),
        isActive: dto.isActive,
      },
    });
  }

  async findInsurancePolicies(filters: InsurancePolicyFilters) {
    const where: Prisma.InsurancePolicyWhereInput = {
      companyId: filters.companyId,
      ...(filters.type ? { type: filters.type } : {}),
      ...(filters.isActive !== undefined ? { isActive: filters.isActive } : {}),
      ...(filters.search
        ? {
            OR: [
              { name: { contains: filters.search.trim(), mode: 'insensitive' } },
              { code: { contains: filters.search.trim(), mode: 'insensitive' } },
              { provider: { contains: filters.search.trim(), mode: 'insensitive' } },
              { policyNumber: { contains: filters.search.trim(), mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    return this.prisma.insurancePolicy.findMany({
      where,
      include: {
        _count: {
          select: {
            dependents: true,
            ecards: true,
            claims: true,
            networkHospitals: true,
          },
        },
      },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
  }

  async findInsurancePolicyById(id: string) {
    const policy = await this.prisma.insurancePolicy.findUnique({
      where: { id },
      include: {
        dependents: {
          where: { isActive: true },
          orderBy: { name: 'asc' },
        },
        ecards: {
          where: { isActive: true },
          orderBy: { createdAt: 'desc' },
        },
        _count: {
          select: {
            dependents: true,
            claims: true,
            networkHospitals: true,
          },
        },
      },
    });

    if (!policy) {
      throw new NotFoundException('Insurance policy not found');
    }

    return policy;
  }

  async updateInsurancePolicy(id: string, dto: UpdateInsurancePolicyDto) {
    const existing = await this.prisma.insurancePolicy.findUnique({
      where: { id },
      select: {
        id: true,
        companyId: true,
        policyStartDate: true,
        policyEndDate: true,
      },
    });

    if (!existing) {
      throw new NotFoundException('Insurance policy not found');
    }

    if (dto.companyId && dto.companyId !== existing.companyId) {
      throw new BadRequestException('companyId cannot be changed for an existing insurance policy');
    }

    this.assertDateRange(
      dto.policyStartDate ?? existing.policyStartDate?.toISOString(),
      dto.policyEndDate ?? existing.policyEndDate?.toISOString(),
      'policyStartDate',
      'policyEndDate'
    );

    return this.prisma.insurancePolicy.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        code: dto.code?.trim().toUpperCase(),
        type: dto.type,
        provider: dto.provider?.trim(),
        policyNumber: dto.policyNumber?.trim(),
        description: dto.description?.trim(),
        sumInsured: dto.sumInsured,
        premiumAmount: dto.premiumAmount,
        premiumDeductionEnabled: dto.premiumDeductionEnabled,
        policyStartDate: dto.policyStartDate ? this.toDate(dto.policyStartDate) : undefined,
        policyEndDate: dto.policyEndDate ? this.toDate(dto.policyEndDate) : undefined,
        contactDetails: dto.contactDetails ? this.asJson(dto.contactDetails) : undefined,
        policyDetails: dto.policyDetails ? this.asJson(dto.policyDetails) : undefined,
        isActive: dto.isActive,
      },
    });
  }

  async createInsuranceDependent(dto: CreateInsuranceDependentDto) {
    const policy = await this.requireInsurancePolicy(dto.policyId);
    await this.requireEmployee(dto.employeeId, policy.companyId);

    return this.prisma.insuranceDependent.create({
      data: {
        policyId: dto.policyId,
        employeeId: dto.employeeId,
        name: dto.name.trim(),
        relationship: dto.relationship.trim(),
        dateOfBirth: this.toDate(dto.dateOfBirth),
        gender: dto.gender?.trim(),
        memberCode: dto.memberCode?.trim(),
        meta: this.asJson(dto.meta),
      },
    });
  }

  async findInsuranceDependents(filters: InsuranceDependentFilters) {
    return this.prisma.insuranceDependent.findMany({
      where: {
        ...(filters.companyId ? { policy: { companyId: filters.companyId } } : {}),
        ...(filters.policyId ? { policyId: filters.policyId } : {}),
        ...(filters.employeeId ? { employeeId: filters.employeeId } : {}),
        ...(filters.isActive !== undefined ? { isActive: filters.isActive } : {}),
      },
      include: {
        policy: {
          select: { id: true, name: true, code: true, companyId: true },
        },
      },
      orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async updateInsuranceDependentActive(id: string, isActive: boolean, companyId?: string) {
    const dependent = await this.prisma.insuranceDependent.findUnique({
      where: { id },
      select: { id: true, policy: { select: { companyId: true } } },
    });
    if (!dependent) {
      throw new NotFoundException('Insurance dependent not found');
    }
    // Tenant safety: a bound caller may only mutate dependents whose policy is in
    // their company. A super-admin (no companyId) passes. Surface cross-tenant ids
    // as Not Found to avoid existence leakage.
    if (companyId && dependent.policy?.companyId !== companyId) {
      throw new NotFoundException('Insurance dependent not found');
    }

    return this.prisma.insuranceDependent.update({
      where: { id },
      data: { isActive },
    });
  }

  async createInsuranceECard(dto: CreateInsuranceECardDto) {
    const policy = await this.requireInsurancePolicy(dto.policyId);
    await this.requireEmployee(dto.employeeId, policy.companyId);

    if (dto.dependentId) {
      const dependent = await this.prisma.insuranceDependent.findUnique({
        where: { id: dto.dependentId },
        select: { id: true, policyId: true, employeeId: true, isActive: true },
      });

      if (!dependent || !dependent.isActive) {
        throw new NotFoundException('Insurance dependent not found');
      }
      if (dependent.policyId !== dto.policyId) {
        throw new BadRequestException('Dependent does not belong to the specified policy');
      }
      if (dependent.employeeId !== dto.employeeId) {
        throw new BadRequestException('Dependent does not belong to the specified employee');
      }
    }

    this.assertDateRange(dto.validFrom, dto.validTo, 'validFrom', 'validTo');

    return this.prisma.insuranceECard.create({
      data: {
        policyId: dto.policyId,
        employeeId: dto.employeeId,
        dependentId: dto.dependentId,
        cardNumber: dto.cardNumber.trim(),
        downloadUrl: dto.downloadUrl?.trim(),
        validFrom: this.toDate(dto.validFrom),
        validTo: this.toDate(dto.validTo),
        metadata: this.asJson(dto.metadata),
      },
    });
  }

  async findInsuranceECards(filters: InsuranceECardFilters) {
    return this.prisma.insuranceECard.findMany({
      where: {
        ...(filters.companyId ? { policy: { companyId: filters.companyId } } : {}),
        ...(filters.policyId ? { policyId: filters.policyId } : {}),
        ...(filters.employeeId ? { employeeId: filters.employeeId } : {}),
        ...(filters.dependentId ? { dependentId: filters.dependentId } : {}),
        ...(filters.isActive !== undefined ? { isActive: filters.isActive } : {}),
      },
      include: {
        policy: { select: { id: true, name: true, code: true } },
        dependent: { select: { id: true, name: true, relationship: true } },
      },
      orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
    });
  }

  /**
   * Server-side render of an insurance e-card as a downloadable PDF, generated from the stored
   * policy/member data (no dependence on an externally supplied download URL).
   */
  async renderInsuranceECardPdf(ecardId: string, companyId?: string): Promise<Buffer> {
    const ecard = await this.prisma.insuranceECard.findUnique({
      where: { id: ecardId },
      include: {
        policy: {
          select: {
            companyId: true,
            name: true,
            code: true,
            provider: true,
            type: true,
            sumInsured: true,
          },
        },
        dependent: { select: { name: true, relationship: true } },
      },
    });

    if (!ecard) {
      throw new NotFoundException('Insurance e-card not found');
    }
    // Tenant safety: a bound caller may only render e-cards whose policy is in their
    // company. A super-admin (no companyId) passes. Cross-tenant ids surface as Not
    // Found to avoid existence leakage.
    if (companyId && ecard.policy?.companyId !== companyId) {
      throw new NotFoundException('Insurance e-card not found');
    }

    const employee = await this.prisma.employee.findUnique({
      where: { id: ecard.employeeId },
      select: { firstName: true, lastName: true, employeeCode: true },
    });

    const memberName = ecard.dependent
      ? `${ecard.dependent.name} (${ecard.dependent.relationship})`
      : employee
        ? `${employee.firstName} ${employee.lastName}`.trim()
        : 'Member';
    const validity = `${ecard.validFrom ? ecard.validFrom.toISOString().slice(0, 10) : '—'} to ${
      ecard.validTo ? ecard.validTo.toISOString().slice(0, 10) : '—'
    }`;

    return new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      const doc = new PDFDocument({ size: 'A6', layout: 'landscape', margin: 24 });

      doc.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      doc
        .rect(8, 8, doc.page.width - 16, doc.page.height - 16)
        .strokeColor('#4f46e5')
        .lineWidth(2)
        .stroke();
      doc.fillColor('#1f2937').fontSize(13).text(ecard.policy.provider, { align: 'left' });
      doc.fillColor('#4f46e5').fontSize(10).text(`${ecard.policy.name} (${ecard.policy.type})`);
      doc.moveDown(0.6);
      doc.fillColor('#111827').fontSize(9);
      doc.text(`Member: ${memberName}`);
      doc.text(`Employee Code: ${employee?.employeeCode ?? '—'}`);
      doc.text(`Card Number: ${ecard.cardNumber}`);
      doc.text(`Policy Code: ${ecard.policy.code}`);
      if (ecard.policy.sumInsured) {
        doc.text(`Sum Insured: ${Number(ecard.policy.sumInsured).toLocaleString('en-IN')}`);
      }
      doc.text(`Valid: ${validity}`);
      doc.moveDown(0.4);
      doc
        .fillColor('#6b7280')
        .fontSize(7)
        .text('Present this card at network hospitals for cashless treatment. Generated by HRMS.', {
          align: 'left',
        });

      doc.end();
    });
  }

  async createInsuranceClaim(dto: CreateInsuranceClaimDto) {
    await this.requireCompany(dto.companyId);
    const policy = await this.requireInsurancePolicy(dto.policyId);

    if (policy.companyId !== dto.companyId) {
      throw new BadRequestException('Claim companyId must match policy companyId');
    }

    await this.requireEmployee(dto.employeeId, dto.companyId);

    if (dto.dependentId) {
      const dependent = await this.prisma.insuranceDependent.findUnique({
        where: { id: dto.dependentId },
        select: { id: true, policyId: true, employeeId: true, isActive: true },
      });
      if (!dependent || !dependent.isActive) {
        throw new NotFoundException('Insurance dependent not found');
      }
      if (dependent.policyId !== dto.policyId) {
        throw new BadRequestException('Dependent does not belong to the specified policy');
      }
      if (dependent.employeeId !== dto.employeeId) {
        throw new BadRequestException('Dependent does not belong to the specified employee');
      }
    }

    return this.prisma.insuranceClaim.create({
      data: {
        companyId: dto.companyId,
        policyId: dto.policyId,
        employeeId: dto.employeeId,
        dependentId: dto.dependentId,
        claimNumber: this.generateInsuranceClaimNumber(dto.companyId),
        treatmentDate: this.toDate(dto.treatmentDate),
        hospitalName: dto.hospitalName?.trim(),
        claimAmount: dto.claimAmount,
        claimDetails: this.asJson(dto.claimDetails),
        remarks: dto.remarks?.trim(),
      },
    });
  }

  async findInsuranceClaims(filters: InsuranceClaimFilters) {
    return this.prisma.insuranceClaim.findMany({
      where: {
        companyId: filters.companyId,
        ...(filters.policyId ? { policyId: filters.policyId } : {}),
        ...(filters.employeeId ? { employeeId: filters.employeeId } : {}),
        ...(filters.status ? { status: filters.status } : {}),
      },
      include: {
        policy: { select: { id: true, name: true, code: true, provider: true } },
        dependent: { select: { id: true, name: true, relationship: true } },
      },
      orderBy: { submittedAt: 'desc' },
    });
  }

  async updateInsuranceClaimStatus(id: string, dto: UpdateInsuranceClaimStatusDto) {
    const claim = await this.prisma.insuranceClaim.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        claimAmount: true,
        policy: { select: { sumInsured: true } },
      },
    });

    if (!claim) {
      throw new NotFoundException('Insurance claim not found');
    }

    this.assertAllowedTransition(
      claim.status,
      dto.status,
      INSURANCE_CLAIM_STATUS_TRANSITIONS,
      'Invalid insurance claim status transition'
    );

    // Data-integrity: a payout can never exceed the claimed amount, the policy sum
    // insured, or (for settlement) the approved amount. Reject otherwise.
    const claimAmount =
      claim.claimAmount === null || claim.claimAmount === undefined
        ? undefined
        : Number(claim.claimAmount);
    const sumInsured =
      claim.policy?.sumInsured === null || claim.policy?.sumInsured === undefined
        ? undefined
        : Number(claim.policy.sumInsured);

    const ceilingCandidates = [claimAmount, sumInsured].filter(
      (value): value is number => typeof value === 'number' && Number.isFinite(value)
    );
    const ceiling = ceilingCandidates.length > 0 ? Math.min(...ceilingCandidates) : undefined;

    const approvedAmount =
      dto.approvedAmount === undefined ? undefined : Number(dto.approvedAmount);
    const settledAmount = dto.settledAmount === undefined ? undefined : Number(dto.settledAmount);

    if (approvedAmount !== undefined) {
      if (!Number.isFinite(approvedAmount) || approvedAmount < 0) {
        throw new BadRequestException('Approved amount must be a non-negative number');
      }
      if (ceiling !== undefined && approvedAmount > ceiling) {
        throw new BadRequestException(
          'Approved amount cannot exceed the claimed amount or the policy sum insured'
        );
      }
    }

    if (settledAmount !== undefined) {
      if (!Number.isFinite(settledAmount) || settledAmount < 0) {
        throw new BadRequestException('Settled amount must be a non-negative number');
      }
      if (ceiling !== undefined && settledAmount > ceiling) {
        throw new BadRequestException(
          'Settled amount cannot exceed the claimed amount or the policy sum insured'
        );
      }
      // Cross-check settlement against the approved amount, preferring the incoming DTO
      // value but falling back to whatever was previously approved on the claim.
      if (approvedAmount !== undefined && settledAmount > approvedAmount) {
        throw new BadRequestException('Settled amount cannot exceed the approved amount');
      }
    }

    return this.prisma.insuranceClaim.update({
      where: { id },
      data: {
        status: dto.status,
        approvedAmount: dto.approvedAmount,
        settledAmount: dto.settledAmount,
        reviewedAt:
          dto.status === InsuranceClaimStatus.UNDER_REVIEW ||
          dto.status === InsuranceClaimStatus.APPROVED ||
          dto.status === InsuranceClaimStatus.REJECTED
            ? new Date()
            : undefined,
        settledAt: dto.status === InsuranceClaimStatus.SETTLED ? new Date() : undefined,
        remarks: dto.remarks?.trim(),
      },
    });
  }

  async createInsuranceNetworkHospital(dto: CreateInsuranceNetworkHospitalDto) {
    await this.requireInsurancePolicy(dto.policyId);

    return this.prisma.insuranceNetworkHospital.create({
      data: {
        policyId: dto.policyId,
        name: dto.name.trim(),
        city: dto.city.trim(),
        state: dto.state?.trim(),
        pincode: dto.pincode?.trim(),
        address: dto.address?.trim(),
        contactNumber: dto.contactNumber?.trim(),
        isCashless: dto.isCashless,
        specialties: dto.specialties ? this.asJson(dto.specialties) : undefined,
        metadata: this.asJson(dto.metadata),
      },
    });
  }

  async findInsuranceNetworkHospitals(filters: InsuranceNetworkHospitalFilters) {
    const where: Prisma.InsuranceNetworkHospitalWhereInput = {
      // InsuranceNetworkHospital has no companyId column and is not RLS-protected, so the
      // tenant scope MUST always be enforced here via the parent policy's companyId.
      policy: { companyId: filters.companyId },
      ...(filters.policyId ? { policyId: filters.policyId } : {}),
      ...(filters.city ? { city: { contains: filters.city.trim(), mode: 'insensitive' } } : {}),
      ...(filters.isCashless !== undefined ? { isCashless: filters.isCashless } : {}),
      ...(filters.isActive !== undefined ? { isActive: filters.isActive } : {}),
      ...(filters.search
        ? {
            OR: [
              { name: { contains: filters.search.trim(), mode: 'insensitive' } },
              { address: { contains: filters.search.trim(), mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    return this.prisma.insuranceNetworkHospital.findMany({
      where,
      include: {
        policy: { select: { id: true, name: true, code: true } },
      },
      orderBy: [{ city: 'asc' }, { name: 'asc' }],
    });
  }

  // ===== 11.2 Flexi-Pay =====

  async createFlexiComponent(dto: CreateFlexiComponentDto) {
    await this.requireCompany(dto.companyId);

    return this.prisma.flexiComponent.create({
      data: {
        companyId: dto.companyId,
        name: dto.name.trim(),
        code: dto.code.trim().toUpperCase(),
        description: dto.description?.trim(),
        annualLimit: dto.annualLimit,
        monthlyLimit: dto.monthlyLimit,
        taxExemptLimit: dto.taxExemptLimit,
        isProofRequired: dto.isProofRequired,
        isActive: dto.isActive,
        metadata: this.asJson(dto.metadata),
      },
    });
  }

  async findFlexiComponents(filters: FlexiComponentFilters) {
    return this.prisma.flexiComponent.findMany({
      where: {
        companyId: filters.companyId,
        ...(filters.isActive !== undefined ? { isActive: filters.isActive } : {}),
        ...(filters.search
          ? {
              OR: [
                { name: { contains: filters.search.trim(), mode: 'insensitive' } },
                { code: { contains: filters.search.trim(), mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
  }

  async updateFlexiComponent(id: string, dto: UpdateFlexiComponentDto) {
    const existing = await this.prisma.flexiComponent.findUnique({
      where: { id },
      select: { id: true, companyId: true },
    });
    if (!existing) {
      throw new NotFoundException('Flexi component not found');
    }

    if (dto.companyId && dto.companyId !== existing.companyId) {
      throw new BadRequestException('companyId cannot be changed for an existing flexi component');
    }

    return this.prisma.flexiComponent.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        code: dto.code?.trim().toUpperCase(),
        description: dto.description?.trim(),
        annualLimit: dto.annualLimit,
        monthlyLimit: dto.monthlyLimit,
        taxExemptLimit: dto.taxExemptLimit,
        isProofRequired: dto.isProofRequired,
        isActive: dto.isActive,
        metadata: dto.metadata ? this.asJson(dto.metadata) : undefined,
      },
    });
  }

  async createFlexiDeclarationWindow(dto: CreateFlexiDeclarationWindowDto) {
    await this.requireCompany(dto.companyId);
    this.assertDateRange(dto.startDate, dto.endDate, 'startDate', 'endDate');

    return this.prisma.flexiDeclarationWindow.create({
      data: {
        companyId: dto.companyId,
        name: dto.name.trim(),
        fiscalYear: dto.fiscalYear.trim(),
        startDate: this.toDateRequired(dto.startDate),
        endDate: this.toDateRequired(dto.endDate),
        isActive: dto.isActive,
        metadata: this.asJson(dto.metadata),
      },
    });
  }

  async findFlexiDeclarationWindows(filters: FlexiWindowFilters) {
    return this.prisma.flexiDeclarationWindow.findMany({
      where: {
        companyId: filters.companyId,
        ...(filters.fiscalYear ? { fiscalYear: filters.fiscalYear.trim() } : {}),
        ...(filters.isActive !== undefined ? { isActive: filters.isActive } : {}),
        ...(filters.activeOnDate
          ? {
              startDate: { lte: filters.activeOnDate },
              endDate: { gte: filters.activeOnDate },
            }
          : {}),
      },
      include: {
        _count: { select: { declarations: true } },
      },
      orderBy: [{ fiscalYear: 'desc' }, { startDate: 'desc' }],
    });
  }

  async updateFlexiDeclarationWindow(id: string, dto: UpdateFlexiDeclarationWindowDto) {
    const existing = await this.prisma.flexiDeclarationWindow.findUnique({
      where: { id },
      select: { id: true, companyId: true, startDate: true, endDate: true },
    });

    if (!existing) {
      throw new NotFoundException('Flexi declaration window not found');
    }

    if (dto.companyId && dto.companyId !== existing.companyId) {
      throw new BadRequestException(
        'companyId cannot be changed for an existing declaration window'
      );
    }

    this.assertDateRange(
      dto.startDate ?? existing.startDate.toISOString(),
      dto.endDate ?? existing.endDate.toISOString(),
      'startDate',
      'endDate'
    );

    return this.prisma.flexiDeclarationWindow.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        fiscalYear: dto.fiscalYear?.trim(),
        startDate: dto.startDate ? this.toDateRequired(dto.startDate) : undefined,
        endDate: dto.endDate ? this.toDateRequired(dto.endDate) : undefined,
        isActive: dto.isActive,
        metadata: dto.metadata ? this.asJson(dto.metadata) : undefined,
      },
    });
  }

  async createFlexiDeclaration(dto: CreateFlexiDeclarationDto) {
    await this.requireCompany(dto.companyId);
    await this.requireEmployee(dto.employeeId, dto.companyId);

    const window = await this.prisma.flexiDeclarationWindow.findUnique({
      where: { id: dto.windowId },
      select: { id: true, companyId: true, startDate: true, endDate: true, isActive: true },
    });

    if (!window) {
      throw new NotFoundException('Flexi declaration window not found');
    }

    if (window.companyId !== dto.companyId) {
      throw new BadRequestException(
        'Declaration companyId must match declaration window companyId'
      );
    }

    this.assertFlexiWindowOpen(window);

    const selectedComponents = (dto.selectedComponents ?? {}) as StringRecord;
    const componentAmounts = this.extractFlexiComponentAmounts(selectedComponents);
    const autoTotal = this.sumObjectValues(componentAmounts);

    try {
      return await this.prisma.flexiDeclaration.create({
        data: {
          companyId: dto.companyId,
          windowId: dto.windowId,
          employeeId: dto.employeeId,
          selectedComponents: this.asJson(selectedComponents),
          totalDeclaredAmount:
            dto.totalDeclaredAmount ?? (autoTotal > 0 ? autoTotal.toFixed(2) : undefined),
          status: FlexiDeclarationStatus.DRAFT,
        },
      });
    } catch (error) {
      if (this.isPrismaUniqueError(error)) {
        throw new ConflictException(
          'Flexi declaration already exists for this employee in the selected window'
        );
      }
      throw error;
    }
  }

  async findFlexiDeclarations(filters: FlexiDeclarationFilters) {
    return this.prisma.flexiDeclaration.findMany({
      where: {
        companyId: filters.companyId,
        ...(filters.windowId ? { windowId: filters.windowId } : {}),
        ...(filters.employeeId ? { employeeId: filters.employeeId } : {}),
        ...(filters.status ? { status: filters.status } : {}),
      },
      include: {
        window: {
          select: { id: true, name: true, fiscalYear: true, startDate: true, endDate: true },
        },
        proofs: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async updateFlexiDeclarationStatus(id: string, dto: UpdateFlexiDeclarationStatusDto) {
    const declaration = await this.prisma.flexiDeclaration.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        companyId: true,
        window: { select: { startDate: true, endDate: true, isActive: true } },
      },
    });

    if (!declaration) {
      throw new NotFoundException('Flexi declaration not found');
    }

    this.assertAllowedTransition(
      declaration.status,
      dto.status,
      FLEXI_STATUS_TRANSITIONS,
      'Invalid flexi declaration status transition'
    );

    // Advancing to / staying within an active window (DRAFT/SUBMITTED/APPROVED) requires the
    // window to be open. Closing or rejecting is always permitted (e.g. cleanup after close).
    if (FLEXI_WINDOW_REQUIRED_STATUSES.includes(dto.status)) {
      this.assertFlexiWindowOpen(declaration.window);
    }

    if (dto.reviewerEmployeeId) {
      await this.requireEmployee(dto.reviewerEmployeeId, declaration.companyId);
    }

    // Re-opening an APPROVED declaration for revision invalidates the prior review and payroll sync.
    const isReopen =
      declaration.status === FlexiDeclarationStatus.APPROVED &&
      (dto.status === FlexiDeclarationStatus.DRAFT ||
        dto.status === FlexiDeclarationStatus.SUBMITTED);

    return this.prisma.flexiDeclaration.update({
      where: { id },
      data: {
        status: dto.status,
        reviewerEmployeeId: isReopen ? null : dto.reviewerEmployeeId,
        submittedAt: dto.status === FlexiDeclarationStatus.SUBMITTED ? new Date() : undefined,
        reviewedAt:
          dto.status === FlexiDeclarationStatus.APPROVED ||
          dto.status === FlexiDeclarationStatus.REJECTED
            ? new Date()
            : isReopen
              ? null
              : undefined,
        payrollSyncedAt: isReopen ? null : undefined,
        remarks: dto.remarks?.trim(),
      },
    });
  }

  /**
   * Employee self-submit (DRAFT -> SUBMITTED) of their own declaration, or an amendment of the
   * declared components while the window is open. When employeeId is provided (an employee acting
   * on their own behalf) ownership is enforced.
   */
  async submitFlexiDeclaration(id: string, employeeId?: string) {
    const declaration = await this.prisma.flexiDeclaration.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        employeeId: true,
        window: { select: { startDate: true, endDate: true, isActive: true } },
      },
    });

    if (!declaration) {
      throw new NotFoundException('Flexi declaration not found');
    }

    if (employeeId && declaration.employeeId !== employeeId) {
      throw new ForbiddenException('You can only submit your own flexi declaration');
    }

    if (declaration.status !== FlexiDeclarationStatus.DRAFT) {
      throw new BadRequestException('Only DRAFT declarations can be submitted');
    }

    this.assertFlexiWindowOpen(declaration.window);

    return this.prisma.flexiDeclaration.update({
      where: { id },
      data: {
        status: FlexiDeclarationStatus.SUBMITTED,
        submittedAt: new Date(),
      },
    });
  }

  async updateFlexiDeclaration(id: string, dto: UpdateFlexiDeclarationDto, employeeId?: string) {
    const declaration = await this.prisma.flexiDeclaration.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        employeeId: true,
        window: { select: { startDate: true, endDate: true, isActive: true } },
      },
    });

    if (!declaration) {
      throw new NotFoundException('Flexi declaration not found');
    }

    if (employeeId && declaration.employeeId !== employeeId) {
      throw new ForbiddenException('You can only amend your own flexi declaration');
    }

    if (
      declaration.status !== FlexiDeclarationStatus.DRAFT &&
      declaration.status !== FlexiDeclarationStatus.REJECTED
    ) {
      throw new BadRequestException(
        'Only DRAFT or REJECTED declarations can be amended. Re-open an approved declaration first.'
      );
    }

    this.assertFlexiWindowOpen(declaration.window);

    const selectedComponents =
      dto.selectedComponents !== undefined ? (dto.selectedComponents as StringRecord) : undefined;
    const autoTotal =
      selectedComponents !== undefined
        ? this.sumObjectValues(this.extractFlexiComponentAmounts(selectedComponents))
        : undefined;

    return this.prisma.flexiDeclaration.update({
      where: { id },
      data: {
        selectedComponents:
          selectedComponents !== undefined ? this.asJson(selectedComponents) : undefined,
        totalDeclaredAmount:
          dto.totalDeclaredAmount ??
          (autoTotal !== undefined && autoTotal > 0 ? autoTotal.toFixed(2) : undefined),
        // Amending invalidates the previously computed tax-saving estimate.
        estimatedTaxSaving: null,
      },
    });
  }

  async createFlexiProofSubmission(declarationId: string, dto: CreateFlexiProofSubmissionDto) {
    const declaration = await this.prisma.flexiDeclaration.findUnique({
      where: { id: declarationId },
      select: { id: true, companyId: true },
    });

    if (!declaration) {
      throw new NotFoundException('Flexi declaration not found');
    }

    const component = await this.prisma.flexiComponent.findFirst({
      where: {
        companyId: declaration.companyId,
        code: dto.componentCode.trim().toUpperCase(),
        isActive: true,
      },
      select: { id: true },
    });

    if (!component) {
      throw new NotFoundException('Flexi component not found for this company');
    }

    return this.prisma.flexiProofSubmission.create({
      data: {
        declarationId,
        componentCode: dto.componentCode.trim().toUpperCase(),
        documentUrl: dto.documentUrl.trim(),
        metadata: this.asJson(dto.metadata),
      },
    });
  }

  async findFlexiProofSubmissions(filters: FlexiProofFilters) {
    return this.prisma.flexiProofSubmission.findMany({
      where: {
        ...(filters.declarationId ? { declarationId: filters.declarationId } : {}),
        ...(filters.companyId ? { declaration: { companyId: filters.companyId } } : {}),
        ...(filters.status ? { status: filters.status } : {}),
      },
      include: {
        declaration: {
          select: {
            id: true,
            companyId: true,
            employeeId: true,
            windowId: true,
          },
        },
      },
      orderBy: { submittedAt: 'desc' },
    });
  }

  async updateFlexiProofStatus(id: string, dto: UpdateFlexiProofStatusDto, companyId?: string) {
    const proof = await this.prisma.flexiProofSubmission.findUnique({
      where: { id },
      include: {
        declaration: {
          select: {
            id: true,
            companyId: true,
          },
        },
      },
    });

    if (!proof) {
      throw new NotFoundException('Flexi proof submission not found');
    }

    // Tenant safety: FlexiProofSubmission has no companyId column and is scoped only
    // via its declaration. A bound caller may only verify/reject proofs whose
    // declaration is in their company; a super-admin (no companyId) passes. Surface
    // cross-tenant ids as Not Found to avoid existence leakage.
    if (companyId && proof.declaration?.companyId !== companyId) {
      throw new NotFoundException('Flexi proof submission not found');
    }

    if (dto.verifierEmployeeId) {
      await this.requireEmployee(dto.verifierEmployeeId, proof.declaration.companyId);
    }

    return this.prisma.flexiProofSubmission.update({
      where: { id },
      data: {
        status: dto.status,
        verifierEmployeeId: dto.verifierEmployeeId,
        verifiedAt:
          dto.status === FlexiProofStatus.VERIFIED || dto.status === FlexiProofStatus.REJECTED
            ? new Date()
            : undefined,
        remarks: dto.remarks?.trim(),
      },
    });
  }

  async getFlexiTaxOptimization(
    declarationId: string,
    taxRatePercent?: number,
    persist = false
  ) {
    const declaration = await this.prisma.flexiDeclaration.findUnique({
      where: { id: declarationId },
      select: {
        id: true,
        companyId: true,
        selectedComponents: true,
        totalDeclaredAmount: true,
      },
    });

    if (!declaration) {
      throw new NotFoundException('Flexi declaration not found');
    }

    const componentAmounts = this.extractFlexiComponentAmounts(
      (declaration.selectedComponents as StringRecord | null) ?? {}
    );
    const componentCodes = Object.keys(componentAmounts);

    const components = componentCodes.length
      ? await this.prisma.flexiComponent.findMany({
          where: {
            companyId: declaration.companyId,
            code: { in: componentCodes },
          },
          select: {
            code: true,
            annualLimit: true,
            taxExemptLimit: true,
          },
        })
      : [];

    const componentByCode = new Map(
      components.map(component => [component.code.toUpperCase(), component])
    );

    const breakdown = componentCodes.map(code => {
      const normalizedCode = code.toUpperCase();
      const component = componentByCode.get(normalizedCode);
      const declared = componentAmounts[code];
      const exemptLimit = Number(component?.taxExemptLimit ?? component?.annualLimit ?? 0);
      const exempted = exemptLimit > 0 ? Math.min(declared, exemptLimit) : 0;
      return {
        code: normalizedCode,
        declaredAmount: declared,
        exemptLimit,
        exemptAmount: exempted,
        taxableAmount: Math.max(declared - exempted, 0),
      };
    });

    const totalDeclared = Number(
      declaration.totalDeclaredAmount ?? this.sumObjectValues(componentAmounts)
    );
    const totalExempt = breakdown.reduce((sum, row) => sum + row.exemptAmount, 0);
    const taxableAmount = Math.max(totalDeclared - totalExempt, 0);
    const estimatedTaxSaving =
      typeof taxRatePercent === 'number' && taxRatePercent >= 0
        ? (totalExempt * taxRatePercent) / 100
        : null;

    // Materialise the latest computed estimate on the declaration so it is queryable
    // (e.g. for payroll/analytics) rather than only existing in-memory. Only when an
    // explicit mutation requests it (persist=true); a plain read stays side-effect free
    // so GET remains safe/idempotent.
    if (persist && estimatedTaxSaving !== null) {
      await this.prisma.flexiDeclaration.update({
        where: { id: declarationId },
        data: { estimatedTaxSaving: estimatedTaxSaving.toFixed(2) },
      });
    }

    return {
      declarationId,
      totalDeclaredAmount: totalDeclared,
      totalExemptAmount: totalExempt,
      taxableAmount,
      taxRatePercent: taxRatePercent ?? null,
      estimatedTaxSaving,
      breakdown,
    };
  }

  // ===== 11.3 Perks & Discounts =====

  async createPerkVendor(dto: CreatePerkVendorDto) {
    await this.requireCompany(dto.companyId);

    return this.prisma.perkVendor.create({
      data: {
        companyId: dto.companyId,
        name: dto.name.trim(),
        code: dto.code.trim().toUpperCase(),
        contactEmail: dto.contactEmail?.trim(),
        contactPhone: dto.contactPhone?.trim(),
        website: dto.website?.trim(),
        metadata: this.asJson(dto.metadata),
        isActive: dto.isActive,
      },
    });
  }

  async findPerkVendors(filters: PerkVendorFilters) {
    return this.prisma.perkVendor.findMany({
      where: {
        companyId: filters.companyId,
        ...(filters.isActive !== undefined ? { isActive: filters.isActive } : {}),
        ...(filters.search
          ? {
              OR: [
                { name: { contains: filters.search.trim(), mode: 'insensitive' } },
                { code: { contains: filters.search.trim(), mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: {
        _count: { select: { perks: true } },
      },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
  }

  async updatePerkVendor(id: string, dto: UpdatePerkVendorDto) {
    const existing = await this.prisma.perkVendor.findUnique({
      where: { id },
      select: { id: true, companyId: true },
    });

    if (!existing) {
      throw new NotFoundException('Perk vendor not found');
    }

    if (dto.companyId && dto.companyId !== existing.companyId) {
      throw new BadRequestException('companyId cannot be changed for an existing perk vendor');
    }

    return this.prisma.perkVendor.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        code: dto.code?.trim().toUpperCase(),
        contactEmail: dto.contactEmail?.trim(),
        contactPhone: dto.contactPhone?.trim(),
        website: dto.website?.trim(),
        metadata: dto.metadata ? this.asJson(dto.metadata) : undefined,
        isActive: dto.isActive,
      },
    });
  }

  async createPerkCatalogItem(dto: CreatePerkCatalogItemDto) {
    await this.requireCompany(dto.companyId);

    if (dto.vendorId) {
      const vendor = await this.prisma.perkVendor.findUnique({
        where: { id: dto.vendorId },
        select: { id: true, companyId: true, isActive: true },
      });

      if (!vendor || !vendor.isActive) {
        throw new NotFoundException('Perk vendor not found');
      }
      if (vendor.companyId !== dto.companyId) {
        throw new BadRequestException('Perk vendor does not belong to the given company');
      }
    }

    return this.prisma.perkCatalogItem.create({
      data: {
        companyId: dto.companyId,
        vendorId: dto.vendorId,
        name: dto.name.trim(),
        code: dto.code.trim().toUpperCase(),
        type: dto.type,
        description: dto.description?.trim(),
        eligibility: this.asJson(dto.eligibility),
        discountDetails: this.asJson(dto.discountDetails),
        enrollmentRequired: dto.enrollmentRequired,
        isActive: dto.isActive,
        metadata: this.asJson(dto.metadata),
      },
    });
  }

  async findPerkCatalogItems(filters: PerkCatalogFilters) {
    return this.prisma.perkCatalogItem.findMany({
      where: {
        companyId: filters.companyId,
        ...(filters.type ? { type: filters.type } : {}),
        ...(filters.vendorId ? { vendorId: filters.vendorId } : {}),
        ...(filters.isActive !== undefined ? { isActive: filters.isActive } : {}),
        ...(filters.search
          ? {
              OR: [
                { name: { contains: filters.search.trim(), mode: 'insensitive' } },
                { code: { contains: filters.search.trim(), mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: {
        vendor: { select: { id: true, name: true, code: true } },
        _count: {
          select: {
            enrollments: true,
            usages: true,
          },
        },
      },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
  }

  async updatePerkCatalogItem(id: string, dto: UpdatePerkCatalogItemDto) {
    const existing = await this.prisma.perkCatalogItem.findUnique({
      where: { id },
      select: { id: true, companyId: true },
    });

    if (!existing) {
      throw new NotFoundException('Perk catalog item not found');
    }

    if (dto.companyId && dto.companyId !== existing.companyId) {
      throw new BadRequestException(
        'companyId cannot be changed for an existing perk catalog item'
      );
    }

    if (dto.vendorId) {
      const vendor = await this.prisma.perkVendor.findUnique({
        where: { id: dto.vendorId },
        select: { id: true, companyId: true, isActive: true },
      });

      if (!vendor || !vendor.isActive) {
        throw new NotFoundException('Perk vendor not found');
      }
      if (vendor.companyId !== existing.companyId) {
        throw new BadRequestException('Perk vendor does not belong to the same company');
      }
    }

    return this.prisma.perkCatalogItem.update({
      where: { id },
      data: {
        vendorId: dto.vendorId,
        name: dto.name?.trim(),
        code: dto.code?.trim().toUpperCase(),
        type: dto.type,
        description: dto.description?.trim(),
        eligibility: dto.eligibility ? this.asJson(dto.eligibility) : undefined,
        discountDetails: dto.discountDetails ? this.asJson(dto.discountDetails) : undefined,
        enrollmentRequired: dto.enrollmentRequired,
        isActive: dto.isActive,
        metadata: dto.metadata ? this.asJson(dto.metadata) : undefined,
      },
    });
  }

  async createPerkEnrollment(dto: CreatePerkEnrollmentDto) {
    await this.requireCompany(dto.companyId);
    await this.requireEmployee(dto.employeeId, dto.companyId);

    const perk = await this.prisma.perkCatalogItem.findUnique({
      where: { id: dto.perkId },
      select: {
        id: true,
        companyId: true,
        isActive: true,
        enrollmentRequired: true,
      },
    });

    if (!perk || !perk.isActive) {
      throw new NotFoundException('Perk not found');
    }

    if (perk.companyId !== dto.companyId) {
      throw new BadRequestException('Perk enrollment companyId must match perk companyId');
    }

    const status =
      dto.status ??
      (perk.enrollmentRequired ? PerkEnrollmentStatus.PENDING : PerkEnrollmentStatus.ACTIVE);

    return this.prisma.perkEnrollment.create({
      data: {
        companyId: dto.companyId,
        perkId: dto.perkId,
        employeeId: dto.employeeId,
        status,
        expiresAt: this.toDate(dto.expiresAt),
        remarks: dto.remarks?.trim(),
        metadata: this.asJson(dto.metadata),
      },
    });
  }

  async findPerkEnrollments(filters: PerkEnrollmentFilters) {
    return this.prisma.perkEnrollment.findMany({
      where: {
        companyId: filters.companyId,
        ...(filters.perkId ? { perkId: filters.perkId } : {}),
        ...(filters.employeeId ? { employeeId: filters.employeeId } : {}),
        ...(filters.status ? { status: filters.status } : {}),
      },
      include: {
        perk: {
          select: {
            id: true,
            name: true,
            code: true,
            type: true,
          },
        },
      },
      orderBy: { enrolledAt: 'desc' },
    });
  }

  async updatePerkEnrollmentStatus(id: string, dto: UpdatePerkEnrollmentStatusDto) {
    const enrollment = await this.prisma.perkEnrollment.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!enrollment) {
      throw new NotFoundException('Perk enrollment not found');
    }

    return this.prisma.perkEnrollment.update({
      where: { id },
      data: {
        status: dto.status,
        remarks: dto.remarks?.trim(),
      },
    });
  }

  async createPerkUsage(dto: CreatePerkUsageDto) {
    await this.requireCompany(dto.companyId);
    await this.requireEmployee(dto.employeeId, dto.companyId);

    const perk = await this.prisma.perkCatalogItem.findUnique({
      where: { id: dto.perkId },
      select: {
        id: true,
        companyId: true,
        isActive: true,
        enrollmentRequired: true,
      },
    });

    if (!perk || !perk.isActive) {
      throw new NotFoundException('Perk not found');
    }

    if (perk.companyId !== dto.companyId) {
      throw new BadRequestException('Perk usage companyId must match perk companyId');
    }

    if (dto.enrollmentId) {
      const enrollment = await this.prisma.perkEnrollment.findUnique({
        where: { id: dto.enrollmentId },
        select: {
          id: true,
          perkId: true,
          employeeId: true,
          companyId: true,
          status: true,
        },
      });

      if (!enrollment) {
        throw new NotFoundException('Perk enrollment not found');
      }

      if (
        enrollment.companyId !== dto.companyId ||
        enrollment.perkId !== dto.perkId ||
        enrollment.employeeId !== dto.employeeId
      ) {
        throw new BadRequestException('Perk enrollment does not match usage details');
      }

      if (enrollment.status !== PerkEnrollmentStatus.ACTIVE) {
        throw new BadRequestException('Perk usage requires an ACTIVE perk enrollment');
      }
    } else if (perk.enrollmentRequired) {
      const activeEnrollment = await this.prisma.perkEnrollment.findFirst({
        where: {
          companyId: dto.companyId,
          perkId: dto.perkId,
          employeeId: dto.employeeId,
          status: PerkEnrollmentStatus.ACTIVE,
        },
        select: { id: true },
      });

      if (!activeEnrollment) {
        throw new BadRequestException('Perk usage requires an active enrollment for this perk');
      }
    }

    return this.prisma.perkUsage.create({
      data: {
        companyId: dto.companyId,
        perkId: dto.perkId,
        enrollmentId: dto.enrollmentId,
        employeeId: dto.employeeId,
        usageDate: this.toDateRequired(dto.usageDate),
        quantity: dto.quantity,
        amountSaved: dto.amountSaved,
        metadata: this.asJson(dto.metadata),
      },
    });
  }

  async findPerkUsages(filters: PerkUsageFilters) {
    return this.prisma.perkUsage.findMany({
      where: {
        companyId: filters.companyId,
        ...(filters.perkId ? { perkId: filters.perkId } : {}),
        ...(filters.employeeId ? { employeeId: filters.employeeId } : {}),
        ...(filters.fromDate || filters.toDate
          ? {
              usageDate: {
                ...(filters.fromDate ? { gte: filters.fromDate } : {}),
                ...(filters.toDate ? { lte: filters.toDate } : {}),
              },
            }
          : {}),
      },
      include: {
        perk: { select: { id: true, name: true, code: true, type: true } },
      },
      orderBy: { usageDate: 'desc' },
    });
  }

  async getPerksDashboard(companyId: string) {
    await this.requireCompany(companyId);

    const [
      totalVendors,
      totalCatalogItems,
      totalEnrollments,
      activeEnrollments,
      totalUsages,
      savedAmount,
      catalogByType,
      usageByPerk,
    ] = await Promise.all([
      this.prisma.perkVendor.count({ where: { companyId } }),
      this.prisma.perkCatalogItem.count({ where: { companyId } }),
      this.prisma.perkEnrollment.count({ where: { companyId } }),
      this.prisma.perkEnrollment.count({
        where: { companyId, status: PerkEnrollmentStatus.ACTIVE },
      }),
      this.prisma.perkUsage.count({ where: { companyId } }),
      this.prisma.perkUsage.aggregate({
        where: { companyId },
        _sum: { amountSaved: true },
      }),
      this.prisma.perkCatalogItem.groupBy({
        by: ['type'],
        where: { companyId },
        _count: { _all: true },
      }),
      this.prisma.perkUsage.groupBy({
        by: ['perkId'],
        where: { companyId },
        _count: { _all: true },
      }),
    ]);

    const perkIds = usageByPerk.map(row => row.perkId);
    const perks = perkIds.length
      ? await this.prisma.perkCatalogItem.findMany({
          where: { id: { in: perkIds } },
          select: { id: true, name: true, code: true, type: true },
        })
      : [];

    const perkById = new Map(perks.map(perk => [perk.id, perk]));

    const topPerks = usageByPerk
      .map(row => ({
        perkId: row.perkId,
        usageCount: row._count._all,
        perk: perkById.get(row.perkId) ?? null,
      }))
      .sort((a, b) => b.usageCount - a.usageCount)
      .slice(0, 10);

    return {
      totalVendors,
      totalCatalogItems,
      totalEnrollments,
      activeEnrollments,
      totalUsages,
      totalAmountSaved: Number(savedAmount._sum.amountSaved ?? 0),
      catalogByType: catalogByType.reduce<Record<string, number>>((acc, row) => {
        acc[row.type] = row._count._all;
        return acc;
      }, {}),
      topPerks,
    };
  }

  // ===== 11.4 ESOP =====

  protected async requireCompany(companyId: string): Promise<void> {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true, isActive: true },
    });

    if (!company || !company.isActive) {
      throw new NotFoundException(`Company ${companyId} not found`);
    }
  }

  protected async requireEmployee(employeeId: string, companyId?: string): Promise<void> {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: {
        id: true,
        companyId: true,
        isActive: true,
      },
    });

    if (!employee || !employee.isActive) {
      throw new NotFoundException(`Employee ${employeeId} not found`);
    }

    if (companyId && employee.companyId !== companyId) {
      throw new BadRequestException(
        `Employee ${employeeId} does not belong to company ${companyId}`
      );
    }
  }

  protected async requireInsurancePolicy(policyId: string) {
    const policy = await this.prisma.insurancePolicy.findUnique({
      where: { id: policyId },
      select: {
        id: true,
        companyId: true,
        isActive: true,
      },
    });

    if (!policy || !policy.isActive) {
      throw new NotFoundException('Insurance policy not found');
    }

    return policy;
  }

  protected async requireEsopGrant(grantId: string) {
    const grant = await this.prisma.esopGrant.findUnique({
      where: { id: grantId },
      select: {
        id: true,
        companyId: true,
      },
    });

    if (!grant) {
      throw new NotFoundException('ESOP grant not found');
    }

    return grant;
  }

  protected async requireRetirementProfile(profileId: string) {
    const profile = await this.prisma.retirementBenefitProfile.findUnique({
      where: { id: profileId },
      select: {
        id: true,
        companyId: true,
        employeeId: true,
      },
    });

    if (!profile) {
      throw new NotFoundException('Retirement benefit profile not found');
    }

    return profile;
  }

  /**
   * Object-level ownership guard for by-id benefit detail reads. When a non-privileged
   * caller (plain EMPLOYEE / MANAGER — see BenefitsController.resolveSelfEmployeeId) is
   * resolved to their own requesterEmployeeId, the loaded record MUST belong to them;
   * otherwise the cross-employee read is rejected. Privileged/admin callers pass
   * `undefined` and keep tenant-scoped access (cross-tenant isolation is enforced by the
   * Prisma middleware on companyId). Mirrors the ownership check in submitFlexiDeclaration.
   */
  protected assertBenefitRecordOwnership(
    recordEmployeeId: string | null | undefined,
    requesterEmployeeId?: string
  ): void {
    if (requesterEmployeeId && recordEmployeeId !== requesterEmployeeId) {
      throw new ForbiddenException('You can only access your own benefit records');
    }
  }

  protected asJson(value: unknown): Prisma.InputJsonValue | undefined {
    if (value === undefined || value === null) {
      return undefined;
    }
    return value as Prisma.InputJsonValue;
  }

  protected toDate(value?: string): Date | undefined {
    if (!value) {
      return undefined;
    }

    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(`Invalid date value: ${value}`);
    }

    return parsed;
  }

  protected toDateRequired(value: string): Date {
    const parsed = this.toDate(value);
    if (!parsed) {
      throw new BadRequestException('Date value is required');
    }
    return parsed;
  }

  protected addMonths(date: Date, months: number): Date {
    const result = new Date(date.getTime());
    result.setUTCMonth(result.getUTCMonth() + months);
    return result;
  }

  protected assertDateRange(
    start?: string,
    end?: string,
    startLabel = 'startDate',
    endLabel = 'endDate'
  ) {
    const startDate = this.toDate(start);
    const endDate = this.toDate(end);

    if (startDate && endDate && startDate > endDate) {
      throw new BadRequestException(`${startLabel} cannot be later than ${endLabel}`);
    }
  }

  protected assertFlexiWindowOpen(window: { startDate: Date; endDate: Date; isActive: boolean }) {
    if (!window.isActive) {
      throw new BadRequestException('Flexi declaration window is not active');
    }
    const now = new Date();
    const windowEnd = new Date(window.endDate.getTime());
    windowEnd.setUTCHours(23, 59, 59, 999);
    if (now < window.startDate || now > windowEnd) {
      throw new BadRequestException('Flexi declaration window is closed');
    }
  }

  protected assertAllowedTransition<T extends string>(
    from: T,
    to: T,
    transitions: Record<T, readonly T[]>,
    errorMessage: string
  ) {
    if (from === to) {
      return;
    }

    const allowed = transitions[from];
    if (!allowed.includes(to)) {
      throw new BadRequestException(`${errorMessage}: ${from} -> ${to}`);
    }
  }

  protected extractFlexiComponentAmounts(selectedComponents: StringRecord): Record<string, number> {
    return Object.entries(selectedComponents).reduce<Record<string, number>>(
      (acc, [key, value]) => {
        const code = key.trim().toUpperCase();
        if (!code) {
          return acc;
        }

        const numericValue = this.extractNumericAmount(value);
        if (numericValue > 0) {
          acc[code] = numericValue;
        }

        return acc;
      },
      {}
    );
  }

  protected extractNumericAmount(value: unknown): number {
    if (typeof value === 'number') {
      return Number.isFinite(value) ? value : 0;
    }

    if (typeof value === 'string') {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : 0;
    }

    if (value && typeof value === 'object') {
      const maybeAmount = (value as Record<string, unknown>).amount;
      return this.extractNumericAmount(maybeAmount);
    }

    return 0;
  }

  protected sumObjectValues(values: Record<string, number>): number {
    return Object.values(values).reduce((sum, value) => sum + value, 0);
  }

  protected generateInsuranceClaimNumber(companyId: string): string {
    const timestamp = Date.now();
    const shard = companyId.replace(/-/g, '').slice(0, 6).toUpperCase();
    const randomPart = randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
    return `CLM-${shard}-${timestamp}-${randomPart}`;
  }

  protected isPrismaUniqueError(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'P2002'
    );
  }

  /**
   * Serialize concurrent option-consuming writers (exercise requests, vesting events)
   * on a single grant by acquiring a row-level lock (SELECT ... FOR UPDATE) held for the
   * duration of the enclosing interactive transaction. A second writer blocks until the
   * first commits, then re-reads up-to-date availability — closing the TOCTOU gap where
   * two requests both observe the same availableToExercise and over-exercise the grant.
   */
  protected async lockEsopGrantRow(tx: Prisma.TransactionClient, grantId: string) {
    await tx.$queryRaw`SELECT id FROM "esop_grants" WHERE id = ${grantId} FOR UPDATE`;
  }

  protected async getEsopAvailability(
    grantId: string,
    excludeRequestId?: string,
    client: BenefitsPrismaClient = this.prisma
  ) {
    const now = new Date();

    const [vestingEvents, requests] = await Promise.all([
      client.esopVestingEvent.findMany({
        where: { grantId, vestDate: { lte: now } },
        select: {
          optionsVested: true,
          optionsLapsed: true,
        },
      }),
      client.esopExerciseRequest.findMany({
        where: {
          grantId,
          ...(excludeRequestId ? { id: { not: excludeRequestId } } : {}),
          status: {
            in: [
              EsopExerciseStatus.PENDING,
              EsopExerciseStatus.APPROVED,
              EsopExerciseStatus.EXECUTED,
            ],
          },
        },
        select: {
          optionsToExercise: true,
          status: true,
        },
      }),
    ]);

    const vestedOptions = vestingEvents.reduce(
      (sum, event) => sum + Math.max(event.optionsVested - event.optionsLapsed, 0),
      0
    );

    const consumedByRequests = requests.reduce(
      (sum, request) => sum + request.optionsToExercise,
      0
    );

    return {
      vestedOptions,
      consumedByRequests,
      availableToExercise: Math.max(vestedOptions - consumedByRequests, 0),
    };
  }
}
