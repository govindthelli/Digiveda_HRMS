import { SoftDeleteService } from './soft-delete.service';

class TestSoftDeleteService extends SoftDeleteService<any> {
  protected readonly prisma: any;
  protected readonly modelName = 'TestModel';

  constructor(prisma: any) {
    super();
    this.prisma = prisma;
  }

  protected getModel() {
    return this.prisma.model;
  }
}

describe('SoftDeleteService', () => {
  let prisma: any;
  let service: TestSoftDeleteService;

  beforeEach(() => {
    prisma = {
      model: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        findUnique: jest.fn(),
        delete: jest.fn(),
        count: jest.fn(),
      },
    };

    service = new TestSoftDeleteService(prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should build where clause with and without deleted records', () => {
    expect((service as any).buildWhereClause({ id: '1' }, {})).toEqual({
      id: '1',
      deletedAt: null,
    });

    expect((service as any).buildWhereClause({ id: '1' }, { includeDeleted: true })).toEqual({
      id: '1',
    });
  });

  it('should find all and one record respecting includeDeleted option', async () => {
    prisma.model.findMany.mockResolvedValue([{ id: '1' }]);
    prisma.model.findFirst.mockResolvedValue({ id: '1' });

    await expect(service.findAll()).resolves.toEqual([{ id: '1' }]);
    expect(prisma.model.findMany).toHaveBeenCalledWith({
      where: { deletedAt: null },
    });

    await expect(service.findOne('1')).resolves.toEqual({ id: '1' });
    expect(prisma.model.findFirst).toHaveBeenCalledWith({
      where: { id: '1', deletedAt: null },
    });

    await service.findAll({ includeDeleted: true });
    await service.findOne('1', { includeDeleted: true });
    expect(prisma.model.findMany).toHaveBeenLastCalledWith({ where: {} });
    expect(prisma.model.findFirst).toHaveBeenLastCalledWith({ where: { id: '1' } });
  });

  it('should soft delete one and many records', async () => {
    prisma.model.findFirst.mockResolvedValue(null);
    await expect(service.softDelete('1')).rejects.toThrow(
      'TestModel with ID 1 not found or already deleted'
    );

    prisma.model.findFirst.mockResolvedValue({ id: '1' });
    prisma.model.update.mockResolvedValue({ id: '1', deletedAt: new Date() });
    await expect(service.softDelete('1')).resolves.toEqual(expect.objectContaining({ id: '1' }));

    prisma.model.updateMany.mockResolvedValue({ count: 2 });
    await expect(service.softDeleteMany(['1', '2'])).resolves.toEqual({ count: 2 });
    expect(prisma.model.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['1', '2'] }, deletedAt: null },
      })
    );
  });

  it('should restore one and many records', async () => {
    prisma.model.findFirst.mockResolvedValue(null);
    await expect(service.restore('1')).rejects.toThrow(
      'TestModel with ID 1 not found or not deleted'
    );

    prisma.model.findFirst.mockResolvedValue({ id: '1', deletedAt: new Date() });
    prisma.model.update.mockResolvedValue({ id: '1', deletedAt: null });
    await expect(service.restore('1')).resolves.toEqual({ id: '1', deletedAt: null });

    prisma.model.updateMany.mockResolvedValue({ count: 1 });
    await expect(service.restoreMany(['1'])).resolves.toEqual({ count: 1 });
    expect(prisma.model.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['1'] }, deletedAt: { not: null } },
      })
    );
  });

  it('should hard delete with not found guard', async () => {
    prisma.model.findUnique.mockResolvedValue(null);
    await expect(service.hardDelete('1')).rejects.toThrow('TestModel with ID 1 not found');

    prisma.model.findUnique.mockResolvedValue({ id: '1' });
    prisma.model.delete.mockResolvedValue({ id: '1' });
    await expect(service.hardDelete('1')).resolves.toEqual({ id: '1' });
    expect(prisma.model.delete).toHaveBeenCalledWith({ where: { id: '1' } });
  });

  it('should find deleted records, check deleted flag, and count', async () => {
    prisma.model.findMany.mockResolvedValue([{ id: '1' }]);
    await expect(service.findDeleted()).resolves.toEqual([{ id: '1' }]);
    expect(prisma.model.findMany).toHaveBeenCalledWith({
      where: { deletedAt: { not: null } },
      orderBy: { deletedAt: 'desc' },
    });

    prisma.model.findUnique.mockResolvedValue({ id: '1', deletedAt: new Date() });
    await expect(service.isDeleted('1')).resolves.toBe(true);

    prisma.model.findUnique.mockResolvedValue({ id: '2', deletedAt: null });
    await expect(service.isDeleted('2')).resolves.toBe(false);

    prisma.model.findUnique.mockResolvedValue(undefined);
    await expect(service.isDeleted('3')).resolves.toBe(true);

    prisma.model.count.mockResolvedValue(12);
    await expect(service.count()).resolves.toBe(12);
    expect(prisma.model.count).toHaveBeenCalledWith({ where: { deletedAt: null } });
  });
});
