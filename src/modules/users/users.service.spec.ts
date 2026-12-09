import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PaginatedResponseDto } from '../../common/dto';
import { PrismaService } from '../../common/prisma';
import { AdminConfigService } from '../admin-config/admin-config.service';
import { UsersService } from './users.service';

jest.mock('bcrypt');

describe('UsersService', () => {
  let service: UsersService;
  let prisma: any;

  const mockPrismaService = {
    $transaction: jest.fn(),
    user: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    role: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
    },
    employee: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    refreshToken: {
      updateMany: jest.fn(),
    },
    auditLog: {
      create: jest.fn(),
    },
  };

  const mockAdminConfigService = {
    getSecurityPolicy: jest.fn(),
    getDefaultSecurityPolicy: jest.fn(),
  };

  beforeEach(async () => {
    mockPrismaService.$transaction.mockImplementation(async (callback: any) =>
      callback(mockPrismaService)
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: AdminConfigService, useValue: mockAdminConfigService },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
    prisma = module.get<PrismaService>(PrismaService);

    jest.clearAllMocks();
    mockPrismaService.$transaction.mockImplementation(async (callback: any) =>
      callback(mockPrismaService)
    );
    mockAdminConfigService.getSecurityPolicy.mockResolvedValue({
      minPasswordLength: 12,
      requireUppercase: true,
      requireLowercase: true,
      requireNumber: true,
      requireSpecial: true,
      passwordExpiryDays: 90,
      passwordHistoryCount: 5,
    });
    mockAdminConfigService.getDefaultSecurityPolicy.mockResolvedValue({
      minPasswordLength: 12,
      requireUppercase: true,
      requireLowercase: true,
      requireNumber: true,
      requireSpecial: true,
      passwordExpiryDays: 90,
      passwordHistoryCount: 5,
    });
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('create', () => {
    it('creates a user linked to an employee record', async () => {
      mockPrismaService.role.findFirst.mockResolvedValue({
        id: 'role-1',
        code: 'EMPLOYEE',
        isSystem: false,
        companyId: 'company-1',
        permissions: [],
      });
      mockPrismaService.employee.findFirst.mockResolvedValue({
        id: 'emp-1',
        companyId: 'company-1',
        userId: null,
        workEmail: null,
      });
      mockPrismaService.user.create.mockResolvedValue({ id: 'user-1' });
      mockPrismaService.user.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({
        id: 'user-1',
        email: 'test@example.com',
        role: { id: 'role-1', name: 'HR Admin', code: 'HR_ADMIN', permissions: [] },
        employee: {
          id: 'emp-1',
          firstName: 'A',
          lastName: 'B',
          employeeCode: 'EMP001',
          companyId: 'company-1',
          company: { id: 'company-1', name: 'Acme', code: 'ACME' },
        },
      });
      (bcrypt.hash as jest.Mock).mockResolvedValue('hashed-password');

      const result = await service.create(
        {
          email: 'test@example.com',
          password: 'Password123!',
          roleId: 'role-1',
          employeeId: 'emp-1',
        },
        { companyId: 'company-1' }
      );

      expect(prisma.user.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          email: 'test@example.com',
          roleId: 'role-1',
          password: 'hashed-password',
          passwordHistory: [],
          passwordChangedAt: expect.any(Date),
          companyId: 'company-1',
        }),
        select: { id: true },
      });
      expect(prisma.employee.update).toHaveBeenCalledWith({
        where: { id: 'emp-1' },
        data: {
          userId: 'user-1',
          workEmail: 'test@example.com',
        },
      });
      expect(result.id).toBe('user-1');
    });

    it('forbids a non-super-admin from creating a user with the SUPER_ADMIN role', async () => {
      mockPrismaService.employee.findFirst.mockResolvedValue({
        id: 'emp-1',
        companyId: 'company-1',
        userId: null,
        workEmail: null,
      });
      mockPrismaService.user.findFirst.mockResolvedValueOnce(null);
      mockPrismaService.role.findFirst.mockResolvedValue({
        id: 'role-super',
        code: 'SUPER_ADMIN',
        isSystem: true,
        companyId: null,
        permissions: [],
      });

      await expect(
        service.create(
          {
            email: 'evil@example.com',
            password: 'Password123!',
            roleId: 'role-super',
            employeeId: 'emp-1',
          },
          { id: 'hr-admin-user', companyId: 'company-1', roleCode: 'HR_ADMIN' }
        )
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    // A seeded role can be remapped: code renamed, systemKey kept. Every guard
    // (RolesGuard/PermissionsGuard/jwt.strategy) resolves it through getEffectiveRoleCode,
    // so systemKey wins -- and the veto here must match on the same value, not `code`.
    it('forbids assigning a remapped role whose systemKey is still SUPER_ADMIN', async () => {
      mockPrismaService.employee.findFirst.mockResolvedValue({
        id: 'emp-1',
        companyId: 'company-1',
        userId: null,
        workEmail: null,
      });
      mockPrismaService.user.findFirst.mockResolvedValueOnce(null);
      mockPrismaService.role.findFirst.mockResolvedValue({
        id: 'role-super',
        code: 'HELPER',
        name: 'Helper',
        systemKey: 'SUPER_ADMIN',
        isSystem: true,
        companyId: null,
        permissions: [],
      });

      await expect(
        service.create(
          {
            email: 'evil@example.com',
            password: 'Password123!',
            roleId: 'role-super',
            employeeId: 'emp-1',
          },
          { id: 'hr-admin-user', companyId: 'company-1', roleCode: 'HR_ADMIN' }
        )
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    // Every SEEDED role is a system record (isSystem true, companyId null) and a
    // tenant-bound SUPER_ADMIN does NOT carry the platform-global isSuperAdmin flag,
    // so a blanket system-role veto made user creation impossible for everyone.
    it('lets a tenant-bound SUPER_ADMIN assign a seeded system role', async () => {
      mockPrismaService.employee.findFirst.mockResolvedValue({
        id: 'emp-1',
        companyId: 'company-1',
        userId: null,
        workEmail: null,
      });
      mockPrismaService.role.findFirst.mockResolvedValue({
        id: 'role-employee',
        code: 'EMPLOYEE',
        isSystem: true,
        companyId: null,
        permissions: [{ permission: { code: 'leave:create' } }],
      });
      mockPrismaService.user.create.mockResolvedValue({ id: 'user-2' });
      mockPrismaService.user.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'user-2', email: 'new.hire@example.com' });
      // A tenant-bound SUPER_ADMIN clears the privilege ceiling on its own merits, not
      // via a role-code short-circuit: it holds a superset of every other role's
      // permissions (verified against the seeded data), so the (b) check passes.
      mockPrismaService.user.findUnique.mockResolvedValue({
        role: { permissions: [{ permission: { code: 'leave:create' } }] },
      });
      (bcrypt.hash as jest.Mock).mockResolvedValue('hashed-password');

      await service.create(
        {
          email: 'new.hire@example.com',
          password: 'Password123!',
          roleId: 'role-employee',
          employeeId: 'emp-1',
        },
        { id: 'tenant-super-admin', companyId: 'company-1', roleCode: 'SUPER_ADMIN' }
      );

      expect(prisma.user.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ roleId: 'role-employee', companyId: 'company-1' }),
        select: { id: true },
      });
    });

    it('throws ConflictException when employee is already linked', async () => {
      mockPrismaService.role.findFirst.mockResolvedValue({ id: 'role-1' });
      mockPrismaService.employee.findFirst.mockResolvedValue({
        id: 'emp-1',
        companyId: 'company-1',
        userId: 'existing-user',
        workEmail: 'existing@example.com',
      });

      await expect(
        service.create(
          {
            email: 'test@example.com',
            password: 'Password123!',
            roleId: 'role-1',
            employeeId: 'emp-1',
          },
          { companyId: 'company-1' }
        )
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('findAll', () => {
    it('throws BadRequestException for unsupported sort fields', async () => {
      await expect(
        service.findAll(
          { page: 1, limit: 10, sortBy: 'notAField' as any, sortOrder: 'desc' as const },
          { companyId: 'company-1' }
        )
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('returns paginated users within the actor company', async () => {
      mockPrismaService.user.findMany.mockResolvedValue([
        {
          id: 'user-1',
          email: 'user@example.com',
          role: { id: 'role-1', name: 'HR Admin', code: 'HR_ADMIN' },
          employee: null,
        },
      ]);
      mockPrismaService.user.count.mockResolvedValue(1);

      const result = await service.findAll(
        { page: 1, limit: 10, sortBy: 'createdAt', sortOrder: 'desc' as const },
        { companyId: 'company-1' }
      );

      expect(result).toBeInstanceOf(PaginatedResponseDto);
      expect(prisma.user.findMany).toHaveBeenCalledWith({
        where: {
          OR: [{ companyId: 'company-1' }, { employee: { companyId: 'company-1' } }],
        },
        skip: 0,
        take: 10,
        orderBy: { createdAt: 'desc' },
        select: expect.anything(),
      });
    });
  });

  describe('findAssignableEmployees', () => {
    it('lists unlinked active employees in company scope', async () => {
      mockPrismaService.employee.findMany
        .mockResolvedValueOnce([{ id: 'emp-1' }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'emp-1' }]);

      const result = await service.findAssignableEmployees({ companyId: 'company-1' }, 'emp');

      expect(result).toEqual([{ id: 'emp-1' }]);
      expect(prisma.employee.findMany).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          where: expect.objectContaining({
            companyId: 'company-1',
            userId: null,
            isActive: true,
          }),
          select: { id: true },
        })
      );
      expect(prisma.employee.findMany).toHaveBeenNthCalledWith(3, {
        where: expect.objectContaining({
          companyId: 'company-1',
          userId: null,
          isActive: true,
          id: { in: ['emp-1'] },
        }),
        select: expect.any(Object),
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
        take: 500,
      });
    });
  });

  describe('findOne', () => {
    it('returns a user within scoped company', async () => {
      mockPrismaService.user.findFirst.mockResolvedValue({
        id: 'user-1',
        email: 'user@example.com',
      });

      const result = await service.findOne('user-1', { companyId: 'company-1' });

      expect(result.id).toBe('user-1');
      expect(prisma.user.findFirst).toHaveBeenCalledWith({
        where: {
          id: 'user-1',
          OR: [{ companyId: 'company-1' }, { employee: { companyId: 'company-1' } }],
        },
        select: expect.anything(),
      });
    });

    it('throws when user is not found in scope', async () => {
      mockPrismaService.user.findFirst.mockResolvedValue(null);

      await expect(service.findOne('missing', { companyId: 'company-1' })).rejects.toThrow(
        NotFoundException
      );
    });
  });

  describe('update', () => {
    it('updates user and syncs email back to the employee record', async () => {
      mockPrismaService.user.findFirst.mockResolvedValueOnce({
        id: 'user-1',
        email: 'old@example.com',
        companyId: 'company-1',
        roleId: 'role-1',
        employee: { id: 'emp-1', companyId: 'company-1', workEmail: 'old@example.com' },
      });
      mockPrismaService.user.findFirst.mockResolvedValueOnce(null);
      mockPrismaService.role.findFirst.mockResolvedValue({
        id: 'role-2',
        code: 'MANAGER',
        isSystem: false,
        companyId: 'company-1',
        permissions: [],
      });
      mockPrismaService.user.findFirst.mockResolvedValueOnce({
        id: 'user-1',
        email: 'new@example.com',
      });

      await service.update(
        'user-1',
        { email: 'new@example.com', roleId: 'role-2' },
        { companyId: 'company-1' }
      );

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: { email: 'new@example.com', roleId: 'role-2' },
      });
      expect(prisma.employee.update).toHaveBeenCalledWith({
        where: { id: 'emp-1' },
        data: { workEmail: 'new@example.com' },
      });
    });

    it('forbids an HR_ADMIN from assigning the SUPER_ADMIN system role', async () => {
      mockPrismaService.user.findFirst.mockResolvedValueOnce({
        id: 'target-user',
        email: 'target@example.com',
        companyId: 'company-1',
        roleId: 'role-employee',
        employee: { id: 'emp-2', companyId: 'company-1', workEmail: 'target@example.com' },
      });
      // The SUPER_ADMIN role is a system role (companyId null, isSystem true).
      mockPrismaService.role.findFirst.mockResolvedValue({
        id: 'role-super',
        code: 'SUPER_ADMIN',
        isSystem: true,
        companyId: null,
        permissions: [{ permission: { code: 'users:create' } }],
      });

      await expect(
        service.update(
          'target-user',
          { roleId: 'role-super' },
          { id: 'hr-admin-user', companyId: 'company-1', roleCode: 'HR_ADMIN' }
        )
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('forbids assigning a role with permissions beyond the actor own permissions', async () => {
      mockPrismaService.user.findFirst.mockResolvedValueOnce({
        id: 'target-user',
        email: 'target@example.com',
        companyId: 'company-1',
        roleId: 'role-employee',
        employee: { id: 'emp-2', companyId: 'company-1', workEmail: 'target@example.com' },
      });
      // A tenant role that grants a permission the actor does not hold.
      mockPrismaService.role.findFirst.mockResolvedValue({
        id: 'role-powerful',
        code: 'PAYROLL_ADMIN',
        isSystem: false,
        companyId: 'company-1',
        permissions: [{ permission: { code: 'payroll:approve' } }],
      });
      // Actor only holds users:* permissions, not payroll:approve.
      mockPrismaService.user.findUnique.mockResolvedValue({
        role: { permissions: [{ permission: { code: 'users:update' } }] },
      });

      await expect(
        service.update(
          'target-user',
          { roleId: 'role-powerful' },
          { id: 'hr-admin-user', companyId: 'company-1', roleCode: 'HR_ADMIN' }
        )
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('prevents a non-super-admin actor from elevating their OWN role', async () => {
      mockPrismaService.user.findFirst.mockResolvedValueOnce({
        id: 'hr-admin-user',
        email: 'hr@example.com',
        companyId: 'company-1',
        roleId: 'role-hr-admin',
        employee: { id: 'emp-3', companyId: 'company-1', workEmail: 'hr@example.com' },
      });

      await expect(
        service.update(
          'hr-admin-user',
          { roleId: 'role-other' },
          { id: 'hr-admin-user', companyId: 'company-1', roleCode: 'HR_ADMIN' }
        )
      ).rejects.toThrow(BadRequestException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('prevents a non-super-admin actor from self-deactivating via the generic update path', async () => {
      mockPrismaService.user.findFirst.mockResolvedValueOnce({
        id: 'hr-admin-user',
        email: 'hr@example.com',
        companyId: 'company-1',
        roleId: 'role-hr-admin',
        isActive: true,
        employee: { id: 'emp-3', companyId: 'company-1', workEmail: 'hr@example.com' },
      });

      await expect(
        service.update(
          'hr-admin-user',
          { isActive: false },
          { id: 'hr-admin-user', companyId: 'company-1', roleCode: 'HR_ADMIN' }
        )
      ).rejects.toThrow(BadRequestException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('allows a super-admin actor to self-deactivate via the generic update path', async () => {
      mockPrismaService.user.findFirst.mockResolvedValueOnce({
        id: 'super-user',
        email: 'super@example.com',
        companyId: 'company-1',
        roleId: 'role-super',
        isActive: true,
        employee: { id: 'emp-4', companyId: 'company-1', workEmail: 'super@example.com' },
      });
      mockPrismaService.user.findFirst.mockResolvedValueOnce({
        id: 'super-user',
        email: 'super@example.com',
      });

      await service.update(
        'super-user',
        { isActive: false },
        { id: 'super-user', companyId: 'company-1', isSuperAdmin: true }
      );

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'super-user' },
        data: { isActive: false },
      });
    });
  });

  describe('remove', () => {
    it('prevents self-deactivation for non-super-admin actors', async () => {
      mockPrismaService.user.findFirst.mockResolvedValue({ id: 'user-1' });

      await expect(
        service.remove('user-1', { id: 'user-1', companyId: 'company-1' })
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('changePassword', () => {
    it('changes password and stores password history metadata', async () => {
      mockPrismaService.user.findFirst.mockResolvedValue({
        id: 'user-1',
        password: 'old-hash',
        passwordHistory: ['older-hash'],
        employee: { companyId: 'company-1' },
      });
      (bcrypt.compare as jest.Mock).mockResolvedValueOnce(true).mockResolvedValue(false);
      (bcrypt.hash as jest.Mock).mockResolvedValue('new-hash');
      mockPrismaService.refreshToken.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.changePassword(
        'user-1',
        { currentPassword: 'OldPassword123!', newPassword: 'NewPassword123!' },
        { id: 'user-1', companyId: 'company-1' }
      );

      expect(result).toEqual({ message: 'Password changed successfully' });
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: {
          password: 'new-hash',
          passwordChangedAt: expect.any(Date),
          passwordHistory: ['old-hash', 'older-hash'],
        },
      });
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 'user-1' },
        data: { isRevoked: true },
      });
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'PASSWORD_CHANGED',
            module: 'USERS',
            entityId: 'user-1',
          }),
        })
      );
    });

    it('rejects cross-user password changes', async () => {
      await expect(
        service.changePassword(
          'user-2',
          { currentPassword: 'OldPassword123!', newPassword: 'NewPassword123!' },
          { id: 'user-1', companyId: 'company-1' }
        )
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('toggleStatus', () => {
    it('toggles user status within company scope', async () => {
      mockPrismaService.user.findFirst.mockResolvedValue({
        id: 'user-2',
        email: 'user@example.com',
        isActive: true,
      });
      mockPrismaService.user.update.mockResolvedValue({
        id: 'user-2',
        email: 'user@example.com',
        isActive: false,
      });

      const result = await service.toggleStatus('user-2', { id: 'user-1', companyId: 'company-1' });

      expect(result.isActive).toBe(false);
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user-2' },
        data: { isActive: false },
        select: { id: true, email: true, isActive: true },
      });
    });
  });
});
