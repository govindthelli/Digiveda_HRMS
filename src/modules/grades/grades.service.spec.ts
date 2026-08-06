import { Test, TestingModule } from '@nestjs/testing';
import { GradesService } from './grades.service';
import { PrismaService } from '../../common/prisma';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { PaginatedResponseDto } from '../../common/dto';

describe('GradesService', () => {
  let service: GradesService;
  let prisma: PrismaService;

  const mockPrismaService = {
    grade: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      count: jest.fn(),
    },
    gradeChangeRequest: {
      count: jest.fn(),
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    employee: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [GradesService, { provide: PrismaService, useValue: mockPrismaService }],
    }).compile();

    service = module.get<GradesService>(GradesService);
    prisma = module.get<PrismaService>(PrismaService);
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('create', () => {
    const createDto = {
      name: 'Senior Level',
      code: 'L4',
      level: 4,
      companyId: 'company-1',
    };

    it('should create grade successfully', async () => {
      mockPrismaService.grade.findFirst.mockResolvedValue(null);
      mockPrismaService.grade.create.mockResolvedValue({
        id: 'grade-1',
        ...createDto,
      });

      const result = await service.create(createDto);

      expect(result).toBeDefined();
      expect(result.code).toBe(createDto.code);
    });

    it('should throw ConflictException if code already exists', async () => {
      mockPrismaService.grade.findFirst.mockResolvedValue({ id: 'grade-1' });

      await expect(service.create(createDto)).rejects.toThrow(ConflictException);
    });
  });

  describe('findAll', () => {
    const paginationDto = { page: 1, limit: 10, sortBy: 'level', sortOrder: 'asc' as const };
    const mockGrades = [
      {
        id: 'grade-1',
        name: 'Senior Level',
        code: 'L4',
        level: 4,
        _count: { employees: 50, designations: 5 },
      },
    ];

    it('should return paginated grades', async () => {
      mockPrismaService.grade.findMany.mockResolvedValue(mockGrades);
      mockPrismaService.grade.count.mockResolvedValue(1);

      const result = await service.findAll('company-1', paginationDto);

      expect(result).toBeInstanceOf(PaginatedResponseDto);
      expect(result.data).toEqual(mockGrades);
    });
  });

  describe('findOne', () => {
    const gradeId = 'grade-1';
    const mockGrade = {
      id: gradeId,
      name: 'Senior Level',
      code: 'L4',
      designations: [],
      _count: { employees: 50 },
    };

    it('should return grade by id', async () => {
      mockPrismaService.grade.findUnique.mockResolvedValue(mockGrade);
      mockPrismaService.gradeChangeRequest.count.mockResolvedValue(0);

      const result = await service.findOne(gradeId);

      expect(result).toEqual({
        ...mockGrade,
        pendingGradeChangeRequests: 0,
      });
    });

    it('should throw NotFoundException if grade not found', async () => {
      mockPrismaService.grade.findUnique.mockResolvedValue(null);

      await expect(service.findOne(gradeId)).rejects.toThrow(NotFoundException);
    });
  });

  describe('update', () => {
    const gradeId = 'grade-1';
    const updateDto = { name: 'Lead Level', description: 'Updated' };

    it('should update grade successfully', async () => {
      mockPrismaService.grade.findUnique.mockResolvedValue({ id: gradeId });
      mockPrismaService.grade.update.mockResolvedValue({
        id: gradeId,
        ...updateDto,
      });

      const result = await service.update(gradeId, updateDto);

      expect(result).toBeDefined();
      expect(prisma.grade.update).toHaveBeenCalled();
    });

    it('should throw NotFoundException if grade not found', async () => {
      mockPrismaService.grade.findUnique.mockResolvedValue(null);

      await expect(service.update(gradeId, updateDto)).rejects.toThrow(NotFoundException);
    });
  });

  describe('remove', () => {
    const gradeId = 'grade-1';

    it('should soft delete grade with employees', async () => {
      mockPrismaService.grade.findUnique.mockResolvedValue({
        id: gradeId,
        _count: { employees: 10 },
      });
      mockPrismaService.grade.update.mockResolvedValue({
        id: gradeId,
        isActive: false,
      });

      const result = await service.remove(gradeId);

      expect(result.isActive).toBe(false);
    });

    it('should hard delete grade without employees', async () => {
      mockPrismaService.grade.findUnique.mockResolvedValue({
        id: gradeId,
        _count: { employees: 0 },
      });
      mockPrismaService.grade.delete.mockResolvedValue({ id: gradeId });

      const result = await service.remove(gradeId);

      expect(result).toEqual({ message: 'Grade deleted successfully' });
    });

    it('should throw NotFoundException if grade not found', async () => {
      mockPrismaService.grade.findUnique.mockResolvedValue(null);

      await expect(service.remove(gradeId)).rejects.toThrow(NotFoundException);
    });
  });
});
