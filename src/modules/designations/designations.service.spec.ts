import { Test, TestingModule } from '@nestjs/testing';
import { DesignationsService } from './designations.service';
import { PrismaService } from '../../common/prisma';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PaginatedResponseDto } from '../../common/dto';

describe('DesignationsService', () => {
  let service: DesignationsService;
  let prisma: PrismaService;

  const mockPrismaService = {
    designation: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      count: jest.fn(),
    },
    grade: {
      findFirst: jest.fn(),
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [DesignationsService, { provide: PrismaService, useValue: mockPrismaService }],
    }).compile();

    service = module.get<DesignationsService>(DesignationsService);
    prisma = module.get<PrismaService>(PrismaService);
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('create', () => {
    const createDto = {
      name: 'Senior Engineer',
      code: 'SE',
      companyId: 'company-1',
      gradeId: 'grade-1',
    };

    it('should create designation successfully', async () => {
      mockPrismaService.designation.findFirst.mockResolvedValue(null);
      mockPrismaService.grade.findFirst.mockResolvedValue({ id: 'grade-1' });
      mockPrismaService.designation.create.mockResolvedValue({
        id: 'desig-1',
        ...createDto,
        grade: { id: 'grade-1', name: 'Senior' },
      });

      const result = await service.create(createDto);

      expect(result).toBeDefined();
      expect(result.code).toBe(createDto.code);
      expect(mockPrismaService.grade.findFirst).toHaveBeenCalledWith({
        where: { id: 'grade-1', companyId: 'company-1', isActive: true },
        select: { id: true },
      });
    });

    it('should throw ConflictException if code already exists', async () => {
      mockPrismaService.designation.findFirst.mockResolvedValue({
        id: 'desig-1',
      });

      await expect(service.create(createDto)).rejects.toThrow(ConflictException);
    });

    it('should reject a grade that does not belong to the company', async () => {
      mockPrismaService.designation.findFirst.mockResolvedValue(null);
      mockPrismaService.grade.findFirst.mockResolvedValue(null);

      await expect(service.create(createDto)).rejects.toThrow(BadRequestException);
      expect(mockPrismaService.designation.create).not.toHaveBeenCalled();
    });
  });

  describe('findAll', () => {
    const paginationDto = { page: 1, limit: 10, sortBy: 'name', sortOrder: 'asc' as const };
    const mockDesignations = [
      {
        id: 'desig-1',
        name: 'Senior Engineer',
        code: 'SE',
        grade: { id: 'grade-1', name: 'Senior' },
        _count: { employees: 10 },
      },
    ];

    it('should return paginated designations', async () => {
      mockPrismaService.designation.findMany.mockResolvedValue(mockDesignations);
      mockPrismaService.designation.count.mockResolvedValue(1);

      const result = await service.findAll('company-1', paginationDto);

      expect(result).toBeInstanceOf(PaginatedResponseDto);
      expect(result.data).toEqual(mockDesignations);
    });

    it('should filter designations by search', async () => {
      const searchDto = { ...paginationDto, search: 'Engineer' };
      mockPrismaService.designation.findMany.mockResolvedValue(mockDesignations);
      mockPrismaService.designation.count.mockResolvedValue(1);

      await service.findAll('company-1', searchDto);

      expect(prisma.designation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            OR: expect.arrayContaining([{ name: { contains: 'Engineer', mode: 'insensitive' } }]),
          }),
        })
      );
    });
  });

  describe('findOne', () => {
    const designationId = 'desig-1';
    const mockDesignation = {
      id: designationId,
      name: 'Senior Engineer',
      grade: { id: 'grade-1', name: 'Senior' },
      _count: { employees: 10 },
    };

    it('should return designation by id', async () => {
      mockPrismaService.designation.findUnique.mockResolvedValue(mockDesignation);

      const result = await service.findOne(designationId);

      expect(result).toEqual(mockDesignation);
    });

    it('should throw NotFoundException if designation not found', async () => {
      mockPrismaService.designation.findUnique.mockResolvedValue(null);

      await expect(service.findOne(designationId)).rejects.toThrow(NotFoundException);
    });
  });

  describe('update', () => {
    const designationId = 'desig-1';
    const updateDto = { name: 'Lead Engineer', description: 'Updated' };

    it('should update designation successfully', async () => {
      mockPrismaService.designation.findUnique.mockResolvedValue({
        id: designationId,
      });
      mockPrismaService.designation.update.mockResolvedValue({
        id: designationId,
        ...updateDto,
      });

      const result = await service.update(designationId, updateDto);

      expect(result).toBeDefined();
      expect(prisma.designation.update).toHaveBeenCalled();
    });

    it('should throw NotFoundException if designation not found', async () => {
      mockPrismaService.designation.findUnique.mockResolvedValue(null);

      await expect(service.update(designationId, updateDto)).rejects.toThrow(NotFoundException);
    });
  });

  describe('remove', () => {
    const designationId = 'desig-1';

    it('should soft delete designation with employees', async () => {
      mockPrismaService.designation.findUnique.mockResolvedValue({
        id: designationId,
        _count: { employees: 5 },
      });
      mockPrismaService.designation.update.mockResolvedValue({
        id: designationId,
        isActive: false,
      });

      const result = await service.remove(designationId);

      expect(result.isActive).toBe(false);
    });

    it('should hard delete designation without employees', async () => {
      mockPrismaService.designation.findUnique.mockResolvedValue({
        id: designationId,
        _count: { employees: 0 },
      });
      mockPrismaService.designation.delete.mockResolvedValue({
        id: designationId,
      });

      const result = await service.remove(designationId);

      expect(result).toEqual({ message: 'Designation deleted successfully' });
    });

    it('should throw NotFoundException if designation not found', async () => {
      mockPrismaService.designation.findUnique.mockResolvedValue(null);

      await expect(service.remove(designationId)).rejects.toThrow(NotFoundException);
    });
  });
});
