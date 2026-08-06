import { Test, TestingModule } from '@nestjs/testing';
import { ShiftsService } from './shifts.service';
import { PrismaService } from '../../common/prisma';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';

describe('ShiftsService', () => {
  let service: ShiftsService;
  let prisma: PrismaService;

  const mockPrismaService = {
    shift: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    employeeShift: {
      updateMany: jest.fn(),
      create: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    shiftSwapRequest: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    shiftBidRequest: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    employee: {
      findUnique: jest.fn(),
    },
    $transaction: jest.fn(async (cb: (tx: typeof mockPrismaService) => unknown) =>
      cb(mockPrismaService)
    ),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [ShiftsService, { provide: PrismaService, useValue: mockPrismaService }],
    }).compile();

    service = module.get<ShiftsService>(ShiftsService);
    prisma = module.get<PrismaService>(PrismaService);
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('create', () => {
    const createDto = {
      name: 'General Shift',
      code: 'GEN',
      companyId: 'company-1',
      startTime: '09:00',
      endTime: '18:00',
      gracePeriodMinutes: 15,
      minimumWorkingHours: 8,
    };

    it('should create shift successfully', async () => {
      mockPrismaService.shift.findUnique.mockResolvedValue(null);
      mockPrismaService.shift.create.mockResolvedValue({
        id: 'shift-1',
        ...createDto,
      });

      const result = await service.create(createDto);

      expect(result).toBeDefined();
      expect(result.code).toBe(createDto.code);
    });

    it('should throw ConflictException if code already exists', async () => {
      mockPrismaService.shift.findUnique.mockResolvedValue({
        id: 'shift-1',
        code: createDto.code,
      });

      await expect(service.create(createDto)).rejects.toThrow(ConflictException);
    });
  });

  describe('findAll', () => {
    const companyId = 'company-1';
    const mockShifts = [
      {
        id: 'shift-1',
        name: 'General Shift',
        code: 'GEN',
        _count: { employeeShifts: 50 },
      },
      {
        id: 'shift-2',
        name: 'Night Shift',
        code: 'NIGHT',
        _count: { employeeShifts: 20 },
      },
    ];

    it('should return all active shifts', async () => {
      mockPrismaService.shift.findMany.mockResolvedValue(mockShifts);

      const result = await service.findAll(companyId);

      expect(result).toEqual(mockShifts);
      expect(result.length).toBe(2);
    });
  });

  describe('findOne', () => {
    const shiftId = 'shift-1';
    const mockShift = {
      id: shiftId,
      name: 'General Shift',
      employeeShifts: [],
    };

    it('should return shift by id', async () => {
      mockPrismaService.shift.findUnique.mockResolvedValue(mockShift);

      const result = await service.findOne(shiftId);

      expect(result).toEqual(mockShift);
    });

    it('should throw NotFoundException if shift not found', async () => {
      mockPrismaService.shift.findUnique.mockResolvedValue(null);

      await expect(service.findOne(shiftId)).rejects.toThrow(NotFoundException);
    });
  });

  describe('update', () => {
    const shiftId = 'shift-1';
    const updateDto = { name: 'Updated Shift', gracePeriodMinutes: 30 };

    it('should update shift successfully', async () => {
      mockPrismaService.shift.findUnique.mockResolvedValue({ id: shiftId });
      mockPrismaService.shift.update.mockResolvedValue({
        id: shiftId,
        ...updateDto,
      });

      const result = await service.update(shiftId, updateDto);

      expect(result).toBeDefined();
      expect(prisma.shift.update).toHaveBeenCalled();
    });

    it('should throw NotFoundException if shift not found', async () => {
      mockPrismaService.shift.findUnique.mockResolvedValue(null);

      await expect(service.update(shiftId, updateDto)).rejects.toThrow(NotFoundException);
    });
  });

  describe('remove', () => {
    const shiftId = 'shift-1';

    it('should soft delete shift', async () => {
      mockPrismaService.shift.findUnique.mockResolvedValue({ id: shiftId });
      mockPrismaService.shift.update.mockResolvedValue({
        id: shiftId,
        isActive: false,
      });

      const result = await service.remove(shiftId);

      expect(result.isActive).toBe(false);
    });
  });

  describe('assignToEmployee', () => {
    const assignDto = {
      shiftId: 'shift-1',
      employeeId: 'emp-1',
      effectiveFrom: new Date(),
    };

    it('should assign shift to employee', async () => {
      mockPrismaService.employeeShift.updateMany.mockResolvedValue({ count: 1 });
      mockPrismaService.employeeShift.create.mockResolvedValue({
        id: 'es-1',
        ...assignDto,
        isActive: true,
        shift: { id: 'shift-1', name: 'General Shift' },
        employee: { id: 'emp-1', firstName: 'John', lastName: 'Doe' },
      });

      const result = await service.assignToEmployee(assignDto);

      expect(result).toBeDefined();
      expect(result.isActive).toBe(true);
      expect(prisma.employeeShift.updateMany).toHaveBeenCalled();
    });
  });

  describe('getEmployeeCurrentShift', () => {
    const employeeId = 'emp-1';

    it('should return current shift for employee', async () => {
      const mockShift = { id: 'shift-1', name: 'General Shift' };
      mockPrismaService.employeeShift.findFirst.mockResolvedValue({
        shift: mockShift,
      });

      const result = await service.getEmployeeCurrentShift(employeeId);

      expect(result).toEqual(mockShift);
    });

    it('should return null if no shift assigned', async () => {
      mockPrismaService.employeeShift.findFirst.mockResolvedValue(null);

      const result = await service.getEmployeeCurrentShift(employeeId);

      expect(result).toBeNull();
    });
  });

  describe('bulkAssignShift', () => {
    it('should assign shift to multiple employees', async () => {
      const shiftId = 'shift-1';
      const employeeIds = ['emp-1', 'emp-2', 'emp-3'];
      const effectiveFrom = new Date();

      mockPrismaService.employeeShift.updateMany.mockResolvedValue({ count: 1 });
      mockPrismaService.employeeShift.create.mockResolvedValue({
        id: 'es-1',
        shiftId,
        isActive: true,
      });

      const result = await service.bulkAssignShift(shiftId, employeeIds, effectiveFrom);

      expect(result.length).toBe(employeeIds.length);
    });
  });

  describe('security: cross-tenant calendar/employees scoping', () => {
    const tenantUser = {
      role: { code: 'HR_ADMIN' },
      employee: { id: 'hr-1', companyId: 'company-1' },
      companyId: 'company-1',
    } as any;

    it('getShiftEmployees rejects a shift outside the actor tenant as NotFound', async () => {
      // Shift belongs to another company → assertShiftRequestInTenant rejects it.
      mockPrismaService.shift.findUnique.mockResolvedValue({
        id: 'shift-foreign',
        companyId: 'company-2',
      });

      await expect(
        service.getShiftEmployees('shift-foreign', tenantUser)
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(mockPrismaService.employeeShift.findMany).not.toHaveBeenCalled();
    });

    it('getShiftCalendar rejects a foreign companyId as Forbidden', async () => {
      await expect(
        service.getShiftCalendar(
          'company-2',
          new Date('2026-03-01'),
          new Date('2026-03-31'),
          tenantUser
        )
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(mockPrismaService.employeeShift.findMany).not.toHaveBeenCalled();
    });
  });

  describe('security: swap/bid approval actor + tenant scoping', () => {
    const managerUser = {
      role: { code: 'MANAGER' },
      employee: { id: 'mgr-1', companyId: 'company-1' },
    } as any;

    it('rejects cross-company swap approval and never mutates the roster', async () => {
      mockPrismaService.shiftSwapRequest.findUnique.mockResolvedValue({
        id: 'swap-1',
        status: 'PENDING',
        requesterEmployeeId: 'emp-9',
      });
      mockPrismaService.employee.findUnique.mockResolvedValue({
        id: 'emp-9',
        companyId: 'company-2',
        reportingManagerId: null,
        secondaryManagerId: null,
        hrPartnerId: null,
        skipLevelManagerId: null,
      });

      await expect(
        service.approveSwapRequest('swap-1', 'forged-approver', 'ok', managerUser)
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(mockPrismaService.shiftSwapRequest.update).not.toHaveBeenCalled();
      expect(mockPrismaService.employeeShift.create).not.toHaveBeenCalled();
    });

    it('uses the JWT approver (ignoring the body approverId) when the manager manages the requester', async () => {
      mockPrismaService.shiftBidRequest.findUnique.mockResolvedValue({
        id: 'bid-1',
        status: 'PENDING',
        employeeId: 'emp-2',
        shiftId: 'shift-1',
        bidDate: new Date('2026-03-01'),
      });
      mockPrismaService.employee.findUnique.mockResolvedValue({
        id: 'emp-2',
        companyId: 'company-1',
        reportingManagerId: 'mgr-1',
        secondaryManagerId: null,
        hrPartnerId: null,
        skipLevelManagerId: null,
      });
      mockPrismaService.shiftBidRequest.update.mockResolvedValue({ id: 'bid-1' });
      mockPrismaService.employeeShift.updateMany.mockResolvedValue({ count: 1 });
      mockPrismaService.employeeShift.create.mockResolvedValue({ id: 'es-1' });

      await service.approveBidRequest('bid-1', 'forged-approver', 'ok', managerUser);

      expect(mockPrismaService.shiftBidRequest.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ approverId: 'mgr-1' }) })
      );
    });
  });

  describe('createBidRequest', () => {
    const employeeUser = {
      role: { code: 'EMPLOYEE' },
      employee: { id: 'emp-1', companyId: 'company-1' },
    } as any;

    const bidDto = {
      employeeId: 'emp-1',
      shiftId: 'shift-1',
      bidDate: new Date('2026-03-01'),
    };

    it('rejects a non-existent shiftId as NotFound instead of hitting the FK (P2003 → 500)', async () => {
      // Tenant scope check passes vacuously for the bidder, but the referenced
      // shift does not exist; without an explicit lookup the insert would trip
      // shift_bid_requests_shiftId_fkey and 500.
      mockPrismaService.employee.findUnique.mockResolvedValue({
        id: 'emp-1',
        companyId: 'company-1',
      });
      mockPrismaService.shift.findUnique.mockResolvedValue(null);

      await expect(service.createBidRequest(bidDto, employeeUser)).rejects.toBeInstanceOf(
        NotFoundException
      );
      expect(mockPrismaService.shiftBidRequest.create).not.toHaveBeenCalled();
    });

    it('rejects an empty shiftId as BadRequest', async () => {
      mockPrismaService.employee.findUnique.mockResolvedValue({
        id: 'emp-1',
        companyId: 'company-1',
      });

      await expect(
        service.createBidRequest({ ...bidDto, shiftId: '' }, employeeUser)
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mockPrismaService.shiftBidRequest.create).not.toHaveBeenCalled();
    });

    it('creates the bid request when the shift exists', async () => {
      mockPrismaService.employee.findUnique.mockResolvedValue({
        id: 'emp-1',
        companyId: 'company-1',
      });
      mockPrismaService.shift.findUnique.mockResolvedValue({
        id: 'shift-1',
        companyId: 'company-1',
      });
      mockPrismaService.shiftBidRequest.create.mockResolvedValue({
        id: 'bid-1',
        employeeId: 'emp-1',
        shiftId: 'shift-1',
      });

      const result = await service.createBidRequest(bidDto, employeeUser);

      expect(result).toEqual(expect.objectContaining({ id: 'bid-1' }));
      expect(mockPrismaService.shiftBidRequest.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ employeeId: 'emp-1', shiftId: 'shift-1' }),
        })
      );
    });
  });
});
