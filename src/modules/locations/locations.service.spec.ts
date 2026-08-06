import { Test, TestingModule } from '@nestjs/testing';
import { LocationsService } from './locations.service';
import { PrismaService } from '../../common/prisma';
import { ConflictException, NotFoundException } from '@nestjs/common';

describe('LocationsService', () => {
  let service: LocationsService;
  let prisma: PrismaService;

  const mockPrismaService = {
    location: {
      create: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      count: jest.fn(),
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [LocationsService, { provide: PrismaService, useValue: mockPrismaService }],
    }).compile();

    service = module.get<LocationsService>(LocationsService);
    prisma = module.get<PrismaService>(PrismaService);
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('create', () => {
    it('should create a location successfully', async () => {
      const createDto = { name: 'HQ', code: 'HQ', companyId: 'company-1', city: 'Bangalore' };
      mockPrismaService.location.findFirst.mockResolvedValue(null);
      mockPrismaService.location.create.mockResolvedValue({ id: 'loc-1', ...createDto });

      const result = await service.create(createDto);

      expect(result).toBeDefined();
      expect(prisma.location.create).toHaveBeenCalled();
    });

    it('should throw ConflictException if code already exists', async () => {
      const createDto = { name: 'HQ', code: 'HQ', companyId: 'company-1' };
      mockPrismaService.location.findFirst.mockResolvedValue({ id: 'loc-1' });

      await expect(service.create(createDto)).rejects.toThrow(ConflictException);
    });
  });

  describe('findAll', () => {
    it('should return paginated locations', async () => {
      const mockLocations = [{ id: 'loc-1', name: 'HQ' }];
      mockPrismaService.location.findMany.mockResolvedValue(mockLocations);
      mockPrismaService.location.count.mockResolvedValue(1);

      const result = await service.findAll('company-1', { page: 1, limit: 10 });

      expect(result).toBeDefined();
    });
  });

  describe('findOne', () => {
    it('should return location by id', async () => {
      const mockLocation = { id: 'loc-1', name: 'HQ' };
      mockPrismaService.location.findFirst.mockResolvedValue(mockLocation);

      const result = await service.findOne('loc-1', { companyId: 'company-1' });

      expect(result).toEqual(mockLocation);
    });

    it('should throw NotFoundException if not found', async () => {
      mockPrismaService.location.findFirst.mockResolvedValue(null);

      await expect(service.findOne('loc-1', { companyId: 'company-1' })).rejects.toThrow(
        NotFoundException
      );
    });
  });

  describe('update', () => {
    it('should update location successfully', async () => {
      mockPrismaService.location.findFirst.mockResolvedValue({ id: 'loc-1' });
      mockPrismaService.location.update.mockResolvedValue({ id: 'loc-1', name: 'Updated HQ' });

      const result = await service.update(
        'loc-1',
        { name: 'Updated HQ' },
        { companyId: 'company-1' }
      );

      expect(result).toBeDefined();
    });

    it('should throw NotFoundException when updating unknown location', async () => {
      mockPrismaService.location.findFirst.mockResolvedValue(null);

      await expect(
        service.update('missing', { name: 'x' } as any, { companyId: 'company-1' })
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('remove', () => {
    it('should soft delete location', async () => {
      mockPrismaService.location.findFirst.mockResolvedValue({
        id: 'loc-1',
        _count: { employees: 1 },
      });
      mockPrismaService.location.update.mockResolvedValue({ id: 'loc-1', isActive: false });

      const result = await service.remove('loc-1', { companyId: 'company-1' });

      expect(result).toBeDefined();
    });

    it('should hard delete location when no employees are linked', async () => {
      mockPrismaService.location.findFirst.mockResolvedValue({
        id: 'loc-2',
        _count: { employees: 0 },
      });
      mockPrismaService.location.delete.mockResolvedValue({ id: 'loc-2' });

      const result = await service.remove('loc-2', { companyId: 'company-1' });

      expect(mockPrismaService.location.delete).toHaveBeenCalledWith({ where: { id: 'loc-2' } });
      expect(result).toEqual({ message: 'Location deleted successfully' });
    });

    it('should throw NotFoundException when removing unknown location', async () => {
      mockPrismaService.location.findFirst.mockResolvedValue(null);

      await expect(service.remove('missing', { companyId: 'company-1' })).rejects.toThrow(
        NotFoundException
      );
    });
  });
});
