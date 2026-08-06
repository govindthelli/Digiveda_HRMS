import { Test, TestingModule } from '@nestjs/testing';
import { EmployeesService } from './employees.service';
import { PrismaService } from '../../common/prisma';
import { FaceVerificationService } from './face-verification.service';
import { IdentityVerificationService } from './identity-verification.service';
import { NotificationsService } from '../notifications/notifications.service';
import { LettersService } from '../letters/letters.service';
import { AdminConfigService } from '../admin-config/admin-config.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import { ConflictException, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PaginatedResponseDto } from '../../common/dto';

jest.mock('bcrypt');

describe('EmployeesService', () => {
  let service: EmployeesService;
  let prisma: PrismaService;
  let transactionClient: any;

  const mockPrismaService = {
    $transaction: jest.fn(),
    company: {
      findUnique: jest.fn(),
    },
    employee: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
      groupBy: jest.fn(),
    },
    department: {
      findMany: jest.fn(),
    },
    leaveRequest: {
      findMany: jest.fn(),
    },
    attendance: {
      findMany: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    role: {
      findFirst: jest.fn(),
    },
    organizationUnit: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    employeeAddress: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      updateMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    employeeDocument: {
      findFirst: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
    },
    employeeBankAccount: {
      findFirst: jest.fn(),
      updateMany: jest.fn(),
      create: jest.fn(),
    },
    employeeAddressChange: {
      create: jest.fn(),
      findMany: jest.fn(),
    },
    employeeVerificationEvent: {
      create: jest.fn(),
    },
    employeeFamily: {
      create: jest.fn(),
    },
    employeeEducation: {
      create: jest.fn(),
    },
    employeeExperience: {
      create: jest.fn(),
    },
    employeeLifecycleEvent: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      update: jest.fn(),
    },
    employeeProfileChangeRequest: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      update: jest.fn(),
    },
    auditLog: {
      create: jest.fn(),
    },
  };
  const mockFaceVerificationService = {
    verifyWithOpenCv: jest.fn(),
  };
  const mockIdentityVerificationService = {
    verify: jest.fn(),
  };
  const mockNotificationsService = {
    sendSystemNotification: jest.fn(),
  };
  const mockLettersService = {
    generateLetter: jest.fn(),
  };
  const mockAdminConfigService = {
    getNumberingSchemes: jest.fn(),
    getSecurityPolicy: jest.fn(),
  };
  const mockWebhooksService = {
    emitEvent: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EmployeesService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
        {
          provide: FaceVerificationService,
          useValue: mockFaceVerificationService,
        },
        {
          provide: IdentityVerificationService,
          useValue: mockIdentityVerificationService,
        },
        {
          provide: NotificationsService,
          useValue: mockNotificationsService,
        },
        {
          provide: LettersService,
          useValue: mockLettersService,
        },
        {
          provide: AdminConfigService,
          useValue: mockAdminConfigService,
        },
        {
          provide: WebhooksService,
          useValue: mockWebhooksService,
        },
      ],
    }).compile();

    service = module.get<EmployeesService>(EmployeesService);
    prisma = module.get<PrismaService>(PrismaService);

    jest.clearAllMocks();
    mockFaceVerificationService.verifyWithOpenCv.mockResolvedValue({
      score: 0.95,
      isMatch: true,
      provider: 'OPENCV',
      liveness: {
        score: 0.9,
        isLive: true,
        threshold: 0.55,
        details: {},
      },
      details: {},
    });
    mockNotificationsService.sendSystemNotification.mockResolvedValue({
      emailSent: 0,
      smsSent: 0,
      errors: [],
    });
    mockIdentityVerificationService.verify.mockResolvedValue(null);
    mockAdminConfigService.getNumberingSchemes.mockResolvedValue({
      employeeCodeFormat: {},
    });
    mockAdminConfigService.getSecurityPolicy.mockResolvedValue({
      minPasswordLength: 8,
      requireUppercase: true,
      requireLowercase: true,
      requireNumber: true,
      requireSpecial: true,
    });
    mockWebhooksService.emitEvent.mockResolvedValue({
      success: true,
      data: { triggered: 0 },
    });
    mockPrismaService.company.findUnique.mockResolvedValue({ code: 'ACME' });

    transactionClient = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      company: mockPrismaService.company,
      employee: mockPrismaService.employee,
      user: mockPrismaService.user,
    };

    mockPrismaService.$transaction.mockImplementation(async (callback: any) =>
      callback(transactionClient)
    );
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('create', () => {
    const createEmployeeDto = {
      employeeCode: 'EMP001',
      companyId: 'company-1',
      firstName: 'John',
      lastName: 'Doe',
      workEmail: 'john.doe@example.com',
      createUserAccount: true,
      password: 'Password123!',
      roleId: 'role-1',
      dateOfJoining: new Date(),
      departmentId: 'dept-1',
    };

    const mockEmployee = {
      id: 'emp-1',
      employeeCode: 'EMP001',
      firstName: 'John',
      lastName: 'Doe',
      workEmail: 'john.doe@example.com',
      companyId: 'company-1',
      userId: 'user-1',
    };

    it('should create employee successfully without user account', async () => {
      const dtoWithoutUser = { ...createEmployeeDto, createUserAccount: false };
      mockPrismaService.employee.findFirst.mockResolvedValue(null);
      mockPrismaService.employee.create.mockResolvedValue(mockEmployee);

      const result = await service.create(dtoWithoutUser);

      expect(result).toBeDefined();
      expect(prisma.employee.findFirst).toHaveBeenCalledWith({
        where: { employeeCode: dtoWithoutUser.employeeCode, companyId: dtoWithoutUser.companyId },
      });
    });

    it('should auto-generate employee code when employeeCode is not provided', async () => {
      const currentYear = new Date().getFullYear();
      const dtoWithoutCode = {
        companyId: 'company-1',
        firstName: 'Jane',
        lastName: 'Doe',
        createUserAccount: false,
      } as any;

      mockPrismaService.employee.findMany.mockResolvedValue([
        { employeeCode: `ACME-${currentYear}-0007` },
      ]);
      mockPrismaService.employee.create.mockResolvedValue({
        ...mockEmployee,
        employeeCode: `ACME-${currentYear}-0008`,
      });

      const result = await service.create(dtoWithoutCode);

      expect(prisma.company.findUnique).toHaveBeenCalledWith({
        where: { id: 'company-1' },
        select: { code: true },
      });
      expect(transactionClient.$executeRaw).toHaveBeenCalledTimes(1);
      expect(prisma.employee.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            employeeCode: `ACME-${currentYear}-0008`,
          }),
        })
      );
      expect(result.employeeCode).toBe(`ACME-${currentYear}-0008`);
    });

    it('should create employee with user account', async () => {
      mockPrismaService.employee.findFirst.mockResolvedValue(null);
      mockPrismaService.user.findFirst.mockResolvedValue(null);
      mockPrismaService.role.findFirst.mockResolvedValue({ id: 'role-1' });
      (bcrypt.hash as jest.Mock).mockResolvedValue('hashed-password');
      mockPrismaService.user.create.mockResolvedValue({ id: 'user-1' });
      mockPrismaService.employee.create.mockResolvedValue(mockEmployee);

      const result = await service.create(createEmployeeDto);

      expect(bcrypt.hash).toHaveBeenCalledWith(createEmployeeDto.password, 10);
      expect(prisma.user.create).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('resolves businessUnitId to an active business-unit organization unit on employee create', async () => {
      mockPrismaService.employee.findFirst.mockResolvedValue(null);
      mockPrismaService.organizationUnit.findFirst.mockResolvedValue({
        id: 'bu-1',
        name: 'Enterprise SaaS',
      });
      mockPrismaService.employee.create.mockResolvedValue({
        ...mockEmployee,
        businessUnitId: 'bu-1',
        businessUnit: 'Enterprise SaaS',
      });

      await service.create({
        ...createEmployeeDto,
        createUserAccount: false,
        businessUnitId: 'bu-1',
      } as any);

      expect(mockPrismaService.organizationUnit.findFirst).toHaveBeenCalledWith({
        where: {
          id: 'bu-1',
          companyId: 'company-1',
          unitType: 'BUSINESS_UNIT',
          isActive: true,
        },
        select: { id: true, name: true, headcountLimit: true },
      });
      expect(prisma.employee.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            businessUnitId: 'bu-1',
            businessUnit: 'Enterprise SaaS',
          }),
        })
      );
    });

    it('should throw ConflictException if employee code already exists', async () => {
      mockPrismaService.employee.findFirst.mockResolvedValue(mockEmployee);

      await expect(service.create(createEmployeeDto)).rejects.toThrow(ConflictException);
    });

    it('should throw ConflictException if user email already exists', async () => {
      mockPrismaService.employee.findFirst.mockResolvedValue(null);
      mockPrismaService.user.findFirst.mockResolvedValue({ id: 'existing-user' });

      await expect(service.create(createEmployeeDto)).rejects.toThrow(ConflictException);
    });
  });

  describe('findAll', () => {
    const filterDto = {
      page: 1,
      limit: 10,
      sortBy: 'createdAt',
      sortOrder: 'desc' as const,
      isActive: true,
    };

    const mockEmployees = [
      {
        id: 'emp-1',
        employeeCode: 'EMP001',
        firstName: 'John',
        lastName: 'Doe',
        workEmail: 'john@example.com',
        department: { id: 'dept-1', name: 'IT', code: 'IT' },
      },
    ];

    it('should return paginated employees', async () => {
      mockPrismaService.employee.findMany.mockResolvedValue(mockEmployees);
      mockPrismaService.employee.count.mockResolvedValue(1);

      const result = await service.findAll(filterDto);

      expect(result).toBeInstanceOf(PaginatedResponseDto);
      expect(result.data).toEqual([
        expect.objectContaining({
          ...mockEmployees[0],
          tenureDays: null,
        }),
      ]);
      expect(result.total).toBe(1);
    });

    it('should filter employees by search term', async () => {
      const searchDto = { ...filterDto, search: 'John' };
      mockPrismaService.employee.findMany.mockResolvedValue(mockEmployees);
      mockPrismaService.employee.count.mockResolvedValue(1);

      await service.findAll(searchDto);

      expect(prisma.employee.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            OR: expect.arrayContaining([{ firstName: { contains: 'John', mode: 'insensitive' } }]),
          }),
        })
      );
    });

    it('should filter by department', async () => {
      const filterWithDept = { ...filterDto, departmentId: 'dept-1' };
      mockPrismaService.employee.findMany.mockResolvedValue(mockEmployees);
      mockPrismaService.employee.count.mockResolvedValue(1);

      await service.findAll(filterWithDept);

      expect(prisma.employee.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            departmentId: 'dept-1',
          }),
        })
      );
    });
  });

  describe('findOne', () => {
    const employeeId = 'emp-1';
    const mockEmployee = {
      id: employeeId,
      employeeCode: 'EMP001',
      firstName: 'John',
      lastName: 'Doe',
      company: { id: 'company-1', name: 'Acme Corp', code: 'ACME' },
      department: { id: 'dept-1', name: 'IT' },
      addresses: [],
      documents: [],
      bankAccounts: [],
    };

    it('should return employee by id with all relations', async () => {
      mockPrismaService.employee.findUnique.mockResolvedValue(mockEmployee);

      const result = await service.findOne(employeeId);

      expect(result).toEqual({
        ...mockEmployee,
        tenureDays: null,
      });
      expect(prisma.employee.findUnique).toHaveBeenCalledWith({
        where: { id: employeeId },
        include: expect.any(Object),
      });
    });

    it('should throw NotFoundException if employee not found', async () => {
      mockPrismaService.employee.findUnique.mockResolvedValue(null);

      await expect(service.findOne(employeeId)).rejects.toThrow(NotFoundException);
    });

    it('returns a privacy-masked colleague profile and omits sensitive PII for non-privileged viewers', async () => {
      mockPrismaService.employee.findUnique.mockResolvedValue({
        id: employeeId,
        employeeCode: 'EMP001',
        firstName: 'John',
        lastName: 'Doe',
        workEmail: 'john@acme.test',
        mobileWork: '+910000000000',
        showEmailInDirectory: false,
        showPhoneInDirectory: true,
        department: { id: 'dept-1', name: 'IT', code: 'IT' },
        bankAccounts: [{ id: 'bank-1' }],
        salaries: [{ id: 'sal-1' }],
        statutoryProfile: { id: 'stat-1' },
        documents: [{ id: 'doc-1' }],
        familyMembers: [{ id: 'fam-1' }],
      });

      const result: any = await service.findOne(employeeId, { canViewSensitive: false });

      // Sensitive PII must never reach a non-privileged colleague.
      expect(result.bankAccounts).toBeUndefined();
      expect(result.salaries).toBeUndefined();
      expect(result.statutoryProfile).toBeUndefined();
      expect(result.documents).toBeUndefined();
      expect(result.familyMembers).toBeUndefined();
      // Contact masked per the employee's directory privacy flags.
      expect(result.workEmail).toBeNull();
      expect(result.mobileWork).toBe('+910000000000');
      expect(result.department).toEqual({ id: 'dept-1', name: 'IT', code: 'IT' });
    });
  });

  describe('update', () => {
    const employeeId = 'emp-1';
    const mockEmployee = {
      id: employeeId,
      employeeCode: 'EMP001',
      companyId: 'company-1',
      firstName: 'John',
    };

    const updateDto = {
      firstName: 'Jane',
      lastName: 'Smith',
    };

    it('should update employee successfully', async () => {
      mockPrismaService.employee.findUnique.mockResolvedValue(mockEmployee);
      mockPrismaService.employee.update.mockResolvedValue({
        ...mockEmployee,
        ...updateDto,
      });

      const result = await service.update(employeeId, updateDto);

      expect(result).toBeDefined();
      expect(prisma.employee.update).toHaveBeenCalledWith({
        where: { id: employeeId },
        data: updateDto,
        include: expect.any(Object),
      });
    });

    it('should throw NotFoundException if employee not found', async () => {
      mockPrismaService.employee.findUnique.mockResolvedValue(null);

      await expect(service.update(employeeId, updateDto)).rejects.toThrow(NotFoundException);
    });

    it('should throw ConflictException if new employee code already exists', async () => {
      const updateWithCode = { ...updateDto, employeeCode: 'EMP002' };
      mockPrismaService.employee.findUnique.mockResolvedValue(mockEmployee);
      mockPrismaService.employee.findFirst.mockResolvedValue({
        id: 'emp-2',
        employeeCode: 'EMP002',
      });

      await expect(service.update(employeeId, updateWithCode)).rejects.toThrow(ConflictException);
    });
  });

  describe('remove', () => {
    const employeeId = 'emp-1';
    const mockEmployee = {
      id: employeeId,
      employeeCode: 'EMP001',
      userId: 'user-1',
    };

    it('should soft delete employee and deactivate user', async () => {
      mockPrismaService.employee.findUnique.mockResolvedValue(mockEmployee);
      mockPrismaService.employee.update.mockResolvedValue({
        ...mockEmployee,
        isActive: false,
      });
      mockPrismaService.user.update.mockResolvedValue({});

      const result = await service.remove(employeeId);

      expect(result).toEqual({ message: 'Employee deactivated successfully' });
      expect(prisma.employee.update).toHaveBeenCalledWith({
        where: { id: employeeId },
        data: { isActive: false },
      });
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: mockEmployee.userId },
        data: { isActive: false },
      });
    });

    it('should throw NotFoundException if employee not found', async () => {
      mockPrismaService.employee.findUnique.mockResolvedValue(null);

      await expect(service.remove(employeeId)).rejects.toThrow(NotFoundException);
    });
  });

  describe('getDirectory', () => {
    const companyId = 'company-1';
    const mockEmployees = [
      {
        id: 'emp-1',
        employeeCode: 'EMP001',
        firstName: 'John',
        lastName: 'Doe',
        department: { id: 'dept-1', name: 'IT' },
      },
    ];

    it('should return employee directory', async () => {
      mockPrismaService.employee.findMany.mockResolvedValue(mockEmployees);

      const result = await service.getDirectory(companyId);

      expect(result).toEqual([
        expect.objectContaining({
          ...mockEmployees[0],
          workEmail: null,
          mobileWork: null,
          skills: [],
        }),
      ]);
      expect(prisma.employee.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ companyId, isActive: true }),
          take: 500,
        })
      );
    });

    it('should filter directory by search', async () => {
      mockPrismaService.employee.findMany
        .mockResolvedValueOnce([{ id: 'emp-1' }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(mockEmployees);

      await service.getDirectory(companyId, 'John');

      expect(prisma.employee.findMany).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          where: expect.objectContaining({
            OR: expect.arrayContaining([{ firstName: { contains: 'John', mode: 'insensitive' } }]),
          }),
          select: { id: true },
        })
      );
      expect(prisma.employee.findMany).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({
          where: expect.objectContaining({
            id: { in: ['emp-1'] },
          }),
        })
      );
    });
  });

  describe('upsertAddress', () => {
    const employeeId = 'emp-1';
    const addressData = {
      type: 'CURRENT' as const,
      addressLine1: '123 Main St',
      city: 'New York',
      state: 'NY',
      pincode: '10001',
    };

    it('should create new address if not exists', async () => {
      mockPrismaService.employee.findUnique.mockResolvedValue({ id: employeeId });
      mockPrismaService.employeeAddress.findMany.mockResolvedValue([]);
      mockPrismaService.employeeAddress.create.mockResolvedValue({
        id: 'addr-1',
        ...addressData,
        isCurrent: true,
      });

      const result = await service.upsertAddress(employeeId, addressData);

      expect(result).toBeDefined();
      expect(prisma.employeeAddress.findMany).toHaveBeenCalledWith({
        where: { employeeId, type: 'CURRENT', isCurrent: true },
      });
      expect(prisma.employeeAddress.create).toHaveBeenCalled();
    });

    it('should replace existing current address when adding a new one for the same type', async () => {
      const existingAddress = { id: 'addr-1', ...addressData, isCurrent: true };
      mockPrismaService.employee.findUnique.mockResolvedValue({ id: employeeId });
      mockPrismaService.employeeAddress.findMany.mockResolvedValue([existingAddress]);
      mockPrismaService.employeeAddress.updateMany.mockResolvedValue({ count: 1 });
      mockPrismaService.employeeAddress.create.mockResolvedValue({
        id: 'addr-2',
        ...addressData,
        isCurrent: true,
      });
      mockPrismaService.employeeAddressChange.create.mockResolvedValue({ id: 'history-1' });

      const result = await service.upsertAddress(employeeId, addressData);

      expect(result).toBeDefined();
      expect(prisma.employeeAddress.updateMany).toHaveBeenCalledWith({
        where: { employeeId, type: 'CURRENT', isCurrent: true },
        data: { isCurrent: false },
      });
      expect(prisma.employeeAddress.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            employeeId,
            type: 'CURRENT',
            isCurrent: true,
          }),
        })
      );
    });

    it('should update an existing address when addressId is provided', async () => {
      const existingAddress = { id: 'addr-1', ...addressData, isCurrent: true };
      const updatedAddress = { ...existingAddress, city: 'Boston' };

      mockPrismaService.employee.findUnique.mockResolvedValue({ id: employeeId });
      mockPrismaService.employeeAddress.findFirst.mockResolvedValue(existingAddress);
      mockPrismaService.employeeAddress.update.mockResolvedValue(updatedAddress);
      mockPrismaService.employeeAddress.updateMany.mockResolvedValue({ count: 0 });
      mockPrismaService.employeeAddressChange.create.mockResolvedValue({ id: 'history-2' });

      const result = await service.upsertAddress(employeeId, {
        ...addressData,
        addressId: 'addr-1',
        city: 'Boston',
      });

      expect(result).toEqual(updatedAddress);
      expect(prisma.employeeAddress.findFirst).toHaveBeenCalledWith({
        where: { id: 'addr-1', employeeId },
      });
      expect(prisma.employeeAddress.update).toHaveBeenCalledWith({
        where: { id: 'addr-1' },
        data: expect.objectContaining({ city: 'Boston' }),
      });
    });

    it('should throw NotFoundException if employee not found', async () => {
      mockPrismaService.employee.findUnique.mockResolvedValue(null);

      await expect(service.upsertAddress(employeeId, addressData)).rejects.toThrow(
        NotFoundException
      );
    });
  });

  describe('getAddressHistory', () => {
    it('returns address change records ordered by latest first', async () => {
      mockPrismaService.employee.findUnique.mockResolvedValue({ id: 'emp-1' });
      mockPrismaService.employeeAddressChange.findMany.mockResolvedValue([
        { id: 'history-2' },
        { id: 'history-1' },
      ]);

      const result = await service.getAddressHistory('emp-1', 'CURRENT');

      expect(result).toEqual([{ id: 'history-2' }, { id: 'history-1' }]);
      expect(prisma.employeeAddressChange.findMany).toHaveBeenCalledWith({
        where: {
          address: {
            employeeId: 'emp-1',
            type: 'CURRENT',
          },
        },
        include: {
          address: {
            select: {
              id: true,
              type: true,
              addressLine1: true,
              city: true,
              state: true,
              country: true,
              pincode: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      });
    });
  });

  describe('getHeadcountStats', () => {
    const companyId = 'company-1';

    it('should return headcount statistics', async () => {
      mockPrismaService.employee.count
        .mockResolvedValueOnce(100)
        .mockResolvedValueOnce(80)
        .mockResolvedValueOnce(10)
        .mockResolvedValueOnce(5);
      mockPrismaService.employee.groupBy
        .mockResolvedValueOnce([{ departmentId: 'dept-1', _count: 50 }])
        .mockResolvedValueOnce([{ locationId: 'loc-1', _count: 60 }])
        .mockResolvedValueOnce([{ employmentType: 'FULL_TIME', _count: 70 }]);
      mockPrismaService.department.findMany.mockResolvedValue([
        { id: 'dept-1', name: 'Engineering' },
      ]);
      mockPrismaService.employee.findMany.mockResolvedValue([]);
      mockPrismaService.leaveRequest.findMany.mockResolvedValue([]);
      mockPrismaService.attendance.findMany.mockResolvedValue([]);

      const result = await service.getHeadcountStats(companyId);

      expect(result).toHaveProperty('total');
      expect(result).toHaveProperty('active');
      expect(result).toHaveProperty('byDepartment');
      expect(result.total).toBe(100);
      expect(result.active).toBe(80);
    });
  });

  describe('listBusinessUnits', () => {
    it('returns active assignable business units for a company', async () => {
      mockPrismaService.organizationUnit.findMany.mockResolvedValue([
        { id: 'bu-1', name: 'Enterprise SaaS', code: 'ENT' },
      ]);

      const result = await service.listBusinessUnits('company-1', 'ent');

      expect(result).toEqual([{ id: 'bu-1', name: 'Enterprise SaaS', code: 'ENT' }]);
      expect(mockPrismaService.organizationUnit.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            companyId: 'company-1',
            unitType: 'BUSINESS_UNIT',
            isActive: true,
          }),
          select: { id: true, name: true, code: true },
        })
      );
    });
  });

  describe('listCostCenters', () => {
    it('returns active assignable cost centers for a company', async () => {
      mockPrismaService.organizationUnit.findMany.mockResolvedValue([
        { id: 'cc-1', name: 'R&D', code: 'RND' },
      ]);

      const result = await service.listCostCenters('company-1', 'rnd');

      expect(result).toEqual([{ id: 'cc-1', name: 'R&D', code: 'RND' }]);
      expect(mockPrismaService.organizationUnit.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            companyId: 'company-1',
            unitType: 'COST_CENTER',
            isActive: true,
          }),
          select: { id: true, name: true, code: true },
        })
      );
    });
  });

  describe('exportToCsv', () => {
    it('exports employees to CSV with escaped values in paged batches', async () => {
      const originalBatchSize = process.env.EMPLOYEE_EXPORT_BATCH_SIZE;
      process.env.EMPLOYEE_EXPORT_BATCH_SIZE = '1';
      mockPrismaService.employee.findMany
        .mockResolvedValueOnce([
          {
            id: 'emp-1',
            employeeCode: 'EMP001',
            firstName: 'John',
            lastName: 'Doe',
            workEmail: 'john@example.com',
            employmentType: 'FULL_TIME',
            employmentStatus: 'ACTIVE',
            dateOfJoining: new Date('2026-01-15T00:00:00.000Z'),
            department: { name: 'R&D, Innovation' },
            designation: { name: 'Engineer "L2"' },
            location: { name: 'HQ', city: 'Delhi' },
          },
        ])
        .mockResolvedValueOnce([]);

      try {
        const csv = await service.exportToCsv({ companyId: 'company-1' } as any);

        expect(csv).toContain('Employee Code,First Name,Last Name');
        expect(csv).toContain('EMP001,John,Doe,john@example.com,FULL_TIME,ACTIVE,,,,,,2026-01-15');
        expect(csv).toContain('"R&D, Innovation"');
        expect(csv).toContain('"Engineer ""L2"""');
        expect(csv).toContain('HQ (Delhi)');
        expect(prisma.employee.findMany).toHaveBeenNthCalledWith(
          1,
          expect.objectContaining({
            skip: 0,
            take: 1,
          })
        );
        expect(prisma.employee.findMany).toHaveBeenNthCalledWith(
          2,
          expect.objectContaining({
            skip: 1,
            take: 1,
          })
        );
      } finally {
        if (originalBatchSize === undefined) {
          delete process.env.EMPLOYEE_EXPORT_BATCH_SIZE;
        } else {
          process.env.EMPLOYEE_EXPORT_BATCH_SIZE = originalBatchSize;
        }
      }
    });
  });

  describe('findByEmployeeCode', () => {
    it('queries employee by code and company with required relations', async () => {
      mockPrismaService.employee.findFirst.mockResolvedValue({ id: 'emp-1' });

      const result = await service.findByEmployeeCode('EMP001', 'company-1');

      expect(result).toEqual({ id: 'emp-1' });
      expect(prisma.employee.findFirst).toHaveBeenCalledWith({
        where: { employeeCode: 'EMP001', companyId: 'company-1' },
        include: {
          department: true,
          designation: true,
          location: true,
          businessUnitRef: true,
        },
      });
    });
  });

  describe('remove (additional branches)', () => {
    it('deactivates only employee when no linked user exists', async () => {
      mockPrismaService.employee.findUnique.mockResolvedValue({
        id: 'emp-1',
        userId: null,
      });
      mockPrismaService.employee.update.mockResolvedValue({});

      await service.remove('emp-1');

      expect(prisma.employee.update).toHaveBeenCalledWith({
        where: { id: 'emp-1' },
        data: { isActive: false },
      });
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });

  describe('getOrgChart', () => {
    const orgEmployees = [
      {
        id: 'mgr',
        employeeCode: 'EMP100',
        firstName: 'Manager',
        lastName: 'One',
        profilePhoto: null,
        reportingManagerId: null,
        designation: { name: 'Manager' },
        department: { name: 'IT' },
      },
      {
        id: 'rep1',
        employeeCode: 'EMP101',
        firstName: 'Rep',
        lastName: 'One',
        profilePhoto: null,
        reportingManagerId: 'mgr',
        designation: { name: 'Engineer' },
        department: { name: 'IT' },
      },
      {
        id: 'rep2',
        employeeCode: 'EMP102',
        firstName: 'Rep',
        lastName: 'Two',
        profilePhoto: null,
        reportingManagerId: 'rep1',
        designation: { name: 'Engineer' },
        department: { name: 'IT' },
      },
    ];

    it('returns root hierarchy when root employee is not provided', async () => {
      mockPrismaService.employee.findMany.mockResolvedValue(orgEmployees);

      const result = await service.getOrgChart('company-1');

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('mgr');
      expect(result[0].children[0].id).toBe('rep1');
      expect(result[0].children[0].children[0].id).toBe('rep2');
    });

    it('returns subtree when root employee id is provided', async () => {
      mockPrismaService.employee.findMany.mockResolvedValue(orgEmployees);

      const result = await service.getOrgChart('company-1', 'rep1');

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('rep1');
      expect(result[0].children[0].id).toBe('rep2');
    });
  });

  describe('getReportees', () => {
    it('returns direct reportees when direct=true', async () => {
      mockPrismaService.employee.findMany.mockResolvedValue([{ id: 'rep1' }]);

      const result = await service.getReportees('mgr', true);

      expect(result).toEqual([{ id: 'rep1' }]);
      expect(prisma.employee.findMany).toHaveBeenCalledWith({
        where: { reportingManagerId: 'mgr', isActive: true },
        select: expect.any(Object),
      });
    });

    it('returns recursive reportees when direct=false', async () => {
      // getReportees(direct=false) now walks the org tree breadth-first with a
      // batched `reportingManagerId: { in: frontier }` query (cycle-safe via a
      // visited set), then a final hydrate by `id: { in: [...] }`.
      const directReports: Record<string, Array<{ id: string }>> = {
        mgr: [{ id: 'rep1' }, { id: 'rep2' }],
        rep1: [{ id: 'rep1a' }],
        rep2: [],
        rep1a: [],
      };
      mockPrismaService.employee.findMany.mockImplementation(({ where }: any) => {
        const frontier = where?.reportingManagerId?.in;
        if (Array.isArray(frontier)) {
          return Promise.resolve(frontier.flatMap((id: string) => directReports[id] ?? []));
        }
        if (where?.id?.in)
          return Promise.resolve([{ id: 'rep1' }, { id: 'rep2' }, { id: 'rep1a' }]);
        return Promise.resolve([]);
      });

      const result = await service.getReportees('mgr', false);

      expect(result).toEqual([{ id: 'rep1' }, { id: 'rep2' }, { id: 'rep1a' }]);
      expect(prisma.employee.findMany).toHaveBeenLastCalledWith({
        where: { id: { in: ['rep1', 'rep2', 'rep1a'] } },
        select: expect.any(Object),
      });
    });
  });

  describe('addDocument/addBankAccount/addFamilyMember/addEducation/addExperience', () => {
    it('throws NotFoundException when employee is missing', async () => {
      mockPrismaService.employee.findUnique.mockResolvedValue(null);

      await expect(service.addDocument('emp-1', { documentType: 'OTHER' } as any)).rejects.toThrow(
        NotFoundException
      );
      await expect(
        service.addBankAccount('emp-1', {
          bankName: 'Bank',
          accountNumber: '1234',
          ifscCode: 'IFSC001',
        })
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.addFamilyMember('emp-1', {
          name: 'Parent',
          relationship: 'FATHER',
        })
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.addEducation('emp-1', {
          degree: 'B.Tech',
          institution: 'College',
        })
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.addExperience('emp-1', {
          companyName: 'Acme',
          designation: 'Engineer',
        })
      ).rejects.toThrow(NotFoundException);
    });

    it('creates related records when employee exists', async () => {
      mockPrismaService.employee.findUnique.mockResolvedValue({ id: 'emp-1' });
      mockPrismaService.employeeDocument.create.mockResolvedValue({ id: 'doc-1' });
      mockPrismaService.employeeBankAccount.updateMany.mockResolvedValue({});
      mockPrismaService.employeeBankAccount.create.mockResolvedValue({ id: 'bank-1' });
      mockPrismaService.employeeFamily.create.mockResolvedValue({ id: 'fam-1' });
      mockPrismaService.employeeEducation.create.mockResolvedValue({ id: 'edu-1' });
      mockPrismaService.employeeExperience.create.mockResolvedValue({ id: 'exp-1' });

      const document = await service.addDocument('emp-1', { documentType: 'OTHER' } as any);
      const bank = await service.addBankAccount('emp-1', {
        bankName: 'Bank',
        accountNumber: '1234',
        ifscCode: 'SBIN0001234',
        isPrimary: true,
      });
      const family = await service.addFamilyMember('emp-1', {
        name: 'Parent',
        relationship: 'FATHER',
      });
      const education = await service.addEducation('emp-1', {
        degree: 'B.Tech',
        institution: 'College',
      });
      const experience = await service.addExperience('emp-1', {
        companyName: 'Acme',
        designation: 'Engineer',
      });

      expect(document).toEqual({ id: 'doc-1' });
      expect(bank).toEqual({ id: 'bank-1' });
      expect(family).toEqual({ id: 'fam-1' });
      expect(education).toEqual({ id: 'edu-1' });
      expect(experience).toEqual({ id: 'exp-1' });
      expect(prisma.employeeBankAccount.updateMany).toHaveBeenCalledWith({
        where: { employeeId: 'emp-1' },
        data: { isPrimary: false },
      });
    });
  });

  describe('recordVerificationEvent', () => {
    it('records face verification and updates profile status', async () => {
      mockPrismaService.employee.findUnique.mockResolvedValue({
        id: 'emp-1',
        profilePhoto: '/uploads/reference-face.png',
      });
      mockPrismaService.$transaction.mockImplementation(async (callback: any) =>
        callback({
          employeeVerificationEvent: mockPrismaService.employeeVerificationEvent,
          employee: mockPrismaService.employee,
          employeeDocument: mockPrismaService.employeeDocument,
          employeeBankAccount: mockPrismaService.employeeBankAccount,
          employeeAddress: { updateMany: jest.fn() },
        })
      );
      mockPrismaService.employeeVerificationEvent.create.mockResolvedValue({
        id: 'verification-1',
      });
      mockPrismaService.employee.update.mockResolvedValue({ id: 'emp-1' });

      const result = await service.recordVerificationEvent('emp-1', {
        verificationType: 'FACE_MATCH' as any,
        referenceId: 'FACE-REF-001',
        payload: {
          probeImagePath: '/uploads/probe-face.png',
        },
      });

      expect(result).toEqual({ id: 'verification-1' });
      expect(mockFaceVerificationService.verifyWithOpenCv).toHaveBeenCalledWith({
        referenceImagePath: '/uploads/reference-face.png',
        probeImagePath: '/uploads/probe-face.png',
      });
      expect(mockPrismaService.employeeVerificationEvent.create).toHaveBeenCalled();
      expect(mockPrismaService.employee.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'emp-1' },
          data: expect.objectContaining({
            profileVerificationStatus: 'VERIFIED',
          }),
        })
      );
    });

    it('uses identity provider for PAN verification and updates document status', async () => {
      mockPrismaService.employee.findUnique.mockResolvedValue({ id: 'emp-1', profilePhoto: null });
      mockIdentityVerificationService.verify.mockResolvedValue({
        status: 'VERIFIED',
        score: 0.98,
        referenceId: 'PAN-TXN-001',
        provider: 'PAN_HTTP_PROVIDER',
        details: { matched: true },
      });
      mockPrismaService.employeeDocument.findFirst.mockResolvedValue({ id: 'doc-pan-1' });
      mockPrismaService.employeeDocument.update.mockResolvedValue({ id: 'doc-pan-1' });
      mockPrismaService.employeeVerificationEvent.create.mockResolvedValue({
        id: 'verification-pan-1',
      });
      mockPrismaService.$transaction.mockImplementation(async (callback: any) =>
        callback({
          employeeVerificationEvent: mockPrismaService.employeeVerificationEvent,
          employee: mockPrismaService.employee,
          employeeDocument: mockPrismaService.employeeDocument,
          employeeBankAccount: mockPrismaService.employeeBankAccount,
          employeeAddress: mockPrismaService.employeeAddress,
        })
      );

      const result = await service.recordVerificationEvent('emp-1', {
        verificationType: 'PAN_VERIFICATION' as any,
        payload: {
          documentId: 'doc-pan-1',
          panNumber: 'ABCDE1234F',
        },
      });

      expect(result).toEqual({ id: 'verification-pan-1' });
      expect(mockIdentityVerificationService.verify).toHaveBeenCalledWith(
        'PAN_VERIFICATION',
        expect.objectContaining({
          documentId: 'doc-pan-1',
          panNumber: 'ABCDE1234F',
        })
      );
      expect(mockPrismaService.employeeVerificationEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            referenceId: 'PAN-TXN-001',
            status: 'VERIFIED',
          }),
        })
      );
      expect(mockPrismaService.employeeDocument.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'doc-pan-1' },
          data: expect.objectContaining({
            isVerified: true,
            verificationStatus: 'VERIFIED',
            verificationSource: 'PAN_HTTP_PROVIDER',
            verificationReference: 'PAN-TXN-001',
          }),
        })
      );
    });

    it('falls back to primary bank account when accountId is not provided', async () => {
      mockPrismaService.employee.findUnique.mockResolvedValue({ id: 'emp-1', profilePhoto: null });
      mockIdentityVerificationService.verify.mockResolvedValue({
        status: 'VERIFIED',
        referenceId: 'BANK-TXN-002',
        provider: 'BANK_HTTP_PROVIDER',
      });
      mockPrismaService.employeeBankAccount.findFirst.mockResolvedValue({
        id: 'bank-1',
        accountNumber: '1234567890',
        ifscCode: 'SBIN0001234',
        bankName: 'State Bank',
      });
      mockPrismaService.employeeBankAccount.updateMany.mockResolvedValue({ count: 1 });
      mockPrismaService.employeeVerificationEvent.create.mockResolvedValue({
        id: 'verification-bank-1',
      });
      mockPrismaService.$transaction.mockImplementation(async (callback: any) =>
        callback({
          employeeVerificationEvent: mockPrismaService.employeeVerificationEvent,
          employee: mockPrismaService.employee,
          employeeDocument: mockPrismaService.employeeDocument,
          employeeBankAccount: mockPrismaService.employeeBankAccount,
          employeeAddress: mockPrismaService.employeeAddress,
        })
      );

      const result = await service.recordVerificationEvent('emp-1', {
        verificationType: 'BANK_ACCOUNT' as any,
        payload: {
          accountNumber: '1234567890',
        },
      });

      expect(result).toEqual({ id: 'verification-bank-1' });
      expect(mockPrismaService.employeeBankAccount.findFirst).toHaveBeenCalledWith({
        where: { employeeId: 'emp-1' },
        orderBy: [{ isPrimary: 'desc' }, { createdAt: 'desc' }],
      });
      expect(mockIdentityVerificationService.verify).toHaveBeenCalledWith(
        'BANK_ACCOUNT',
        expect.objectContaining({
          accountId: 'bank-1',
          accountNumber: '1234567890',
          ifscCode: 'SBIN0001234',
          bankName: 'State Bank',
        })
      );
      expect(mockPrismaService.employeeBankAccount.updateMany).toHaveBeenCalledWith({
        where: { id: 'bank-1', employeeId: 'emp-1' },
        data: expect.objectContaining({
          isVerified: true,
          verificationStatus: 'VERIFIED',
          verificationRef: 'BANK-TXN-002',
        }),
      });
    });
  });

  describe('lifecycle-event tenant scoping (Findings 1 & 2)', () => {
    it('forces the actor company into the where clause for listLifecycleEvents', async () => {
      mockPrismaService.employeeLifecycleEvent.findMany.mockResolvedValue([]);
      mockPrismaService.employeeLifecycleEvent.count.mockResolvedValue(0);

      // Client tries to widen scope by passing a different companyId; the
      // server-resolved scope must win.
      await service.listLifecycleEvents({ companyId: 'attacker-co' } as any, 'company-A');

      expect(mockPrismaService.employeeLifecycleEvent.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ employee: { companyId: 'company-A' } }),
        })
      );
    });

    it('only constrains sortBy to an allow-listed column for listLifecycleEvents', async () => {
      mockPrismaService.employeeLifecycleEvent.findMany.mockResolvedValue([]);
      mockPrismaService.employeeLifecycleEvent.count.mockResolvedValue(0);

      await service.listLifecycleEvents(
        { sortBy: 'employee.companyId; DROP', sortOrder: 'asc' } as any,
        'company-A'
      );

      expect(mockPrismaService.employeeLifecycleEvent.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ orderBy: { effectiveDate: 'asc' } })
      );
    });

    it('treats a cross-tenant lifecycle event as not found on review', async () => {
      mockPrismaService.employeeLifecycleEvent.findUnique.mockResolvedValue({
        id: 'evt-1',
        approvalStatus: 'PENDING',
        employee: { id: 'emp-1', companyId: 'company-B', dateOfJoining: null },
      });

      await expect(
        service.reviewLifecycleEvent(
          'evt-1',
          { decision: 'REJECTED' } as any,
          'approver-1',
          'company-A'
        )
      ).rejects.toThrow(NotFoundException);

      // No mutation / audit write may happen for a foreign-tenant record.
      expect(mockPrismaService.employeeLifecycleEvent.update).not.toHaveBeenCalled();
      expect(mockPrismaService.auditLog.create).not.toHaveBeenCalled();
    });
  });

  describe('profile-change-request tenant scoping & mass assignment (Findings 1, 2 & 3)', () => {
    it('forces the actor company into the where clause for listProfileChangeRequests', async () => {
      mockPrismaService.employeeProfileChangeRequest.findMany.mockResolvedValue([]);
      mockPrismaService.employeeProfileChangeRequest.count.mockResolvedValue(0);

      await service.listProfileChangeRequests({ companyId: 'attacker-co' } as any, 'company-A');

      expect(mockPrismaService.employeeProfileChangeRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ employee: { companyId: 'company-A' } }),
        })
      );
    });

    it('treats a cross-tenant change request as not found on review', async () => {
      mockPrismaService.employeeProfileChangeRequest.findUnique.mockResolvedValue({
        id: 'req-1',
        status: 'PENDING',
        section: 'PERSONAL_PROFILE',
        employeeId: 'emp-1',
        proposedData: { firstName: 'Mallory' },
        employee: { companyId: 'company-B' },
      });

      await expect(
        service.reviewProfileChangeRequest(
          'req-1',
          { decision: 'REJECTED' } as any,
          'approver-1',
          'company-A'
        )
      ).rejects.toThrow(NotFoundException);

      expect(mockPrismaService.employeeProfileChangeRequest.update).not.toHaveBeenCalled();
      expect(mockPrismaService.auditLog.create).not.toHaveBeenCalled();
    });

    it('strips privileged fields from proposedData when applying an approved PERSONAL_PROFILE change', async () => {
      mockPrismaService.employeeProfileChangeRequest.findUnique.mockResolvedValue({
        id: 'req-1',
        status: 'PENDING',
        section: 'PERSONAL_PROFILE',
        employeeId: 'emp-1',
        // payBand/gradeId/userId/isActive must NOT reach employee.update.
        proposedData: {
          firstName: 'Alice',
          payBand: 'L7',
          gradeId: 'grade-exec',
          userId: 'someone-else',
          isActive: true,
          employmentStatus: 'ACTIVE',
        },
        employee: { companyId: 'company-A' },
      });
      mockPrismaService.employeeProfileChangeRequest.update.mockResolvedValue({
        id: 'req-1',
        employee: { companyId: 'company-A' },
      });

      const tx = {
        employee: { update: jest.fn().mockResolvedValue({ id: 'emp-1' }) },
        employeeProfileChangeRequest: mockPrismaService.employeeProfileChangeRequest,
        auditLog: mockPrismaService.auditLog,
      };
      mockPrismaService.$transaction.mockImplementationOnce(async (callback: any) => callback(tx));

      await service.reviewProfileChangeRequest(
        'req-1',
        { decision: 'APPROVED' } as any,
        'approver-1',
        'company-A'
      );

      expect(tx.employee.update).toHaveBeenCalledWith({
        where: { id: 'emp-1' },
        data: { firstName: 'Alice' },
      });
      const appliedData = tx.employee.update.mock.calls[0][0].data;
      expect(appliedData).not.toHaveProperty('payBand');
      expect(appliedData).not.toHaveProperty('gradeId');
      expect(appliedData).not.toHaveProperty('userId');
      expect(appliedData).not.toHaveProperty('isActive');
      expect(appliedData).not.toHaveProperty('employmentStatus');
    });
  });
});
