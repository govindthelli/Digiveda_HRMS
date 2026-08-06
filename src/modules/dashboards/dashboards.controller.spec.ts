import { DashboardsController } from './dashboards.controller';

describe('DashboardsController', () => {
  let controller: DashboardsController;
  const user = {
    id: 'user-1',
    companyId: 'company-1',
    role: { code: 'HR_ADMIN' },
    employee: { id: 'emp-1', companyId: 'company-1' },
  } as any;

  const dashboardsService = {
    create: jest.fn(),
    findAll: jest.fn(),
    getWidgetCatalog: jest.fn(),
    resolveWidgetData: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
    duplicate: jest.fn(),
    addWidget: jest.fn(),
    updateWidget: jest.fn(),
    removeWidget: jest.fn(),
    updateWidgetPositions: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new DashboardsController(dashboardsService as any);
  });

  it('creates dashboard with current user employee id', async () => {
    dashboardsService.create.mockResolvedValue({ id: 'dashboard-1' });

    const result = await controller.create(
      { name: 'HR Dashboard', companyId: 'company-1' } as any,
      user
    );

    expect(dashboardsService.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'HR Dashboard' }),
      { employeeId: 'emp-1', companyId: 'company-1', roleCode: 'HR_ADMIN' }
    );
    expect(result).toEqual({ id: 'dashboard-1' });
  });

  it('delegates dashboard list with company and owner context', async () => {
    dashboardsService.findAll.mockResolvedValue([]);

    await controller.findAll('company-1', undefined, user);

    expect(dashboardsService.findAll).toHaveBeenCalledWith(
      'company-1',
      {
        employeeId: 'emp-1',
        companyId: 'company-1',
        roleCode: 'HR_ADMIN',
      },
      false
    );
  });

  it('forwards the requested companyId to the service for reconciliation (SEC-M01)', async () => {
    dashboardsService.resolveWidgetData.mockResolvedValue({ value: 5 });

    await controller.getWidgetData('headcount', 'company-2', user);

    // The raw requested companyId is passed through so the service can reconcile
    // it against the actor's tenant (rejecting cross-company access) instead of
    // being silently honoured via `companyId || actor.companyId`.
    expect(dashboardsService.resolveWidgetData).toHaveBeenCalledWith(
      'headcount',
      { employeeId: 'emp-1', companyId: 'company-1', roleCode: 'HR_ADMIN' },
      'company-2'
    );
  });

  it('updates widget positions through service', async () => {
    dashboardsService.updateWidgetPositions.mockResolvedValue({ success: true });

    const result = await controller.updatePositions(
      'dashboard-1',
      {
        positions: [{ id: 'widget-1', position: { x: 0, y: 1 } }],
      },
      user
    );

    expect(dashboardsService.updateWidgetPositions).toHaveBeenCalledWith(
      'dashboard-1',
      [{ id: 'widget-1', position: { x: 0, y: 1 } }],
      {
        employeeId: 'emp-1',
        companyId: 'company-1',
        roleCode: 'HR_ADMIN',
      }
    );
    expect(result).toEqual({ success: true });
  });
});
