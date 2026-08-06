import { StreamableFile } from '@nestjs/common';
import { BenefitsController } from './benefits.controller';
import { BenefitsService } from './benefits.service';

describe('BenefitsController', () => {
  let controller: BenefitsController;
  const serviceMock = {
    getMetadata: jest.fn(),
    findPlans: jest.fn(),
    findEnrollments: jest.fn(),
    getDashboard: jest.fn(),
    findInsurancePolicies: jest.fn(),
    getEsopTaxImplications: jest.fn(),
    findRetirementContributions: jest.fn(),
    generateEsopVestingSchedule: jest.fn(),
    submitFlexiDeclaration: jest.fn(),
    updateFlexiDeclaration: jest.fn(),
    renderInsuranceECardPdf: jest.fn(),
    findEsopGrantById: jest.fn(),
    getPfSummary: jest.fn(),
  };

  const adminUser = { id: 'u1', email: 'a@x.com', role: { code: 'HR_ADMIN' } } as never;
  const employeeUser = {
    id: 'u2',
    email: 'e@x.com',
    role: { code: 'EMPLOYEE' },
    employee: { id: 'emp-1' },
  } as never;

  beforeEach(() => {
    controller = new BenefitsController(serviceMock as unknown as BenefitsService);
    jest.clearAllMocks();
  });

  it('getMetadata should delegate to service', async () => {
    serviceMock.getMetadata.mockReturnValue({ benefitCategories: ['INSURANCE'] });

    const result = controller.getMetadata();

    expect(result).toEqual({ benefitCategories: ['INSURANCE'] });
    expect(serviceMock.getMetadata).toHaveBeenCalled();
  });

  it('findPlans should delegate to service', async () => {
    serviceMock.findPlans.mockResolvedValue([]);

    const result = await controller.findPlans('company-1');

    expect(result).toEqual([]);
    expect(serviceMock.findPlans).toHaveBeenCalledWith({
      companyId: 'company-1',
      category: undefined,
      search: undefined,
      isActive: undefined,
    });
  });

  it('findEnrollments should delegate to service', async () => {
    serviceMock.findEnrollments.mockResolvedValue([]);

    // An admin caller may list without an employeeId self-scope.
    const result = await controller.findEnrollments(adminUser, 'company-1');

    expect(result).toEqual([]);
    expect(serviceMock.findEnrollments).toHaveBeenCalledWith({
      companyId: 'company-1',
      status: undefined,
      employeeId: undefined,
    });
  });

  it('findEnrollments forces an employee caller to their own employeeId', async () => {
    serviceMock.findEnrollments.mockResolvedValue([]);

    await controller.findEnrollments(employeeUser, 'company-1');

    expect(serviceMock.findEnrollments).toHaveBeenCalledWith({
      companyId: 'company-1',
      status: undefined,
      employeeId: 'emp-1',
    });
  });

  it('findEnrollments rejects an employee querying a colleague employeeId', () => {
    expect(() =>
      controller.findEnrollments(employeeUser, 'company-1', undefined, 'emp-OTHER')
    ).toThrow();
  });

  it('getDashboard should delegate to service', async () => {
    serviceMock.getDashboard.mockResolvedValue({ totalPlans: 0 });

    const result = await controller.getDashboard('company-1');

    expect(result).toEqual({ totalPlans: 0 });
    expect(serviceMock.getDashboard).toHaveBeenCalledWith('company-1');
  });

  it('findInsurancePolicies should map boolean query and delegate to service', async () => {
    serviceMock.findInsurancePolicies.mockResolvedValue([]);

    const result = await controller.findInsurancePolicies('company-1', undefined, 'gmc', 'true');

    expect(result).toEqual([]);
    expect(serviceMock.findInsurancePolicies).toHaveBeenCalledWith({
      companyId: 'company-1',
      type: undefined,
      search: 'gmc',
      isActive: true,
    });
  });

  it('getEsopTaxImplications should require fairMarketValue', async () => {
    expect(() => controller.getEsopTaxImplications('grant-1')).toThrow(
      'fairMarketValue is required'
    );
  });

  it('getEsopTaxImplications should forward capital-gains params when present', async () => {
    serviceMock.getEsopTaxImplications.mockResolvedValue({});

    await controller.getEsopTaxImplications(
      'grant-1',
      '200',
      '100',
      '300',
      '2021-01-01',
      '2023-06-01',
      '24',
      '10',
      adminUser
    );

    // An admin caller is not self-scoped (requesterEmployeeId === undefined), keeping
    // tenant-scoped access; the capital-gains params are forwarded unchanged.
    expect(serviceMock.getEsopTaxImplications).toHaveBeenCalledWith(
      'grant-1',
      200,
      100,
      {
        salePrice: 300,
        exerciseDate: '2021-01-01',
        saleDate: '2023-06-01',
        longTermThresholdMonths: 24,
        capitalGainsTaxRatePercent: 10,
      },
      undefined
    );
  });

  it('generateEsopVestingSchedule should delegate to service', async () => {
    serviceMock.generateEsopVestingSchedule.mockResolvedValue([]);

    const result = await controller.generateEsopVestingSchedule('grant-1', {
      replaceExisting: true,
    });

    expect(result).toEqual([]);
    expect(serviceMock.generateEsopVestingSchedule).toHaveBeenCalledWith('grant-1', {
      replaceExisting: true,
    });
  });

  it('submitFlexiDeclaration should pass undefined employeeId for an admin', async () => {
    serviceMock.submitFlexiDeclaration.mockResolvedValue({});

    await controller.submitFlexiDeclaration('decl-1', adminUser);

    expect(serviceMock.submitFlexiDeclaration).toHaveBeenCalledWith('decl-1', undefined);
  });

  it('submitFlexiDeclaration should enforce ownership for an employee', async () => {
    serviceMock.submitFlexiDeclaration.mockResolvedValue({});

    await controller.submitFlexiDeclaration('decl-1', employeeUser);

    expect(serviceMock.submitFlexiDeclaration).toHaveBeenCalledWith('decl-1', 'emp-1');
  });

  it('updateFlexiDeclaration should delegate with resolved self employeeId', async () => {
    serviceMock.updateFlexiDeclaration.mockResolvedValue({});

    await controller.updateFlexiDeclaration(
      'decl-1',
      { totalDeclaredAmount: '5000' },
      employeeUser
    );

    expect(serviceMock.updateFlexiDeclaration).toHaveBeenCalledWith(
      'decl-1',
      { totalDeclaredAmount: '5000' },
      'emp-1'
    );
  });

  it('renderInsuranceECard should stream a PDF with headers', async () => {
    const pdf = Buffer.from('pdf');
    serviceMock.renderInsuranceECardPdf.mockResolvedValue(pdf);
    const res = { set: jest.fn() };

    const result = await controller.renderInsuranceECard('ecard-1', res as never, adminUser);

    // HR_ADMIN (no bound company) resolves to a global scope (undefined).
    expect(serviceMock.renderInsuranceECardPdf).toHaveBeenCalledWith('ecard-1', undefined);
    expect(res.set).toHaveBeenCalledWith(
      expect.objectContaining({
        'Content-Type': 'application/pdf',
        'Content-Length': String(pdf.length),
      })
    );
    expect(result).toBeInstanceOf(StreamableFile);
  });

  it('renderInsuranceECard scopes a tenant user to their own company', async () => {
    serviceMock.renderInsuranceECardPdf.mockResolvedValue(Buffer.from('pdf'));
    const res = { set: jest.fn() };
    const tenantUser = {
      id: 'u3',
      email: 't@x.com',
      role: { code: 'EMPLOYEE' },
      employee: { id: 'emp-9', companyId: 'company-7' },
      companyId: 'company-7',
    } as never;

    await controller.renderInsuranceECard('ecard-1', res as never, tenantUser);

    expect(serviceMock.renderInsuranceECardPdf).toHaveBeenCalledWith('ecard-1', 'company-7');
  });

  it('findRetirementContributions should parse date range and scope by tenant', async () => {
    serviceMock.findRetirementContributions.mockResolvedValue([]);
    const tenantUser = {
      id: 'u3',
      email: 't@x.com',
      role: { code: 'FINANCE_ADMIN' },
      employee: { id: 'emp-9', companyId: 'company-1' },
      companyId: 'company-1',
    } as never;

    const result = await controller.findRetirementContributions(
      tenantUser,
      'profile-1',
      'company-1',
      undefined,
      '2026-01-01',
      '2026-01-31'
    );

    expect(result).toEqual([]);
    expect(serviceMock.findRetirementContributions).toHaveBeenCalledWith({
      profileId: 'profile-1',
      companyId: 'company-1',
      type: undefined,
      fromDate: new Date('2026-01-01'),
      toDate: new Date('2026-01-31'),
    });
  });

  it('findRetirementContributions rejects a cross-company companyId for a tenant user', async () => {
    const tenantUser = {
      id: 'u3',
      email: 't@x.com',
      role: { code: 'FINANCE_ADMIN' },
      employee: { id: 'emp-9', companyId: 'company-1' },
      companyId: 'company-1',
    } as never;

    expect(() =>
      controller.findRetirementContributions(tenantUser, undefined, 'company-OTHER')
    ).toThrow();
  });

  // ===== by-id detail reads: cross-employee (same-tenant BOLA) ownership =====
  it('findEsopGrantById passes undefined requesterEmployeeId for an admin (tenant-scoped)', async () => {
    serviceMock.findEsopGrantById.mockResolvedValue({});

    await controller.findEsopGrantById('grant-1', adminUser);

    expect(serviceMock.findEsopGrantById).toHaveBeenCalledWith('grant-1', undefined);
  });

  it('findEsopGrantById forces an employee caller to their own employeeId', async () => {
    serviceMock.findEsopGrantById.mockResolvedValue({});

    await controller.findEsopGrantById('grant-1', employeeUser);

    expect(serviceMock.findEsopGrantById).toHaveBeenCalledWith('grant-1', 'emp-1');
  });

  it('getPfSummary forces an employee caller to their own employeeId', async () => {
    serviceMock.getPfSummary.mockResolvedValue({});

    await controller.getPfSummary('profile-1', employeeUser);

    expect(serviceMock.getPfSummary).toHaveBeenCalledWith('profile-1', 'emp-1');
  });
});
