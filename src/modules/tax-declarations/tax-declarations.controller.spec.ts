import { TaxDeclarationsController } from './tax-declarations.controller';
import { TaxDeclarationsService } from './tax-declarations.service';
import { PrismaService } from '../../common/prisma';

describe('TaxDeclarationsController', () => {
  let controller: TaxDeclarationsController;
  let service: jest.Mocked<
    Pick<
      TaxDeclarationsService,
      'create' | 'findByEmployee' | 'findById' | 'update' | 'findCurrentDeclaration'
    >
  >;
  let prisma: jest.Mocked<Pick<PrismaService, 'employee'>>;
  const adminReq = { user: { id: 'user-1', role: { code: 'HR_ADMIN' } } } as any;

  beforeEach(() => {
    service = {
      create: jest.fn(),
      findByEmployee: jest.fn(),
      findById: jest.fn(),
      update: jest.fn(),
      findCurrentDeclaration: jest.fn(),
    };

    prisma = {
      employee: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
      },
    } as any;

    controller = new TaxDeclarationsController(service as any, prisma as any);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should delegate create to service', async () => {
    const dto = { employeeId: 'emp-1', financialYear: '2025-26' } as any;
    service.create.mockResolvedValue({ id: 'decl-1' } as any);

    const result = await controller.create(dto, adminReq);

    expect(service.create).toHaveBeenCalledWith(dto);
    expect(result).toEqual({ id: 'decl-1' });
  });

  it('should use provided employeeId in findAllLegacy', async () => {
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue({ id: 'emp-1' });
    service.findByEmployee.mockResolvedValue([] as any);

    const result = await controller.findAllLegacy(adminReq, 'emp-2', '2025-26');

    expect(prisma.employee.findFirst).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
    expect(service.findByEmployee).toHaveBeenCalledWith('emp-2', '2025-26');
    expect(result).toEqual([]);
  });

  it('should resolve employee in findAllLegacy when employeeId is missing', async () => {
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue({ id: 'emp-1' });
    service.findByEmployee.mockResolvedValue([{ id: 'decl-1' }] as any);

    const result = await controller.findAllLegacy(
      { user: { id: 'user-1' } } as any,
      undefined,
      '2025-26'
    );

    expect(prisma.employee.findFirst).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
    expect(service.findByEmployee).toHaveBeenCalledWith('emp-1', '2025-26');
    expect(result).toEqual([{ id: 'decl-1' }]);
  });

  it('should delegate findById to service', async () => {
    service.findById.mockResolvedValue({ id: 'decl-1', employeeId: 'emp-1' } as any);

    const result = await controller.findById('decl-1', adminReq);

    expect(service.findById).toHaveBeenCalledWith('decl-1');
    expect(result).toEqual({ id: 'decl-1', employeeId: 'emp-1' });
  });

  it('should delegate update to service', async () => {
    const dto = { isNewRegime: true } as any;
    service.findById.mockResolvedValue({ id: 'decl-1', employeeId: 'emp-1' } as any);
    service.update.mockResolvedValue({ id: 'decl-1', isNewRegime: true } as any);

    const result = await controller.update('decl-1', adminReq, dto);

    expect(service.update).toHaveBeenCalledWith('decl-1', dto);
    expect(result).toEqual({ id: 'decl-1', isNewRegime: true });
  });

  it('should resolve employee and delegate getMyCurrentDeclaration to service', async () => {
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue({ id: 'emp-1' });
    service.findCurrentDeclaration.mockResolvedValue({ id: 'decl-1' } as any);

    const result = await controller.getMyCurrentDeclaration({ user: { id: 'user-1' } } as any);

    expect(prisma.employee.findFirst).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
    expect(service.findCurrentDeclaration).toHaveBeenCalledWith('emp-1');
    expect(result).toEqual({ id: 'decl-1' });
  });

  it('should block a tenant-scoped admin from reading a cross-company declaration', async () => {
    const scopedReq = {
      user: { id: 'user-1', role: { code: 'HR_ADMIN' }, companyId: 'company-A' },
    } as any;
    service.findById.mockResolvedValue({ id: 'decl-1', employeeId: 'emp-x' } as any);
    (prisma.employee.findUnique as jest.Mock).mockResolvedValue({ companyId: 'company-B' });

    await expect(controller.findById('decl-1', scopedReq)).rejects.toThrow(
      'Tax declaration not found'
    );
  });

  it('should block a tenant-scoped admin findByEmployee for a cross-company employee', async () => {
    const scopedReq = {
      user: { id: 'user-1', role: { code: 'FINANCE_ADMIN' }, companyId: 'company-A' },
    } as any;
    (prisma.employee.findUnique as jest.Mock).mockResolvedValue({ companyId: 'company-B' });

    await expect((controller as any).findByEmployee('emp-x', scopedReq, '2025-26')).rejects.toThrow(
      'Tax declaration not found'
    );
    expect(service.findByEmployee).not.toHaveBeenCalled();
  });
});
