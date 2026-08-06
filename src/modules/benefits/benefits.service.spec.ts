import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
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
  RetirementContributionType,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { BenefitsService } from './benefits.service';

describe('BenefitsService', () => {
  let service: BenefitsService;
  const prismaMock = {
    company: {
      findUnique: jest.fn(),
    },
    benefitPlan: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    benefitEnrollment: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
      groupBy: jest.fn(),
    },
    insurancePolicy: {
      count: jest.fn(),
    },
    insuranceClaim: {
      count: jest.fn(),
    },
    flexiComponent: {
      count: jest.fn(),
    },
    flexiDeclaration: {
      count: jest.fn(),
    },
    perkCatalogItem: {
      count: jest.fn(),
    },
    perkEnrollment: {
      count: jest.fn(),
    },
    esopGrant: {
      count: jest.fn(),
    },
    esopExerciseRequest: {
      count: jest.fn(),
    },
    retirementBenefitProfile: {
      count: jest.fn(),
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BenefitsService,
        {
          provide: PrismaService,
          useValue: prismaMock,
        },
      ],
    }).compile();

    service = module.get<BenefitsService>(BenefitsService);
    jest.clearAllMocks();
    prismaMock.company.findUnique.mockResolvedValue({ id: 'company-1', isActive: true });
  });

  it('findPlans should query prisma with company filter', async () => {
    prismaMock.benefitPlan.findMany.mockResolvedValue([]);

    const result = await service.findPlans({ companyId: 'company-1' });

    expect(result).toEqual([]);
    expect(prismaMock.benefitPlan.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: 'company-1' }),
      })
    );
  });

  it('getMetadata should expose schema-backed option sets', () => {
    expect(service.getMetadata()).toEqual({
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
    });
  });

  it('findPlanById should throw NotFoundException when plan is missing', async () => {
    prismaMock.benefitPlan.findUnique.mockResolvedValue(null);

    await expect(service.findPlanById('plan-1')).rejects.toThrow(NotFoundException);
  });

  it('updateEnrollmentStatus should update existing enrollment', async () => {
    prismaMock.benefitEnrollment.findUnique.mockResolvedValue({ id: 'enrollment-1' });
    prismaMock.benefitEnrollment.update.mockResolvedValue({
      id: 'enrollment-1',
      status: 'ENROLLED',
    });

    const result = await service.updateEnrollmentStatus('enrollment-1', {
      status: 'ENROLLED',
    });

    expect(result.status).toBe('ENROLLED');
    expect(prismaMock.benefitEnrollment.update).toHaveBeenCalled();
  });

  it('getDashboard should return aggregated totals', async () => {
    prismaMock.benefitPlan.count.mockResolvedValue(2);
    prismaMock.benefitEnrollment.count.mockResolvedValue(4);
    prismaMock.benefitEnrollment.groupBy.mockResolvedValue([
      { status: 'PENDING', _count: { _all: 3 } },
      { status: 'ENROLLED', _count: { _all: 1 } },
    ]);
    prismaMock.insurancePolicy.count.mockResolvedValue(1);
    prismaMock.insuranceClaim.count.mockResolvedValue(1);
    prismaMock.flexiComponent.count.mockResolvedValue(2);
    prismaMock.flexiDeclaration.count.mockResolvedValue(3);
    prismaMock.perkCatalogItem.count.mockResolvedValue(4);
    prismaMock.perkEnrollment.count.mockResolvedValue(5);
    prismaMock.esopGrant.count.mockResolvedValue(6);
    prismaMock.esopExerciseRequest.count.mockResolvedValue(7);
    prismaMock.retirementBenefitProfile.count.mockResolvedValue(8);

    const result = await service.getDashboard('company-1');

    expect(result).toEqual({
      totalPlans: 2,
      totalEnrollments: 4,
      byStatus: {
        PENDING: 3,
        ENROLLED: 1,
      },
      insurance: {
        totalPolicies: 1,
        pendingClaims: 1,
      },
      flexi: {
        totalComponents: 2,
        totalDeclarations: 3,
      },
      perks: {
        totalCatalogItems: 4,
        totalEnrollments: 5,
      },
      esop: {
        totalGrants: 6,
        pendingRequests: 7,
      },
      retirement: {
        totalProfiles: 8,
      },
    });
  });
});
