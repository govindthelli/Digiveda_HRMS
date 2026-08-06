import { Test, TestingModule } from '@nestjs/testing';
import { DepartmentsService } from './departments.service';
import { PrismaService } from '../../common/prisma';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { PaginatedResponseDto } from '../../common/dto';

describe('DepartmentsService', () => {
  let service: DepartmentsService;
  let prisma: PrismaService;

  const mockPrismaService = {
    department: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      count: jest.fn(),
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [DepartmentsService, { provide: PrismaService, useValue: mockPrismaService }],
    }).compile();

    service = module.get<DepartmentsService>(DepartmentsService);
    prisma = module.get<PrismaService>(PrismaService);
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('create', () => {
    const createDto = {
      name: 'Engineering',
      code: 'ENG',
      companyId: 'company-1',
      parentId: null,
    };

    it('should create department successfully', async () => {
      mockPrismaService.department.findFirst.mockResolvedValue(null);
      mockPrismaService.department.create.mockResolvedValue({
        id: 'dept-1',
        ...createDto,
      });

      const result = await service.create(createDto);

      expect(result).toBeDefined();
      expect(prisma.department.create).toHaveBeenCalled();
    });

    it('should throw ConflictException if code already exists', async () => {
      mockPrismaService.department.findFirst.mockResolvedValue({ id: 'dept-1' });

      await expect(service.create(createDto)).rejects.toThrow(ConflictException);
    });

    it('should throw NotFoundException if parent not found', async () => {
      const withParent = { ...createDto, parentId: 'parent-1' };
      mockPrismaService.department.findFirst.mockResolvedValue(null);
      mockPrismaService.department.findUnique.mockResolvedValue(null);

      await expect(service.create(withParent)).rejects.toThrow(NotFoundException);
    });
  });

  describe('findAll', () => {
    const paginationDto = { page: 1, limit: 10, sortBy: 'name', sortOrder: 'asc' as const };

    it('should return paginated departments', async () => {
      mockPrismaService.department.findMany.mockResolvedValue([]);
      mockPrismaService.department.count.mockResolvedValue(0);

      const result = await service.findAll('company-1', paginationDto);

      expect(result).toBeInstanceOf(PaginatedResponseDto);
    });

    it('should coerce string pagination values before calling prisma', async () => {
      mockPrismaService.department.findMany.mockResolvedValue([]);
      mockPrismaService.department.count.mockResolvedValue(0);

      await service.findAll('company-1', {
        page: '1' as unknown as number,
        limit: '100' as unknown as number,
        sortBy: 'name',
        sortOrder: 'asc',
      });

      expect(prisma.department.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 0,
          take: 100,
        })
      );
    });
  });

  describe('findOne', () => {
    it('should return department by id', async () => {
      const mockDept = { id: 'dept-1', name: 'Engineering' };
      mockPrismaService.department.findUnique.mockResolvedValue(mockDept);

      const result = await service.findOne('dept-1');

      expect(result).toEqual(mockDept);
    });

    it('should throw NotFoundException if not found', async () => {
      mockPrismaService.department.findUnique.mockResolvedValue(null);

      await expect(service.findOne('dept-1')).rejects.toThrow(NotFoundException);
    });
  });

  describe('getTree', () => {
    it('should return hierarchical department tree', async () => {
      const mockDepts = [
        {
          id: 'dept-1',
          name: 'Engineering',
          parentId: null,
          head: null,
          _count: { employees: 10 },
        },
        { id: 'dept-2', name: 'Backend', parentId: 'dept-1', head: null, _count: { employees: 5 } },
      ];
      mockPrismaService.department.findMany.mockResolvedValue(mockDepts);

      const result = await service.getTree('company-1');

      expect(Array.isArray(result)).toBe(true);
      expect(result.length).toBeGreaterThan(0);
    });
  });

  describe('update', () => {
    it('should update department successfully', async () => {
      const mockDept = { id: 'dept-1', code: 'ENG', companyId: 'company-1' };
      mockPrismaService.department.findUnique.mockResolvedValue(mockDept);
      mockPrismaService.department.findFirst.mockResolvedValue(null);
      mockPrismaService.department.update.mockResolvedValue(mockDept);

      const result = await service.update('dept-1', { name: 'Engineering Dept' });

      expect(result).toBeDefined();
    });

    it('should throw NotFoundException if department not found', async () => {
      mockPrismaService.department.findUnique.mockResolvedValue(null);

      await expect(service.update('dept-1', {})).rejects.toThrow(NotFoundException);
    });

    it('should throw ConflictException for circular parent reference', async () => {
      const mockDept = { id: 'dept-1', code: 'ENG' };
      mockPrismaService.department.findUnique.mockResolvedValue(mockDept);

      await expect(service.update('dept-1', { parentId: 'dept-1' })).rejects.toThrow(
        ConflictException
      );
    });
  });

  describe('remove', () => {
    it('should soft delete department with children/employees', async () => {
      const mockDept = { id: 'dept-1', _count: { employees: 5, children: 2 } };
      mockPrismaService.department.findUnique.mockResolvedValue(mockDept);
      mockPrismaService.department.update.mockResolvedValue({
        ...mockDept,
        isActive: false,
      });

      const result = await service.remove('dept-1');

      expect(result.isActive).toBe(false);
    });

    it('should hard delete department without children/employees', async () => {
      const mockDept = { id: 'dept-1', _count: { employees: 0, children: 0 } };
      mockPrismaService.department.findUnique.mockResolvedValue(mockDept);
      mockPrismaService.department.delete.mockResolvedValue(mockDept);

      const result = await service.remove('dept-1');

      expect(result).toEqual({ message: 'Department deleted successfully' });
    });

    it('should throw NotFoundException if department not found', async () => {
      mockPrismaService.department.findUnique.mockResolvedValue(null);

      await expect(service.remove('dept-1')).rejects.toThrow(NotFoundException);
    });
  });
});
