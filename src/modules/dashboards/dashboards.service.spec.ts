import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { DashboardsService } from './dashboards.service';

describe('DashboardsService', () => {
  let service: DashboardsService;
  const actor = {
    employeeId: 'owner-1',
    companyId: 'company-1',
    roleCode: 'HR_ADMIN',
  } as any;

  const prisma = {
    customDashboard: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    dashboardWidget: {
      createMany: jest.fn(),
      create: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    employee: {
      count: jest.fn(),
      groupBy: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    service = new DashboardsService(prisma as any);
  });

  it('creates and lists dashboards', async () => {
    prisma.customDashboard.create.mockResolvedValue({ id: 'dashboard-1' });
    prisma.customDashboard.findMany.mockResolvedValue([{ id: 'dashboard-1' }]);

    const created = await service.create(
      {
        name: 'Executive',
        companyId: 'company-1',
      } as any,
      actor
    );

    const listed = await service.findAll('company-1', actor);

    expect(created.id).toBe('dashboard-1');
    expect(listed).toEqual([{ id: 'dashboard-1' }]);
  });

  it('throws NotFoundException when dashboard is missing', async () => {
    prisma.customDashboard.findUnique.mockResolvedValue(null);

    await expect(service.findOne('missing-dashboard', actor)).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('updates and removes dashboard after existence check', async () => {
    jest
      .spyOn(service as any, 'findDashboardForManagement')
      .mockResolvedValueOnce({ id: 'dashboard-1' } as any)
      .mockResolvedValueOnce({ id: 'dashboard-1' } as any);

    prisma.customDashboard.update.mockResolvedValue({ id: 'dashboard-1', name: 'Updated' });
    prisma.customDashboard.delete.mockResolvedValue({ id: 'dashboard-1' });

    const updated = await service.update('dashboard-1', { name: 'Updated' } as any, actor);
    const removed = await service.remove('dashboard-1', actor);

    expect(updated.name).toBe('Updated');
    expect(removed.id).toBe('dashboard-1');
  });

  it('duplicates dashboard and widgets', async () => {
    jest
      .spyOn(service, 'findOne')
      .mockResolvedValueOnce({
        id: 'dashboard-source',
        name: 'Executive',
        description: 'Source dashboard',
        layout: { type: 'grid' },
        companyId: 'company-1',
        widgets: [
          {
            id: 'widget-1',
            title: 'Headcount',
            widgetType: 'kpi_card',
            dataSource: 'headcount',
            config: {},
            position: { x: 0, y: 0 },
            size: { w: 3, h: 2 },
            refreshInterval: 300,
          },
        ],
      } as any)
      .mockResolvedValueOnce({
        id: 'dashboard-copy',
        widgets: [],
      } as any);

    prisma.customDashboard.create.mockResolvedValue({ id: 'dashboard-copy' });
    prisma.dashboardWidget.createMany.mockResolvedValue({ count: 1 });

    const result = await service.duplicate('dashboard-source', actor);

    expect(prisma.customDashboard.create).toHaveBeenCalled();
    expect(prisma.dashboardWidget.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([expect.objectContaining({ title: 'Headcount' })]),
      })
    );
    expect(result).toEqual(expect.objectContaining({ id: 'dashboard-copy' }));
  });

  it('skips widget copy when source has no widgets', async () => {
    jest
      .spyOn(service, 'findOne')
      .mockResolvedValueOnce({
        id: 'dashboard-source',
        name: 'Empty',
        description: null,
        layout: { type: 'grid' },
        companyId: 'company-1',
        widgets: [],
      } as any)
      .mockResolvedValueOnce({ id: 'dashboard-copy', widgets: [] } as any);

    prisma.customDashboard.create.mockResolvedValue({ id: 'dashboard-copy' });

    const result = await service.duplicate('dashboard-source', actor);

    expect(result.id).toBe('dashboard-copy');
    expect(prisma.dashboardWidget.createMany).not.toHaveBeenCalled();
  });

  it('manages widgets and positions', async () => {
    jest
      .spyOn(service as any, 'findDashboardForManagement')
      .mockResolvedValue({ id: 'dashboard-1' } as any);
    prisma.dashboardWidget.findUnique
      .mockResolvedValueOnce({ id: 'widget-1', dashboardId: 'dashboard-1' })
      .mockResolvedValueOnce({ id: 'widget-1', dashboardId: 'dashboard-1' });
    prisma.dashboardWidget.findMany.mockResolvedValue([{ id: 'widget-1' }, { id: 'widget-2' }]);
    prisma.dashboardWidget.create.mockResolvedValue({ id: 'widget-1' });
    prisma.dashboardWidget.update.mockResolvedValue({ id: 'widget-1', title: 'Updated' });
    prisma.dashboardWidget.delete.mockResolvedValue({ id: 'widget-1' });
    prisma.$transaction.mockResolvedValue([]);

    const added = await service.addWidget(
      {
        dashboardId: 'dashboard-1',
        title: 'Headcount',
        widgetType: 'kpi_card',
        dataSource: 'headcount',
        config: {},
        position: { x: 0, y: 0 },
        size: { w: 3, h: 2 },
        refreshInterval: 300,
      } as any,
      actor
    );

    const updated = await service.updateWidget('widget-1', { title: 'Updated' } as any, actor);
    const removed = await service.removeWidget('widget-1', actor);

    const result = await service.updateWidgetPositions(
      'dashboard-1',
      [
        { id: 'widget-1', position: { x: 0, y: 0 } },
        { id: 'widget-2', position: { x: 3, y: 0 } },
      ],
      actor
    );

    expect(added.id).toBe('widget-1');
    expect(updated.title).toBe('Updated');
    expect(removed.id).toBe('widget-1');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ success: true });
  });

  describe('resolveWidgetData tenant scoping (SEC-M01)', () => {
    it('rejects a tenant user requesting a foreign companyId', async () => {
      await expect(
        service.resolveWidgetData('headcount', actor, 'company-2')
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.employee.count).not.toHaveBeenCalled();
    });

    it('scopes widget data to the actor company when no companyId is supplied', async () => {
      prisma.employee.count.mockResolvedValue(7);

      const result = await service.resolveWidgetData('headcount', actor);

      expect(prisma.employee.count).toHaveBeenCalledWith({
        where: { companyId: 'company-1', isActive: true },
      });
      expect(result).toEqual(expect.objectContaining({ dataSource: 'headcount', value: 7 }));
    });

    it('scopes widget data to the actor company when a matching companyId is supplied', async () => {
      prisma.employee.count.mockResolvedValue(3);

      await service.resolveWidgetData('headcount', actor, 'company-1');

      expect(prisma.employee.count).toHaveBeenCalledWith({
        where: { companyId: 'company-1', isActive: true },
      });
    });
  });

  it('returns widget catalog', () => {
    const catalog = service.getWidgetCatalog();

    expect(catalog.length).toBeGreaterThan(5);
    expect(catalog.some(w => w.type === 'kpi_card')).toBe(true);
  });

  it('exposes geo_visualization widget for spec 16.4 coverage', () => {
    const catalog = service.getWidgetCatalog();
    const geo = catalog.find(w => w.type === 'geo_visualization');

    expect(geo).toBeDefined();
    expect(geo?.dataSources).toEqual(
      expect.arrayContaining(['workforce_geo', 'workforce_by_country'])
    );
  });
});
