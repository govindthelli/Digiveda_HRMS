import { CompensationPlanningController } from './compensation-planning.controller';
import { CompensationPlanningService } from './compensation-planning.service';

describe('CompensationPlanningController', () => {
  let controller: CompensationPlanningController;
  const serviceMock = {
    findCycles: jest.fn(),
    findBenchmarks: jest.fn(),
    getDashboard: jest.fn(),
    createApprovalStep: jest.fn(),
    updateApprovalStep: jest.fn(),
    runMarketDataSync: jest.fn(),
  };

  const user = {
    id: 'user-1',
    role: { code: 'HR_ADMIN' },
    employee: {
      id: 'emp-1',
      companyId: 'company-1',
    },
  } as any;

  beforeEach(() => {
    controller = new CompensationPlanningController(
      serviceMock as unknown as CompensationPlanningService
    );
    jest.clearAllMocks();
  });

  it('findCycles should resolve company scope from authenticated user', async () => {
    serviceMock.findCycles.mockResolvedValue([]);

    const result = await controller.findCycles(undefined, undefined, user);

    expect(result).toEqual([]);
    expect(serviceMock.findCycles).toHaveBeenCalledWith('company-1', undefined);
  });

  it('findBenchmarks should allow super admin company override', async () => {
    serviceMock.findBenchmarks.mockResolvedValue([]);

    const result = await controller.findBenchmarks('company-2', undefined, undefined, {
      ...user,
      role: { code: 'SUPER_ADMIN' },
      // Platform-global super admin (tenant-unbound) — only this may override companyId now.
      isSuperAdmin: true,
    });

    expect(result).toEqual([]);
    expect(serviceMock.findBenchmarks).toHaveBeenCalledWith('company-2', undefined, undefined);
  });

  it('getDashboard should resolve company scope from authenticated user', async () => {
    serviceMock.getDashboard.mockResolvedValue({ totalCycles: 0 });

    const result = await controller.getDashboard(undefined, user);

    expect(result).toEqual({ totalCycles: 0 });
    expect(serviceMock.getDashboard).toHaveBeenCalledWith('company-1');
  });

  it('createApprovalStep should inject tenant and actor context from authenticated user', async () => {
    serviceMock.createApprovalStep.mockResolvedValue({ id: 'step-1' });

    const result = await controller.createApprovalStep(
      'cycle-1',
      'recommendation-1',
      { approvalLevel: 1, approverEmployeeId: 'approver-1' } as any,
      user
    );

    expect(result).toEqual({ id: 'step-1' });
    expect(serviceMock.createApprovalStep).toHaveBeenCalledWith(
      'cycle-1',
      'recommendation-1',
      expect.objectContaining({
        companyId: 'company-1',
        approvalLevel: 1,
        approverEmployeeId: 'approver-1',
      }),
      expect.objectContaining({
        companyId: 'company-1',
        employeeId: 'emp-1',
        roleCode: 'HR_ADMIN',
        isSuperAdmin: false,
      })
    );
  });

  it('updateApprovalStep should reject cross-company tenant changes before service execution', () => {
    expect(() =>
      controller.updateApprovalStep(
        'cycle-1',
        'recommendation-1',
        'step-1',
        { companyId: 'company-2', status: 'APPROVED' } as any,
        user
      )
    ).toThrow('Cross-company access is not allowed');
    expect(serviceMock.updateApprovalStep).not.toHaveBeenCalled();
  });

  it('runMarketDataSync should allow super admin company override and pass normalized actor', async () => {
    serviceMock.runMarketDataSync.mockResolvedValue({ id: 'sync-log-1' });

    const result = await controller.runMarketDataSync(
      'provider-1',
      {
        companyId: 'company-2',
        source: 'Mercer upload',
        benchmarks: [{ role: 'Engineer', location: 'Mumbai' }],
      } as any,
      {
        ...user,
        role: { code: 'SUPER_ADMIN' },
        isSuperAdmin: true,
      }
    );

    expect(result).toEqual({ id: 'sync-log-1' });
    expect(serviceMock.runMarketDataSync).toHaveBeenCalledWith(
      'provider-1',
      expect.objectContaining({
        companyId: 'company-2',
        source: 'Mercer upload',
      }),
      expect.objectContaining({
        companyId: 'company-2',
        employeeId: 'emp-1',
        roleCode: 'SUPER_ADMIN',
        isSuperAdmin: true,
      })
    );
  });
});
