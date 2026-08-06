import { MultiEntityController } from './multi-entity.controller';

describe('MultiEntityController', () => {
  let controller: MultiEntityController;

  const service = {
    getEntities: jest.fn(),
    getSubsidiaries: jest.fn(),
    linkEntity: jest.fn(),
    unlinkEntity: jest.fn(),
    getConsolidatedReport: jest.fn(),
    getAccessibleEmployees: jest.fn(),
    getEntityLocations: jest.fn(),
    getEntityHolidays: jest.fn(),
    createTransfer: jest.fn(),
    getTransfers: jest.fn(),
    getTransfer: jest.fn(),
    updateTransfer: jest.fn(),
    approveTransfer: jest.fn(),
    completeTransfer: jest.fn(),
    cancelTransfer: jest.fn(),
    upsertExchangeRate: jest.fn(),
    getExchangeRates: jest.fn(),
    convertCurrency: jest.fn(),
    getSupportedCurrencies: jest.fn(),
    getLocalizationOptions: jest.fn(),
    getEntityConfiguration: jest.fn(),
    updateEntityConfiguration: jest.fn(),
    getGlobalPayrollSummary: jest.fn(),
    getTaxComplianceSummary: jest.fn(),
    switchEntityContext: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new MultiEntityController(service as any);
  });

  it('delegates transfers list with query filters', async () => {
    service.getTransfers.mockResolvedValue([]);

    await controller.getTransfers('company-1', 'PENDING_APPROVAL', 'INTER_COMPANY');

    expect(service.getTransfers).toHaveBeenCalledWith({
      companyId: 'company-1',
      status: 'PENDING_APPROVAL',
      type: 'INTER_COMPANY',
    });
  });

  it('parses amount and delegates currency conversion', async () => {
    service.convertCurrency.mockResolvedValue({ convertedAmount: 8500 });

    const result = await controller.convertCurrency('USD', 'INR', '100');

    expect(service.convertCurrency).toHaveBeenCalledWith('USD', 'INR', 100);
    expect(result).toEqual({ convertedAmount: 8500 });
  });

  it('delegates approval endpoint', async () => {
    service.approveTransfer.mockResolvedValue({ status: 'APPROVED' });

    const result = await controller.approveTransfer('transfer-1', 'approver-1');

    expect(service.approveTransfer).toHaveBeenCalledWith('transfer-1', 'approver-1');
    expect(result).toEqual({ status: 'APPROVED' });
  });

  it('delegates switch entity and report summary endpoints', async () => {
    const response = { cookie: jest.fn() } as any;
    service.switchEntityContext.mockResolvedValue({
      switched: true,
      activeCompanyId: 'company-2',
    });
    service.getGlobalPayrollSummary.mockResolvedValue({ rows: [] });
    service.getTaxComplianceSummary.mockResolvedValue({ rows: [] });

    const switched = await controller.switchEntity(
      {
        employeeId: 'emp-1',
        targetCompanyId: 'company-2',
      } as any,
      response
    );
    const payroll = await controller.getGlobalPayrollSummary('company-1', 'INR', '2026', '3');
    const tax = await controller.getTaxComplianceSummary('company-1', '2026', '3');

    expect(switched).toEqual({ switched: true, activeCompanyId: 'company-2' });
    expect(service.switchEntityContext).toHaveBeenCalledWith({
      employeeId: 'emp-1',
      targetCompanyId: 'company-2',
    });
    expect(response.cookie).toHaveBeenCalledWith(
      'activeCompanyId',
      'company-2',
      expect.any(Object)
    );
    expect(service.getGlobalPayrollSummary).toHaveBeenCalledWith('company-1', {
      baseCurrency: 'INR',
      year: 2026,
      month: 3,
    });
    expect(service.getTaxComplianceSummary).toHaveBeenCalledWith('company-1', {
      year: 2026,
      month: 3,
    });
    expect(payroll).toEqual({ rows: [] });
    expect(tax).toEqual({ rows: [] });
  });

  it('delegates accessible employees and policy-scoped localization endpoints', async () => {
    service.getAccessibleEmployees.mockResolvedValue([{ id: 'emp-1' }]);
    service.getEntityLocations.mockResolvedValue([{ id: 'loc-1' }]);
    service.getEntityHolidays.mockResolvedValue([{ id: 'hol-1' }]);

    const employees = await controller.getAccessibleEmployees('company-1');
    const locations = await controller.getEntityLocations('company-1');
    const holidays = await controller.getEntityHolidays('company-1', '2026', 'loc-1');

    expect(service.getAccessibleEmployees).toHaveBeenCalledWith('company-1');
    expect(service.getEntityLocations).toHaveBeenCalledWith('company-1');
    expect(service.getEntityHolidays).toHaveBeenCalledWith('company-1', 2026, 'loc-1');
    expect(employees).toEqual([{ id: 'emp-1' }]);
    expect(locations).toEqual([{ id: 'loc-1' }]);
    expect(holidays).toEqual([{ id: 'hol-1' }]);
  });
});
