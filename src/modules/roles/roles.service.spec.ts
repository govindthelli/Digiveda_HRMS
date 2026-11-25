import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { RolesService } from './roles.service';
import { PrismaService } from '../../common/prisma';

describe('RolesService', () => {
  let service: RolesService;
  let prisma: any;

  const mockPrismaService = {
    $transaction: jest.fn(),
    user: {
      findUnique: jest.fn(),
      count: jest.fn(),
    },
    role: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    permission: {
      findMany: jest.fn(),
    },
    rolePermission: {
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
  };

  beforeEach(async () => {
    mockPrismaService.$transaction.mockImplementation(async (callback: any) =>
      callback(mockPrismaService)
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RolesService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
      ],
    }).compile();

    service = module.get<RolesService>(RolesService);
    prisma = module.get<PrismaService>(PrismaService);

    jest.clearAllMocks();
    mockPrismaService.$transaction.mockImplementation(async (callback: any) =>
      callback(mockPrismaService)
    );
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('create', () => {
    it('creates a role and persists permission mappings', async () => {
      mockPrismaService.role.create.mockResolvedValue({ id: 'role-1' });
      mockPrismaService.permission.findMany.mockResolvedValue([{ id: 'perm-1' }, { id: 'perm-2' }]);
      mockPrismaService.user.findUnique.mockResolvedValue({
        role: {
          permissions: [{ permissionId: 'perm-1' }, { permissionId: 'perm-2' }],
        },
      });
      mockPrismaService.role.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({
        id: 'role-1',
        name: 'Manager',
        code: 'MANAGER',
        companyId: 'company-1',
        permissions: [{ permission: { id: 'perm-1' } }, { permission: { id: 'perm-2' } }],
        _count: { users: 0 },
      });

      const result = await service.create(
        {
          name: 'Manager',
          code: 'MANAGER',
          description: 'Manager role',
          permissionIds: ['perm-1', 'perm-2'],
        },
        { id: 'actor-user', companyId: 'company-1' }
      );

      expect(prisma.role.create).toHaveBeenCalledWith({
        data: {
          name: 'Manager',
          code: 'MANAGER',
          description: 'Manager role',
          isSystem: false,
          companyId: 'company-1',
        },
        select: { id: true },
      });
      expect(prisma.rolePermission.deleteMany).toHaveBeenCalledWith({
        where: { roleId: 'role-1' },
      });
      expect(prisma.rolePermission.createMany).toHaveBeenCalledWith({
        data: [
          { roleId: 'role-1', permissionId: 'perm-1', scope: 'COMPANY' },
          { roleId: 'role-1', permissionId: 'perm-2', scope: 'COMPANY' },
        ],
      });
      expect(result.id).toBe('role-1');
    });

    it('throws ConflictException if role name or code already exists', async () => {
      mockPrismaService.role.findFirst.mockResolvedValue({ id: 'existing-role' });

      await expect(
        service.create({ name: 'Manager', code: 'MANAGER' }, { companyId: 'company-1' })
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('update', () => {
    it('updates role metadata and permissions', async () => {
      mockPrismaService.role.findFirst
        .mockResolvedValueOnce({
          id: 'role-1',
          isSystem: false,
          companyId: 'company-1',
        })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'role-1',
          name: 'Manager',
          code: 'MANAGER',
          companyId: 'company-1',
          permissions: [{ permission: { id: 'perm-3' } }],
          _count: { users: 0 },
        });
      mockPrismaService.permission.findMany.mockResolvedValue([{ id: 'perm-3' }]);
      mockPrismaService.user.findUnique.mockResolvedValue({
        role: { permissions: [{ permissionId: 'perm-3' }] },
      });

      const result = await service.update(
        'role-1',
        {
          name: 'Senior Manager',
          permissionIds: ['perm-3'],
        },
        { id: 'actor-user', companyId: 'company-1' }
      );

      expect(prisma.role.update).toHaveBeenCalledWith({
        where: { id: 'role-1' },
        data: { name: 'Senior Manager' },
      });
      expect(prisma.rolePermission.createMany).toHaveBeenCalledWith({
        data: [{ roleId: 'role-1', permissionId: 'perm-3', scope: 'COMPANY' }],
      });
      expect(result.permissions).toHaveLength(1);
    });

    it('updates a system role visible fields, status, and permissions', async () => {
      mockPrismaService.role.findFirst
        .mockResolvedValueOnce({
          id: 'role-1',
          isSystem: true,
          companyId: null,
          code: 'HR_ADMIN',
          systemKey: 'HR_ADMIN',
        })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'role-1',
          name: 'People Admin',
          code: 'PEOPLE_ADMIN',
          systemKey: 'HR_ADMIN',
          companyId: null,
          permissions: [{ permission: { id: 'perm-roles' } }],
          _count: { users: 2 },
        });
      mockPrismaService.permission.findMany.mockResolvedValue([{ id: 'perm-roles' }]);

      const result = await service.update(
        'role-1',
        {
          name: 'People Admin',
          code: 'PEOPLE_ADMIN',
          description: 'Customized HR administrator',
          isActive: false,
          permissionIds: ['perm-roles'],
        },
        { id: 'super-user', isSuperAdmin: true }
      );

      expect(prisma.role.update).toHaveBeenCalledWith({
        where: { id: 'role-1' },
        data: {
          name: 'People Admin',
          code: 'PEOPLE_ADMIN',
          description: 'Customized HR administrator',
          isActive: false,
        },
      });
      expect(prisma.rolePermission.createMany).toHaveBeenCalledWith({
        data: [{ roleId: 'role-1', permissionId: 'perm-roles', scope: 'COMPANY' }],
      });
      expect(result.effectiveCode).toBe('HR_ADMIN');
    });

    it('blocks disabling the last active effective SUPER_ADMIN role', async () => {
      mockPrismaService.role.findFirst.mockResolvedValue({
        id: 'role-1',
        isSystem: true,
        companyId: null,
        code: 'VISIBLE_SUPER_ADMIN',
        systemKey: 'SUPER_ADMIN',
      });
      mockPrismaService.user.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);

      await expect(
        service.update('role-1', { isActive: false }, { id: 'super-user', isSuperAdmin: true })
      ).rejects.toThrow(BadRequestException);
      expect(prisma.role.update).not.toHaveBeenCalled();
    });
  });

  describe('assignPermissions', () => {
    it('throws NotFoundException when role does not exist', async () => {
      mockPrismaService.role.findFirst.mockResolvedValue(null);

      await expect(
        service.assignPermissions(
          'missing-role',
          { permissionIds: ['perm-1'] },
          { companyId: 'company-1' }
        )
      ).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequestException when a permission is missing', async () => {
      mockPrismaService.role.findFirst.mockResolvedValue({
        id: 'role-1',
        companyId: 'company-1',
        isSystem: false,
      });
      mockPrismaService.permission.findMany.mockResolvedValue([{ id: 'perm-1' }]);

      await expect(
        service.assignPermissions(
          'role-1',
          { permissionIds: ['perm-1', 'perm-2'] },
          { companyId: 'company-1' }
        )
      ).rejects.toThrow(BadRequestException);
    });

    it('forbids granting a permission the actor does not hold (no amplification)', async () => {
      mockPrismaService.role.findFirst.mockResolvedValue({
        id: 'role-1',
        companyId: 'company-1',
        isSystem: false,
      });
      mockPrismaService.permission.findMany.mockResolvedValue([
        { id: 'perm-1' },
        { id: 'perm-payroll' },
      ]);
      // Actor only holds perm-1, not perm-payroll.
      mockPrismaService.user.findUnique.mockResolvedValue({
        role: { permissions: [{ permissionId: 'perm-1' }] },
      });

      await expect(
        service.assignPermissions(
          'role-1',
          { permissionIds: ['perm-1', 'perm-payroll'] },
          { id: 'hr-admin-user', companyId: 'company-1', roleCode: 'HR_ADMIN' }
        )
      ).rejects.toThrow(ForbiddenException);
      expect(mockPrismaService.rolePermission.createMany).not.toHaveBeenCalled();
    });

    it('allows a super-admin to grant any permission', async () => {
      mockPrismaService.role.findFirst
        .mockResolvedValueOnce({ id: 'role-1', companyId: 'company-1', isSystem: false })
        .mockResolvedValueOnce({
          id: 'role-1',
          name: 'Manager',
          code: 'MANAGER',
          companyId: 'company-1',
          permissions: [{ permission: { id: 'perm-payroll' } }],
          _count: { users: 0 },
        });
      mockPrismaService.permission.findMany.mockResolvedValue([{ id: 'perm-payroll' }]);

      await service.assignPermissions(
        'role-1',
        { permissionIds: ['perm-payroll'] },
        { id: 'super-user', isSuperAdmin: true }
      );

      expect(mockPrismaService.user.findUnique).not.toHaveBeenCalled();
      expect(mockPrismaService.rolePermission.createMany).toHaveBeenCalledWith({
        data: [{ roleId: 'role-1', permissionId: 'perm-payroll', scope: 'COMPANY' }],
      });
    });
  });

  describe('remove', () => {
    it('throws BadRequestException when deleting a system role', async () => {
      mockPrismaService.role.findFirst.mockResolvedValue({
        id: 'role-1',
        companyId: null,
        isSystem: true,
        _count: { users: 0 },
      });

      await expect(service.remove('role-1', { isSuperAdmin: true })).rejects.toThrow(
        BadRequestException
      );
      expect(prisma.role.delete).not.toHaveBeenCalled();
    });

    it('deletes a non-system role with no users', async () => {
      mockPrismaService.role.findFirst.mockResolvedValue({
        id: 'role-1',
        companyId: 'company-1',
        isSystem: false,
        _count: { users: 0 },
      });

      const result = await service.remove('role-1', { companyId: 'company-1' });

      expect(prisma.role.delete).toHaveBeenCalledWith({ where: { id: 'role-1' } });
      expect(result).toEqual({ message: 'Role deleted successfully' });
    });
  });
});
