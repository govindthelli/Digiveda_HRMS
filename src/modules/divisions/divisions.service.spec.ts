import { ConflictException, NotFoundException } from '@nestjs/common';
import { DivisionsService } from './divisions.service';

describe('DivisionsService', () => {
  let service: DivisionsService;
  let prisma: any;

  beforeEach(() => {
    prisma = {
      division: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
    };

    service = new DivisionsService(prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create division and enforce uniqueness/parent validation', async () => {
    prisma.division.findFirst.mockResolvedValue({ id: 'existing' });
    await expect(
      service.create({ companyId: 'company-1', code: 'DIV-1', name: 'Engineering' } as any)
    ).rejects.toBeInstanceOf(ConflictException);

    prisma.division.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    await expect(
      service.create({
        companyId: 'company-1',
        code: 'DIV-1',
        name: 'Engineering',
        parentId: 'parent-missing',
      } as any)
    ).rejects.toBeInstanceOf(NotFoundException);

    prisma.division.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'parent-1' });
    prisma.division.create.mockResolvedValue({ id: 'div-1' });
    await expect(
      service.create({
        companyId: 'company-1',
        code: 'DIV-1',
        name: 'Engineering',
        parentId: 'parent-1',
      } as any)
    ).resolves.toEqual({ id: 'div-1' });
  });

  it('should return paginated divisions list', async () => {
    prisma.division.findMany.mockResolvedValue([{ id: 'div-1' }, { id: 'div-2' }]);
    prisma.division.count.mockResolvedValue(12);

    const result = await service.findAll('company-1', {
      page: 2,
      limit: 5,
      search: 'Eng',
      sortBy: 'name',
      sortOrder: 'asc',
    } as any);

    expect(result.data).toEqual([{ id: 'div-1' }, { id: 'div-2' }]);
    expect(result.total).toBe(12);
    expect(result.page).toBe(2);
    expect(result.limit).toBe(5);
    expect(result.totalPages).toBe(3);
    expect(result.hasNextPage).toBe(true);
    expect(result.hasPrevPage).toBe(true);
  });

  it('should find one division and throw when missing', async () => {
    prisma.division.findUnique.mockResolvedValue(null);
    await expect(service.findOne('missing')).rejects.toBeInstanceOf(NotFoundException);

    prisma.division.findUnique.mockResolvedValue({ id: 'div-1' });
    await expect(service.findOne('div-1')).resolves.toEqual({ id: 'div-1' });
  });

  it('should build hierarchical division tree', async () => {
    prisma.division.findMany.mockResolvedValue([
      { id: 'root-1', parentId: null, name: 'Root', _count: { employees: 1 } },
      { id: 'child-1', parentId: 'root-1', name: 'Child', _count: { employees: 2 } },
      { id: 'root-2', parentId: null, name: 'Another Root', _count: { employees: 0 } },
    ]);

    const tree = await service.getTree('company-1');
    expect(tree).toHaveLength(2);
    const firstRoot = tree.find((node: any) => node.id === 'root-1');
    expect(firstRoot.children).toHaveLength(1);
    expect(firstRoot.children[0].id).toBe('child-1');
  });

  it('should update division with validation guards', async () => {
    prisma.division.findUnique.mockResolvedValue(null);
    await expect(service.update('missing', { name: 'x' } as any)).rejects.toBeInstanceOf(
      NotFoundException
    );

    prisma.division.findUnique.mockResolvedValue({ id: 'div-1' });
    await expect(service.update('div-1', { parentId: 'div-1' } as any)).rejects.toBeInstanceOf(
      ConflictException
    );

    prisma.division.update.mockResolvedValue({ id: 'div-1', name: 'Updated' });
    await expect(service.update('div-1', { name: 'Updated' } as any)).resolves.toEqual({
      id: 'div-1',
      name: 'Updated',
    });
  });

  it('should remove division by soft-delete or hard-delete based on dependencies', async () => {
    prisma.division.findUnique.mockResolvedValue(null);
    await expect(service.remove('missing')).rejects.toBeInstanceOf(NotFoundException);

    prisma.division.findUnique.mockResolvedValue({
      id: 'div-1',
      _count: { employees: 1, children: 0 },
    });
    prisma.division.update.mockResolvedValue({ id: 'div-1', isActive: false });
    await expect(service.remove('div-1')).resolves.toEqual({ id: 'div-1', isActive: false });

    prisma.division.findUnique.mockResolvedValue({
      id: 'div-2',
      _count: { employees: 0, children: 0 },
    });
    prisma.division.delete.mockResolvedValue({ id: 'div-2' });
    await expect(service.remove('div-2')).resolves.toEqual({
      message: 'Division deleted successfully',
    });
  });
});
