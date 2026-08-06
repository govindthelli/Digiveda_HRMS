import { AuditLogsController } from './audit-logs.controller';
import { AuditLogsService } from './audit-logs.service';

describe('AuditLogsController', () => {
  let controller: AuditLogsController;
  let service: jest.Mocked<AuditLogsService>;
  const companyUser = {
    id: 'user-1',
    role: { code: 'HR_ADMIN' },
    employee: { id: 'emp-1', companyId: 'company-1' },
  } as any;
  const superAdminUser = {
    id: 'super-1',
    role: { code: 'SUPER_ADMIN' },
  } as any;

  beforeEach(() => {
    service = {
      findAll: jest.fn(),
      findByEntity: jest.fn(),
      getAuditReport: jest.fn(),
      getRetentionPolicySummary: jest.fn(),
      applyRetentionPolicy: jest.fn(),
    } as any;

    controller = new AuditLogsController(service);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should find all audit logs', async () => {
    const paginationDto = { page: 1, limit: 10, module: 'users', action: 'CREATE' };
    service.findAll.mockResolvedValue({ data: [], total: 0 });

    await controller.findAll(paginationDto, companyUser);

    expect(service.findAll).toHaveBeenCalledWith({ ...paginationDto, companyId: 'company-1' });
  });

  it('should find audit logs by entity', async () => {
    service.findByEntity.mockResolvedValue([]);

    await controller.findByEntity('Employee', 'emp-1', undefined, companyUser);

    expect(service.findByEntity).toHaveBeenCalledWith('Employee', 'emp-1', 'company-1');
  });

  it('should handle filtering by module', async () => {
    const filters = { page: 1, limit: 10, module: 'employees' };
    service.findAll.mockResolvedValue({ data: [], total: 0 });

    await controller.findAll(filters, companyUser);

    expect(service.findAll).toHaveBeenCalledWith({ ...filters, companyId: 'company-1' });
  });

  it('should handle filtering by action', async () => {
    const filters = { page: 1, limit: 10, action: 'UPDATE' };
    service.findAll.mockResolvedValue({ data: [], total: 0 });

    await controller.findAll(filters, companyUser);

    expect(service.findAll).toHaveBeenCalledWith({ ...filters, companyId: 'company-1' });
  });

  it('should handle filtering by userId', async () => {
    const filters = { page: 1, limit: 10, userId: 'user-1' };
    service.findAll.mockResolvedValue({ data: [], total: 0 });

    await controller.findAll(filters, companyUser);

    expect(service.findAll).toHaveBeenCalledWith({ ...filters, companyId: 'company-1' });
  });

  it('should get aggregate audit report', async () => {
    service.getAuditReport.mockResolvedValue({ totalEvents: 1 } as any);

    await controller.getReport(
      undefined,
      'employees',
      'UPDATE',
      'user-1',
      '2026-01-01',
      '2026-01-31',
      companyUser
    );

    expect(service.getAuditReport).toHaveBeenCalledWith({
      companyId: 'company-1',
      module: 'employees',
      action: 'UPDATE',
      userId: 'user-1',
      fromDate: '2026-01-01',
      toDate: '2026-01-31',
    });
  });

  it('should get retention policy summary', async () => {
    service.getRetentionPolicySummary.mockResolvedValue({ retentionDays: 2555 } as any);

    await controller.getRetentionPolicy(365, undefined, companyUser);

    expect(service.getRetentionPolicySummary).toHaveBeenCalledWith(365, 'company-1');
  });

  it('should apply retention policy', async () => {
    service.applyRetentionPolicy.mockResolvedValue({ deletedCount: 0 } as any);

    await controller.applyRetentionPolicy({ retentionDays: 180, dryRun: true }, superAdminUser);

    expect(service.applyRetentionPolicy).toHaveBeenCalledWith({
      companyId: undefined,
      retentionDays: 180,
      dryRun: true,
    });
  });
});
