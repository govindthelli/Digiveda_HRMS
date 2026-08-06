import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { DeclarationStatus } from '@prisma/client';
import { TaxDeclarationsService } from './tax-declarations.service';

describe('TaxDeclarationsService', () => {
  let service: TaxDeclarationsService;
  let prisma: any;
  let configService: { get: jest.Mock };

  beforeEach(() => {
    prisma = {
      taxDeclaration: {
        findFirst: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      employeeSalary: {
        findFirst: jest.fn(),
      },
      taxSlab: {
        findMany: jest.fn(),
      },
      payslip: {
        findMany: jest.fn(),
      },
    };

    configService = {
      get: jest.fn(),
    };

    service = new TaxDeclarationsService(prisma, configService as any);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create declaration and block duplicates', async () => {
    prisma.taxDeclaration.findFirst.mockResolvedValue({ id: 'existing' });
    await expect(
      service.create({
        employeeId: 'emp-1',
        financialYear: '2025-26',
      } as any)
    ).rejects.toBeInstanceOf(ConflictException);

    prisma.taxDeclaration.findFirst.mockResolvedValue(null);
    prisma.taxDeclaration.create.mockResolvedValue({ id: 'decl-1' });
    const result = await service.create({
      employeeId: 'emp-1',
      financialYear: '2025-26',
      section80C_PPF: 10000,
    } as any);
    expect(result).toEqual({ id: 'decl-1' });
    expect(prisma.taxDeclaration.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: DeclarationStatus.DRAFT,
          section80C_PPF: 10000,
          section80C_ELSS: 0,
        }),
      })
    );
  });

  it('should find employee declarations and current declaration', async () => {
    prisma.taxDeclaration.findMany.mockResolvedValue([{ id: 'decl-1' }]);
    await expect(service.findByEmployee('emp-1', '2025-26')).resolves.toEqual([{ id: 'decl-1' }]);

    prisma.taxDeclaration.findFirst.mockResolvedValue({ id: 'decl-current' });
    const current = await service.findCurrentDeclaration('emp-1');
    expect(current).toEqual({ id: 'decl-current' });
    expect(prisma.taxDeclaration.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          employeeId: 'emp-1',
          financialYear: expect.any(String),
        }),
      })
    );
  });

  it('should find declaration by id and throw when missing', async () => {
    prisma.taxDeclaration.findUnique.mockResolvedValue(null);
    await expect(service.findById('missing')).rejects.toBeInstanceOf(NotFoundException);

    prisma.taxDeclaration.findUnique.mockResolvedValue({ id: 'decl-1' });
    await expect(service.findById('decl-1')).resolves.toEqual({ id: 'decl-1' });
  });

  it('should update declaration unless verified', async () => {
    jest.spyOn(service, 'findById').mockResolvedValue({
      id: 'decl-1',
      status: DeclarationStatus.VERIFIED,
    } as any);
    await expect(
      service.update('decl-1', { section80C_ELSS: 20000 } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    (service.findById as jest.Mock).mockResolvedValue({
      id: 'decl-1',
      status: DeclarationStatus.DRAFT,
    } as any);
    prisma.taxDeclaration.update.mockResolvedValue({ id: 'decl-1' });
    await expect(
      service.update('decl-1', {
        isNewRegime: false,
        section80D_Self: 25000,
        verificationComments: 'updated',
      } as any)
    ).resolves.toEqual({ id: 'decl-1' });
  });

  it('should submit draft declarations only', async () => {
    jest.spyOn(service, 'findById').mockResolvedValue({
      id: 'decl-1',
      status: DeclarationStatus.SUBMITTED,
    } as any);
    await expect(service.submit('decl-1')).rejects.toBeInstanceOf(BadRequestException);

    (service.findById as jest.Mock).mockResolvedValue({
      id: 'decl-1',
      status: DeclarationStatus.DRAFT,
    } as any);
    prisma.taxDeclaration.update.mockResolvedValue({
      id: 'decl-1',
      status: DeclarationStatus.SUBMITTED,
    });
    await expect(service.submit('decl-1')).resolves.toEqual({
      id: 'decl-1',
      status: DeclarationStatus.SUBMITTED,
    });
  });

  it('should verify submitted declarations only', async () => {
    jest.spyOn(service, 'findById').mockResolvedValue({
      id: 'decl-1',
      status: DeclarationStatus.DRAFT,
    } as any);
    await expect(service.verify('decl-1', 'verifier-1', true, 'ok')).rejects.toBeInstanceOf(
      BadRequestException
    );

    (service.findById as jest.Mock).mockResolvedValue({
      id: 'decl-1',
      status: DeclarationStatus.SUBMITTED,
    } as any);
    prisma.taxDeclaration.update.mockResolvedValue({
      id: 'decl-1',
      status: DeclarationStatus.VERIFIED,
    });
    await expect(service.verify('decl-1', 'verifier-1', true, 'ok')).resolves.toEqual({
      id: 'decl-1',
      status: DeclarationStatus.VERIFIED,
    });
  });

  it('should calculate liability for old regime with caps and slabs', async () => {
    prisma.taxDeclaration.findFirst.mockResolvedValue({
      isNewRegime: false,
      section80C_PPF: 70000,
      section80C_ELSS: 70000,
      section80C_LIC: 20000,
      section80C_HomeLoan: 10000,
      section80C_TuitionFee: 5000,
      section80C_NSC: 5000,
      section80C_Other: 10000,
      section80D_Self: 30000,
      section80D_Parents: 60000,
      section80D_Preventive: 7000,
      homeLoanInterest: 250000,
      section80E_Education: 10000,
      section80G_Donations: 5000,
      section80TTA_Savings: 20000,
      section80CCD_NPS: 100000,
    });
    prisma.employeeSalary.findFirst.mockResolvedValue({ annualCTC: 1800000 });
    prisma.taxSlab.findMany.mockResolvedValue([
      {
        minIncome: 0,
        maxIncome: 500000,
        taxRate: 0,
        baseTax: 0,
        cessRate: 0.04,
      },
      {
        minIncome: 500000,
        maxIncome: 1000000,
        taxRate: 0.2,
        baseTax: 0,
        cessRate: 0.04,
      },
      {
        minIncome: 1000000,
        maxIncome: null,
        taxRate: 0.3,
        baseTax: 100000,
        cessRate: 0.04,
      },
    ]);

    const result = await service.calculateTaxLiability('emp-1', '2025-26');
    expect(result.annualGross).toBe(1800000);
    expect(result.isNewRegime).toBe(false);
    expect(result.totalExemptions).toBeGreaterThan(0);
    expect(result.annualTax).toBeGreaterThan(0);
    expect(result.monthlyTDS).toBe(Math.round(result.annualTax / 12));
  });

  it('applies the Section 87A rebate so an eligible old-regime salary owes zero tax', async () => {
    // No deductions declared beyond the standard deduction; rent not declared (HRA skipped).
    prisma.taxDeclaration.findFirst.mockResolvedValue({ isNewRegime: false });
    // ₹4,80,000 gross − ₹50,000 standard deduction = ₹4,30,000 taxable (≤ ₹5,00,000).
    prisma.employeeSalary.findFirst.mockResolvedValue({ annualCTC: 480000 });
    prisma.taxSlab.findMany.mockResolvedValue([
      { minIncome: 0, maxIncome: 250000, taxRate: 0, baseTax: 0, cessRate: 0.04 },
      { minIncome: 250000, maxIncome: 500000, taxRate: 0.05, baseTax: 0, cessRate: 0.04 },
      { minIncome: 500000, maxIncome: null, taxRate: 0.2, baseTax: 12500, cessRate: 0.04 },
    ]);

    const result = await service.calculateTaxLiability('emp-1', '2025-26', false);

    expect(result.taxableIncome).toBe(430000);
    // Base tax of ₹9,000 is fully rebated under §87A (≤ ₹12,500 cap), so net tax is zero.
    expect(result.annualTax).toBe(0);
    expect(result.monthlyTDS).toBe(0);
  });

  it('excludes declared HRA rent from old-regime taxable income', async () => {
    prisma.taxDeclaration.findFirst.mockResolvedValue({
      isNewRegime: false,
      hraRentPaid: 300000,
      hraMetroCity: true,
    });
    prisma.employeeSalary.findFirst.mockResolvedValue({ annualCTC: 1500000 });
    prisma.taxSlab.findMany.mockResolvedValue([
      { minIncome: 0, maxIncome: 500000, taxRate: 0, baseTax: 0, cessRate: 0.04 },
      { minIncome: 500000, maxIncome: null, taxRate: 0.2, baseTax: 0, cessRate: 0.04 },
    ]);

    // Annual basic ≈ 40% of 1.5M = 600000. HRA exemption = min(300000 − 60000, 0.5×600000) = 240000.
    // Plus the 50000 standard deduction → 290000 total exemptions.
    const result = await service.calculateTaxLiability('emp-1', '2025-26', false);
    expect(result.totalExemptions).toBe(290000);
    expect(result.taxableIncome).toBe(1210000);
  });

  it('should read configurable standard deduction values', async () => {
    configService.get.mockImplementation((key: string) => {
      switch (key) {
        case 'TAX_STANDARD_DEDUCTION_OLD_REGIME':
          return '55000';
        case 'TAX_STANDARD_DEDUCTION_NEW_REGIME':
          return '80000';
        default:
          return undefined;
      }
    });
    prisma.taxDeclaration.findFirst.mockResolvedValue({
      isNewRegime: false,
    });
    prisma.employeeSalary.findFirst.mockResolvedValue({ annualCTC: 1000000 });
    prisma.taxSlab.findMany.mockResolvedValue([
      {
        minIncome: 0,
        maxIncome: null,
        taxRate: 0.1,
        baseTax: 0,
        cessRate: 0.04,
      },
    ]);

    const oldRegime = await service.calculateTaxLiability('emp-1', '2025-26', false);
    expect(oldRegime.totalExemptions).toBe(55000);

    const newRegime = await service.calculateTaxLiability('emp-1', '2025-26', true);
    expect(newRegime.totalExemptions).toBe(80000);
  });

  it('should calculate liability for new regime and throw for missing salary/slabs', async () => {
    prisma.taxDeclaration.findFirst.mockResolvedValue({ isNewRegime: true });
    prisma.employeeSalary.findFirst.mockResolvedValue(null);
    await expect(service.calculateTaxLiability('emp-1', '2025-26')).resolves.toEqual(
      expect.objectContaining({
        financialYear: '2025-26',
        annualGross: 0,
        annualTax: 0,
        monthlyTDS: 0,
        taxableIncome: 0,
        isNewRegime: true,
      })
    );

    prisma.employeeSalary.findFirst.mockResolvedValue({ annualCTC: 900000 });
    prisma.taxSlab.findMany.mockResolvedValue([]);
    await expect(service.calculateTaxLiability('emp-1', '2025-26')).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('should return current financial year in valid format', () => {
    const fy = (service as any).getCurrentFinancialYear();
    expect(fy).toMatch(/^\d{4}-\d{2}$/);
  });

  it('should generate year-end reconciliation summary', async () => {
    jest.spyOn(service, 'calculateTaxLiability').mockResolvedValue({
      financialYear: '2025-26',
      annualGross: 1200000,
      previousEmployerIncome: 0,
      otherIncomeSources: 0,
      totalExemptions: 150000,
      taxableIncome: 1050000,
      annualTax: 120000,
      monthlyTDS: 10000,
      isNewRegime: false,
    } as any);

    prisma.payslip.findMany.mockResolvedValue([
      {
        id: 'ps-1',
        month: 4,
        year: 2025,
        tds: 9500,
        payrollRun: { payDate: new Date('2025-04-30') },
      },
      {
        id: 'ps-2',
        month: 5,
        year: 2025,
        tds: 10000,
        payrollRun: { payDate: new Date('2025-05-31') },
      },
    ]);

    const result = await service.getYearEndTaxReconciliation('emp-1', '2025-26');

    expect(result.financialYear).toBe('2025-26');
    expect(result.totalTdsDeducted).toBe(19500);
    expect(result.annualTaxLiability).toBe(120000);
    expect(result.shortfall).toBe(100500);
    expect(result.monthlyBreakup).toHaveLength(2);
  });
});
