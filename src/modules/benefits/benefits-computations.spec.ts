import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { EsopExerciseStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { STATUTORY_GRATUITY_CAP } from '../../common/utils/statutory-benefits.constants';
import { BenefitsService } from './benefits.service';

/**
 * Focused unit coverage for the money-bearing / invariant logic of Module 11 that previously
 * had no assertions: gratuity (incl. statutory cap), ESOP statement/tax (incl. capital gains),
 * PF summary (incl. interest accrual), flexi tax-optimization, vesting-schedule generation,
 * and the insurance-claim / flexi-window state machines and ownership guards.
 */
describe('BenefitsService computations & invariants', () => {
  let service: BenefitsService;

  const prismaMock = {
    company: { findUnique: jest.fn() },
    employee: { findUnique: jest.fn() },
    retirementBenefitProfile: { findUnique: jest.fn(), update: jest.fn() },
    retirementContribution: { groupBy: jest.fn(), findMany: jest.fn() },
    esopGrant: { findUnique: jest.fn() },
    esopVestingEvent: {
      aggregate: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
      createMany: jest.fn(),
      findMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    esopExerciseRequest: { count: jest.fn() },
    flexiDeclaration: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    flexiComponent: { findMany: jest.fn(), findFirst: jest.fn() },
    flexiDeclarationWindow: { findUnique: jest.fn() },
    insuranceClaim: { findUnique: jest.fn(), update: jest.fn() },
    insuranceECard: { findUnique: jest.fn() },
    // ESOP option-consuming writes serialize on the grant via SELECT ... FOR UPDATE
    // ($queryRaw) inside an interactive transaction; the mock just needs to resolve.
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [BenefitsService, { provide: PrismaService, useValue: prismaMock }],
    }).compile();

    service = module.get<BenefitsService>(BenefitsService);
    jest.clearAllMocks();
    prismaMock.company.findUnique.mockResolvedValue({ id: 'company-1', isActive: true });
    prismaMock.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      companyId: 'company-1',
      isActive: true,
    });
    // Default: $transaction invokes its callback with the same mock acting as `tx`.
    prismaMock.$transaction.mockImplementation(async (cb: (tx: typeof prismaMock) => unknown) =>
      cb(prismaMock)
    );
  });

  // ===== 11.5 Gratuity =====
  describe('getGratuityProjection', () => {
    beforeEach(() => {
      prismaMock.retirementBenefitProfile.findUnique.mockResolvedValue({
        id: 'profile-1',
        employeeId: 'emp-1',
        gratuityEligibleDate: null,
        gratuityLastDrawnSalary: null,
      });
      prismaMock.employee.findUnique.mockResolvedValue({
        id: 'emp-1',
        dateOfJoining: new Date('2014-01-01'),
      });
    });

    it('applies the 15/26 formula for an uncapped projection', async () => {
      const result = await service.getGratuityProjection('profile-1', {
        dateOfJoining: '2014-01-01',
        projectionDate: '2024-01-01',
        lastDrawnBasic: '100000',
      });

      expect(result.qualifyingYears).toBe(10);
      // (15/26) * 100000 * 10 = 576923.07...
      expect(result.uncappedGratuity).toBeCloseTo((15 / 26) * 100000 * 10, 2);
      expect(result.projectedGratuity).toBeCloseTo((15 / 26) * 100000 * 10, 2);
      expect(result.cappedByStatute).toBe(false);
      expect(result.eligibleByService).toBe(true);
    });

    it('caps the projection at the statutory ceiling (₹20,00,000)', async () => {
      const result = await service.getGratuityProjection('profile-1', {
        dateOfJoining: '1984-01-01',
        projectionDate: '2024-01-01',
        lastDrawnBasic: '1000000',
      });

      expect(result.uncappedGratuity).toBeGreaterThan(STATUTORY_GRATUITY_CAP);
      expect(result.projectedGratuity).toBe(STATUTORY_GRATUITY_CAP);
      expect(result.cappedByStatute).toBe(true);
    });

    it('rejects a projectionDate earlier than dateOfJoining', async () => {
      await expect(
        service.getGratuityProjection('profile-1', {
          dateOfJoining: '2024-01-01',
          projectionDate: '2014-01-01',
          lastDrawnBasic: '100000',
        })
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects a non-positive lastDrawnBasic', async () => {
      await expect(
        service.getGratuityProjection('profile-1', {
          dateOfJoining: '2014-01-01',
          lastDrawnBasic: '0',
        })
      ).rejects.toThrow(BadRequestException);
    });

    it("forbids a self-scoped caller from projecting another employee's gratuity", async () => {
      prismaMock.retirementBenefitProfile.findUnique.mockResolvedValue({
        id: 'profile-1',
        employeeId: 'emp-OTHER',
        gratuityEligibleDate: null,
        gratuityLastDrawnSalary: null,
      });

      await expect(
        service.getGratuityProjection(
          'profile-1',
          { dateOfJoining: '2014-01-01', lastDrawnBasic: '100000' },
          'emp-1'
        )
      ).rejects.toThrow(ForbiddenException);
    });
  });

  // ===== 11.4 ESOP statement & tax =====
  describe('getEsopStatement', () => {
    it('computes vested / unvested / exercised / available correctly', async () => {
      prismaMock.esopGrant.findUnique.mockResolvedValue({
        id: 'grant-1',
        grantCode: 'G1',
        grantDate: new Date('2020-01-01'),
        totalOptions: 1000,
        strikePrice: '50',
        taxRate: '30',
        exerciseWindowStart: null,
        exerciseWindowEnd: null,
        vestingEvents: [{ vestDate: new Date('2021-01-01'), optionsVested: 400, optionsLapsed: 0 }],
        exerciseRequests: [{ status: EsopExerciseStatus.EXECUTED, optionsToExercise: 100 }],
      });

      const result = await service.getEsopStatement('grant-1', 200);

      expect(result.totalOptionsGranted).toBe(1000);
      expect(result.vestedOptions).toBe(400);
      expect(result.unvestedOptions).toBe(600);
      expect(result.exercisedOptions).toBe(100);
      expect(result.availableToExercise).toBe(300);
      expect(result.intrinsicValuePerOption).toBe(150); // 200 - 50
    });

    it("forbids a self-scoped caller from reading another employee's grant", async () => {
      prismaMock.esopGrant.findUnique.mockResolvedValue({
        id: 'grant-1',
        employeeId: 'emp-OTHER',
        grantCode: 'G1',
        grantDate: new Date('2020-01-01'),
        totalOptions: 1000,
        strikePrice: '50',
        taxRate: '30',
        exerciseWindowStart: null,
        exerciseWindowEnd: null,
        vestingEvents: [],
        exerciseRequests: [],
      });

      await expect(service.getEsopStatement('grant-1', 200, 'emp-1')).rejects.toThrow(
        ForbiddenException
      );
    });
  });

  describe('getEsopTaxImplications', () => {
    beforeEach(() => {
      prismaMock.esopGrant.findUnique.mockResolvedValue({
        id: 'grant-1',
        grantCode: 'G1',
        grantDate: new Date('2020-01-01'),
        totalOptions: 1000,
        strikePrice: '50',
        taxRate: '30',
        exerciseWindowStart: null,
        exerciseWindowEnd: null,
        vestingEvents: [
          { vestDate: new Date('2021-01-01'), optionsVested: 1000, optionsLapsed: 0 },
        ],
        exerciseRequests: [],
      });
    });

    it('computes the perquisite leg', async () => {
      const result = await service.getEsopTaxImplications('grant-1', 200, 100);

      expect(result.perquisitePerOption).toBe(150); // 200 - 50
      expect(result.taxablePerquisite).toBe(15000); // 150 * 100
      expect(result.estimatedTax).toBe(4500); // 15000 * 30%
      expect(result.totalExerciseCost).toBe(5000); // 50 * 100
      expect(result.capitalGains).toBeNull();
      expect(result.totalEstimatedTax).toBe(4500);
    });

    it('computes the capital-gains leg with long-term classification', async () => {
      const result = await service.getEsopTaxImplications('grant-1', 200, 100, {
        salePrice: 300,
        exerciseDate: '2021-02-01',
        saleDate: '2023-03-01', // ~25 months later
        longTermThresholdMonths: 24,
        capitalGainsTaxRatePercent: 10,
      });

      expect(result.capitalGains).not.toBeNull();
      expect(result.capitalGains?.capitalGainPerOption).toBe(100); // 300 - 200 (cost basis = FMV)
      expect(result.capitalGains?.totalCapitalGain).toBe(10000);
      expect(result.capitalGains?.gainType).toBe('LONG_TERM');
      expect(result.capitalGains?.estimatedCapitalGainsTax).toBe(1000); // 10000 * 10%
      expect(result.totalEstimatedTax).toBe(5500); // 4500 perquisite + 1000 CG
    });

    it('rejects a saleDate earlier than exerciseDate', async () => {
      await expect(
        service.getEsopTaxImplications('grant-1', 200, 100, {
          salePrice: 300,
          exerciseDate: '2023-01-01',
          saleDate: '2022-01-01',
        })
      ).rejects.toThrow(BadRequestException);
    });
  });

  // ===== 11.4 ESOP vesting events / schedule =====
  describe('createEsopVestingEvent', () => {
    it('rejects a vestDate earlier than the cliff date', async () => {
      prismaMock.esopGrant.findUnique.mockResolvedValue({
        id: 'grant-1',
        totalOptions: 1000,
        vestingStartDate: new Date('2020-01-01'),
        vestingCliffMonths: 12,
      });

      await expect(
        service.createEsopVestingEvent('grant-1', {
          vestDate: '2020-06-01', // before the 2021-01-01 cliff
          optionsVested: 100,
        })
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects when total vested would exceed grant totalOptions', async () => {
      prismaMock.esopGrant.findUnique.mockResolvedValue({
        id: 'grant-1',
        totalOptions: 1000,
        vestingStartDate: new Date('2020-01-01'),
        vestingCliffMonths: 12,
      });
      prismaMock.esopVestingEvent.aggregate.mockResolvedValue({ _sum: { optionsVested: 950 } });

      await expect(
        service.createEsopVestingEvent('grant-1', {
          vestDate: '2022-01-01',
          optionsVested: 100,
        })
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('generateEsopVestingSchedule', () => {
    const baseGrant = {
      id: 'grant-1',
      totalOptions: 4800,
      vestingStartDate: new Date('2020-01-01'),
      vestingCliffMonths: 12,
      vestingFrequencyMonths: 12,
    };

    it('generates tranches that sum exactly to totalOptions', async () => {
      prismaMock.esopGrant.findUnique.mockResolvedValue(baseGrant);
      prismaMock.esopExerciseRequest.count.mockResolvedValue(0);
      prismaMock.esopVestingEvent.count.mockResolvedValue(0);
      prismaMock.esopVestingEvent.findMany.mockResolvedValue([]);

      await service.generateEsopVestingSchedule('grant-1', { totalDurationMonths: 48 });

      expect(prismaMock.esopVestingEvent.createMany).toHaveBeenCalledTimes(1);
      const created = prismaMock.esopVestingEvent.createMany.mock.calls[0][0].data as Array<{
        optionsVested: number;
      }>;
      // cliff 12 + every 12 months to 48 => 4 tranches of 1200
      expect(created).toHaveLength(4);
      expect(created.reduce((s, e) => s + e.optionsVested, 0)).toBe(4800);
    });

    it('refuses to overwrite existing events unless replaceExisting is set', async () => {
      prismaMock.esopGrant.findUnique.mockResolvedValue(baseGrant);
      prismaMock.esopExerciseRequest.count.mockResolvedValue(0);
      prismaMock.esopVestingEvent.count.mockResolvedValue(3);

      await expect(service.generateEsopVestingSchedule('grant-1', {})).rejects.toThrow(
        ConflictException
      );
    });

    it('blocks regeneration when exercise requests exist', async () => {
      prismaMock.esopGrant.findUnique.mockResolvedValue(baseGrant);
      prismaMock.esopExerciseRequest.count.mockResolvedValue(1);

      await expect(
        service.generateEsopVestingSchedule('grant-1', { replaceExisting: true })
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects a cliff longer than the total duration', async () => {
      prismaMock.esopGrant.findUnique.mockResolvedValue(baseGrant);
      prismaMock.esopExerciseRequest.count.mockResolvedValue(0);

      await expect(
        service.generateEsopVestingSchedule('grant-1', { cliffMonths: 60, totalDurationMonths: 48 })
      ).rejects.toThrow(BadRequestException);
    });
  });

  // ===== 11.5 PF summary =====
  describe('getPfSummary', () => {
    beforeEach(() => {
      prismaMock.retirementContribution.groupBy.mockResolvedValue([
        { type: 'PF', _sum: { employeeContribution: '60000', employerContribution: '60000' } },
      ]);
      prismaMock.retirementContribution.findMany.mockResolvedValue([]);
    });

    it('adds opening balance + contributions and projects interest at the declared rate', async () => {
      prismaMock.retirementBenefitProfile.findUnique.mockResolvedValue({
        id: 'profile-1',
        companyId: 'company-1',
        employeeId: 'emp-1',
        pfUan: null,
        pfNumber: null,
        pfContributionEmployee: null,
        pfContributionEmployer: null,
        pfOpeningBalance: '100000',
        pfInterestRatePercent: '8.25',
        vpfEnabled: false,
        vpfPercentage: null,
      });

      const result = await service.getPfSummary('profile-1');

      expect(result.totalContribution).toBe(120000);
      expect(result.openingBalance).toBe(100000);
      expect(result.currentBalance).toBe(220000); // 100000 + 120000
      expect(result.interestRatePercent).toBe(8.25);
      expect(result.estimatedAnnualInterest).toBeCloseTo(220000 * 0.0825, 2);
      expect(result.projectedBalanceWithInterest).toBeCloseTo(220000 + 220000 * 0.0825, 2);
    });

    it('returns null interest when no rate is configured', async () => {
      prismaMock.retirementBenefitProfile.findUnique.mockResolvedValue({
        id: 'profile-1',
        companyId: 'company-1',
        employeeId: 'emp-1',
        pfOpeningBalance: null,
        pfInterestRatePercent: null,
        vpfEnabled: false,
        vpfPercentage: null,
      });

      const result = await service.getPfSummary('profile-1');

      expect(result.openingBalance).toBe(0);
      expect(result.currentBalance).toBe(120000);
      expect(result.estimatedAnnualInterest).toBeNull();
      expect(result.projectedBalanceWithInterest).toBe(120000);
    });
  });

  // ===== 11.2 Flexi tax optimization =====
  describe('getFlexiTaxOptimization', () => {
    const seedDeclaration = () => {
      prismaMock.flexiDeclaration.findUnique.mockResolvedValue({
        id: 'decl-1',
        companyId: 'company-1',
        selectedComponents: { HRA: 120000 },
        totalDeclaredAmount: '120000',
      });
      prismaMock.flexiComponent.findMany.mockResolvedValue([
        { code: 'HRA', annualLimit: null, taxExemptLimit: '100000' },
      ]);
      prismaMock.flexiDeclaration.update.mockResolvedValue({});
    };

    it('computes exempt/taxable split without persisting on a plain read', async () => {
      seedDeclaration();

      const result = await service.getFlexiTaxOptimization('decl-1', 30);

      expect(result.totalExemptAmount).toBe(100000);
      expect(result.taxableAmount).toBe(20000);
      expect(result.estimatedTaxSaving).toBe(30000); // 100000 * 30%
      // GET is side-effect free: the estimate is not materialised.
      expect(prismaMock.flexiDeclaration.update).not.toHaveBeenCalled();
    });

    it('persists the estimated saving only when explicitly requested', async () => {
      seedDeclaration();

      const result = await service.getFlexiTaxOptimization('decl-1', 30, true);

      expect(result.estimatedTaxSaving).toBe(30000);
      expect(prismaMock.flexiDeclaration.update).toHaveBeenCalledWith({
        where: { id: 'decl-1' },
        data: { estimatedTaxSaving: '30000.00' },
      });
    });
  });

  // ===== 11.2 Flexi window enforcement & state machine =====
  describe('flexi declaration window enforcement', () => {
    const openWindow = {
      startDate: new Date('2020-01-01'),
      endDate: new Date('2999-12-31'),
      isActive: true,
    };
    const closedWindow = {
      startDate: new Date('2000-01-01'),
      endDate: new Date('2000-12-31'),
      isActive: true,
    };

    it('rejects creating a declaration against an inactive window', async () => {
      prismaMock.flexiDeclarationWindow.findUnique.mockResolvedValue({
        id: 'win-1',
        companyId: 'company-1',
        startDate: openWindow.startDate,
        endDate: openWindow.endDate,
        isActive: false,
      });

      await expect(
        service.createFlexiDeclaration({
          companyId: 'company-1',
          windowId: 'win-1',
          employeeId: 'emp-1',
        })
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects advancing to SUBMITTED when the window is closed', async () => {
      prismaMock.flexiDeclaration.findUnique.mockResolvedValue({
        id: 'decl-1',
        status: 'DRAFT',
        companyId: 'company-1',
        window: closedWindow,
      });

      await expect(
        service.updateFlexiDeclarationStatus('decl-1', { status: 'SUBMITTED' })
      ).rejects.toThrow(BadRequestException);
    });

    it('allows closing a declaration even when the window is closed', async () => {
      prismaMock.flexiDeclaration.findUnique.mockResolvedValue({
        id: 'decl-1',
        status: 'DRAFT',
        companyId: 'company-1',
        window: closedWindow,
      });
      prismaMock.flexiDeclaration.update.mockResolvedValue({ id: 'decl-1', status: 'CLOSED' });

      const result = await service.updateFlexiDeclarationStatus('decl-1', { status: 'CLOSED' });
      expect(result.status).toBe('CLOSED');
    });

    it('reopening an APPROVED declaration resets payroll sync', async () => {
      prismaMock.flexiDeclaration.findUnique.mockResolvedValue({
        id: 'decl-1',
        status: 'APPROVED',
        companyId: 'company-1',
        window: openWindow,
      });
      prismaMock.flexiDeclaration.update.mockResolvedValue({ id: 'decl-1', status: 'DRAFT' });

      await service.updateFlexiDeclarationStatus('decl-1', { status: 'DRAFT' });

      expect(prismaMock.flexiDeclaration.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ payrollSyncedAt: null }),
        })
      );
    });
  });

  describe('submitFlexiDeclaration', () => {
    const openWindow = {
      startDate: new Date('2020-01-01'),
      endDate: new Date('2999-12-31'),
      isActive: true,
    };

    it("forbids submitting another employee's declaration", async () => {
      prismaMock.flexiDeclaration.findUnique.mockResolvedValue({
        id: 'decl-1',
        status: 'DRAFT',
        employeeId: 'emp-OTHER',
        window: openWindow,
      });

      await expect(service.submitFlexiDeclaration('decl-1', 'emp-1')).rejects.toThrow(
        ForbiddenException
      );
    });

    it('rejects submitting a non-draft declaration', async () => {
      prismaMock.flexiDeclaration.findUnique.mockResolvedValue({
        id: 'decl-1',
        status: 'APPROVED',
        employeeId: 'emp-1',
        window: openWindow,
      });

      await expect(service.submitFlexiDeclaration('decl-1', 'emp-1')).rejects.toThrow(
        BadRequestException
      );
    });

    it('submits an owned DRAFT declaration while the window is open', async () => {
      prismaMock.flexiDeclaration.findUnique.mockResolvedValue({
        id: 'decl-1',
        status: 'DRAFT',
        employeeId: 'emp-1',
        window: openWindow,
      });
      prismaMock.flexiDeclaration.update.mockResolvedValue({ id: 'decl-1', status: 'SUBMITTED' });

      const result = await service.submitFlexiDeclaration('decl-1', 'emp-1');
      expect(result.status).toBe('SUBMITTED');
    });
  });

  describe('updateFlexiDeclaration (amendment)', () => {
    const openWindow = {
      startDate: new Date('2020-01-01'),
      endDate: new Date('2999-12-31'),
      isActive: true,
    };

    it('rejects amending an APPROVED declaration', async () => {
      prismaMock.flexiDeclaration.findUnique.mockResolvedValue({
        id: 'decl-1',
        status: 'APPROVED',
        employeeId: 'emp-1',
        window: openWindow,
      });

      await expect(
        service.updateFlexiDeclaration('decl-1', { totalDeclaredAmount: '50000' })
      ).rejects.toThrow(BadRequestException);
    });

    it('amends a DRAFT declaration and clears the stale tax-saving estimate', async () => {
      prismaMock.flexiDeclaration.findUnique.mockResolvedValue({
        id: 'decl-1',
        status: 'DRAFT',
        employeeId: 'emp-1',
        window: openWindow,
      });
      prismaMock.flexiDeclaration.update.mockResolvedValue({ id: 'decl-1' });

      await service.updateFlexiDeclaration(
        'decl-1',
        { selectedComponents: { HRA: 50000 } },
        'emp-1'
      );

      expect(prismaMock.flexiDeclaration.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ estimatedTaxSaving: null }),
        })
      );
    });
  });

  // ===== 11.1 Insurance claim state machine =====
  describe('updateInsuranceClaimStatus', () => {
    it('rejects an invalid transition (SETTLED -> SUBMITTED)', async () => {
      prismaMock.insuranceClaim.findUnique.mockResolvedValue({ id: 'claim-1', status: 'SETTLED' });

      await expect(
        service.updateInsuranceClaimStatus('claim-1', { status: 'SUBMITTED' })
      ).rejects.toThrow(BadRequestException);
    });

    it('allows a valid transition (SUBMITTED -> APPROVED)', async () => {
      prismaMock.insuranceClaim.findUnique.mockResolvedValue({
        id: 'claim-1',
        status: 'SUBMITTED',
      });
      prismaMock.insuranceClaim.update.mockResolvedValue({ id: 'claim-1', status: 'APPROVED' });

      const result = await service.updateInsuranceClaimStatus('claim-1', { status: 'APPROVED' });
      expect(result.status).toBe('APPROVED');
    });

    it('rejects an approved amount exceeding the claimed amount', async () => {
      prismaMock.insuranceClaim.findUnique.mockResolvedValue({
        id: 'claim-1',
        status: 'SUBMITTED',
        claimAmount: '10000',
        policy: { sumInsured: '500000' },
      });

      await expect(
        service.updateInsuranceClaimStatus('claim-1', {
          status: 'APPROVED',
          approvedAmount: '15000',
        })
      ).rejects.toThrow(BadRequestException);
      expect(prismaMock.insuranceClaim.update).not.toHaveBeenCalled();
    });

    it('rejects an approved amount exceeding the policy sum insured', async () => {
      prismaMock.insuranceClaim.findUnique.mockResolvedValue({
        id: 'claim-1',
        status: 'SUBMITTED',
        claimAmount: '600000',
        policy: { sumInsured: '500000' },
      });

      await expect(
        service.updateInsuranceClaimStatus('claim-1', {
          status: 'APPROVED',
          approvedAmount: '550000',
        })
      ).rejects.toThrow(BadRequestException);
      expect(prismaMock.insuranceClaim.update).not.toHaveBeenCalled();
    });

    it('rejects a settled amount exceeding the approved amount', async () => {
      prismaMock.insuranceClaim.findUnique.mockResolvedValue({
        id: 'claim-1',
        status: 'APPROVED',
        claimAmount: '50000',
        policy: { sumInsured: '500000' },
      });

      await expect(
        service.updateInsuranceClaimStatus('claim-1', {
          status: 'SETTLED',
          approvedAmount: '40000',
          settledAmount: '45000',
        })
      ).rejects.toThrow(BadRequestException);
      expect(prismaMock.insuranceClaim.update).not.toHaveBeenCalled();
    });

    it('accepts an approved/settled amount within the claimed and insured ceilings', async () => {
      prismaMock.insuranceClaim.findUnique.mockResolvedValue({
        id: 'claim-1',
        status: 'APPROVED',
        claimAmount: '50000',
        policy: { sumInsured: '500000' },
      });
      prismaMock.insuranceClaim.update.mockResolvedValue({ id: 'claim-1', status: 'SETTLED' });

      const result = await service.updateInsuranceClaimStatus('claim-1', {
        status: 'SETTLED',
        approvedAmount: '40000',
        settledAmount: '40000',
      });
      expect(result.status).toBe('SETTLED');
      expect(prismaMock.insuranceClaim.update).toHaveBeenCalled();
    });
  });

  // ===== 11.1 E-card PDF render =====
  describe('renderInsuranceECardPdf', () => {
    it('produces a real PDF buffer (%PDF header) from stored card data', async () => {
      prismaMock.insuranceECard.findUnique.mockResolvedValue({
        id: 'ecard-1',
        employeeId: 'emp-1',
        cardNumber: 'CARD-123',
        validFrom: new Date('2024-01-01'),
        validTo: new Date('2024-12-31'),
        dependent: null,
        policy: {
          name: 'Group Medical',
          code: 'GMC-1',
          provider: 'Acme Health',
          type: 'GMC',
          sumInsured: '500000',
        },
      });
      prismaMock.employee.findUnique.mockResolvedValue({
        firstName: 'Asha',
        lastName: 'Rao',
        employeeCode: 'E001',
      });

      const pdf = await service.renderInsuranceECardPdf('ecard-1');

      expect(Buffer.isBuffer(pdf)).toBe(true);
      expect(pdf.length).toBeGreaterThan(0);
      expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    });

    it('404s when the e-card policy belongs to another company', async () => {
      prismaMock.insuranceECard.findUnique.mockResolvedValue({
        id: 'ecard-1',
        employeeId: 'emp-1',
        cardNumber: 'CARD-123',
        validFrom: new Date('2024-01-01'),
        validTo: new Date('2024-12-31'),
        dependent: null,
        policy: {
          companyId: 'company-OTHER',
          name: 'Group Medical',
          code: 'GMC-1',
          provider: 'Acme Health',
          type: 'GMC',
          sumInsured: '500000',
        },
      });

      await expect(service.renderInsuranceECardPdf('ecard-1', 'company-1')).rejects.toThrow(
        'Insurance e-card not found'
      );
    });
  });
});
