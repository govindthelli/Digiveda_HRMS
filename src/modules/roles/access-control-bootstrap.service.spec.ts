import 'reflect-metadata';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { AccessControlBootstrapService } from './access-control-bootstrap.service';

class PolicyManagementController {
  exportReport() {
    return 'ok';
  }
}

Reflect.defineMetadata(PATH_METADATA, 'documents/policies-management', PolicyManagementController);
Reflect.defineMetadata(PATH_METADATA, 'export', PolicyManagementController.prototype.exportReport);
Reflect.defineMetadata(METHOD_METADATA, 'POST', PolicyManagementController.prototype.exportReport);
Reflect.defineMetadata(
  ROLES_KEY,
  ['SUPER_ADMIN'],
  PolicyManagementController.prototype.exportReport
);

class EmployeesController {
  list() {
    return [];
  }
}

Reflect.defineMetadata(PATH_METADATA, 'employees', EmployeesController);
Reflect.defineMetadata(PATH_METADATA, '', EmployeesController.prototype.list);
Reflect.defineMetadata(METHOD_METADATA, 'GET', EmployeesController.prototype.list);
Reflect.defineMetadata(PERMISSIONS_KEY, [], EmployeesController.prototype.list);

/** A route only EMPLOYEE routes to — the shape that left admins non-supersets. */
class SelfServiceDocumentsController {
  listOwn() {
    return [];
  }
}

Reflect.defineMetadata(PATH_METADATA, 'documents', SelfServiceDocumentsController);
Reflect.defineMetadata(PATH_METADATA, 'mine', SelfServiceDocumentsController.prototype.listOwn);
Reflect.defineMetadata(METHOD_METADATA, 'GET', SelfServiceDocumentsController.prototype.listOwn);
Reflect.defineMetadata(
  ROLES_KEY,
  ['EMPLOYEE'],
  SelfServiceDocumentsController.prototype.listOwn
);

describe('AccessControlBootstrapService', () => {
  let prisma: any;

  beforeEach(() => {
    prisma = {
      permission: {
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      role: {
        findMany: jest.fn(),
      },
      rolePermission: {
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      // onModuleInit seeds in a system (RLS-bypass) scope; the mock runs the callback.
      runAsSystem: jest.fn(<T>(cb: () => Promise<T> | T) => Promise.resolve(cb())),
    };
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('derives CRUD permissions from controller metadata and assigns them to bootstrap roles', async () => {
    prisma.role.findMany.mockResolvedValue([
      {
        id: 'role-1',
        code: 'SUPER_ADMIN',
        name: 'Super Admin',
      },
    ]);
    prisma.permission.findMany
      // ensureModulePermissions: existing-code check (none exist yet)
      .mockResolvedValueOnce([])
      // assignBootstrapPermissions: resolve permission ids for role mapping
      .mockResolvedValueOnce([
        {
          id: 'perm-read',
          code: 'policy-management:read',
        },
      ]);

    const service = new AccessControlBootstrapService(
      prisma,
      new Map([
        [
          'policy-module',
          {
            controllers: new Map([
              [
                'PolicyManagementController',
                {
                  metatype: PolicyManagementController,
                },
              ],
            ]),
          },
        ],
      ]) as any
    );

    await service.onModuleInit();

    expect(prisma.permission.createMany).toHaveBeenCalledTimes(1);
    const createdCodes = (prisma.permission.createMany.mock.calls[0][0].data as Array<{ code: string }>)
      .map(entry => entry.code)
      .sort();
    expect(createdCodes).toEqual([
      'policy-management:create',
      'policy-management:delete',
      'policy-management:read',
      'policy-management:update',
    ]);
    // Role-permission pairs are inserted in a single createMany (skipDuplicates),
    // not a per-row upsert loop — the loop overran the bootstrap transaction once
    // inferred permissions were actually resolved (P2028).
    expect(prisma.rolePermission.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.rolePermission.createMany).toHaveBeenCalledWith({
      data: [{ roleId: 'role-1', permissionId: 'perm-read' }],
      skipDuplicates: true,
    });
  });

  // UsersService refuses to grant a role carrying any permission the actor lacks. A
  // route reachable only by EMPLOYEE therefore left HR_ADMIN/ADMIN unable to create
  // even a plain employee, which killed user administration outright.
  it('gives user-administering roles the baseline role permissions they would otherwise lack', async () => {
    prisma.role.findMany.mockResolvedValue([
      { id: 'role-employee', code: 'EMPLOYEE', name: 'Employee' },
      { id: 'role-hr-admin', code: 'HR_ADMIN', name: 'HR Admin' },
      { id: 'role-admin', code: 'ADMIN', name: 'Admin' },
      { id: 'role-hr-manager', code: 'HR_MANAGER', name: 'HR Manager' },
    ]);
    prisma.permission.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'perm-documents-read', code: 'documents:read' }]);
    // What EMPLOYEE actually holds — including a permission no current controller
    // grants it, which is the shape that tripped the UsersService ceiling.
    prisma.rolePermission.findMany.mockResolvedValue([
      { permissionId: 'perm-documents-read' },
      { permissionId: 'perm-legacy-health-read' },
    ]);

    const service = new AccessControlBootstrapService(
      prisma,
      new Map([
        [
          'documents-module',
          {
            controllers: new Map([
              ['SelfServiceDocumentsController', { metatype: SelfServiceDocumentsController }],
            ]),
          },
        ],
      ]) as any
    );

    await service.onModuleInit();

    const allRows = prisma.rolePermission.createMany.mock.calls.flatMap(
      call => call[0].data as Array<{ roleId: string; permissionId: string }>
    );
    const rolesFor = (permissionId: string) =>
      [...new Set(allRows.filter(row => row.permissionId === permissionId).map(row => row.roleId))].sort();

    // EMPLOYEE by derivation; ADMIN and HR_ADMIN because they administer users.
    expect(rolesFor('perm-documents-read')).toEqual([
      'role-admin',
      'role-employee',
      'role-hr-admin',
    ]);
    // The stored-but-underived permission is reconciled too — deriving alone missed it.
    expect(rolesFor('perm-legacy-health-read')).toEqual(['role-admin', 'role-hr-admin']);
    // HR_MANAGER cannot administer users, so it gains nothing it did not route to.
    expect(allRows.map(row => row.roleId)).not.toContain('role-hr-manager');
  });

  it('still bootstraps module CRUD permissions when controllers have no role mappings', async () => {
    const service = new AccessControlBootstrapService(
      prisma,
      new Map([
        [
          'employee-module',
          {
            controllers: new Map([
              [
                'EmployeesController',
                {
                  metatype: EmployeesController,
                },
              ],
            ]),
          },
        ],
      ]) as any
    );

    await service.onModuleInit();

    expect(prisma.permission.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.permission.createMany.mock.calls[0][0].data).toHaveLength(4);
    // No role mappings => assignBootstrapPermissions returns before any role lookup.
    expect(prisma.role.findMany).not.toHaveBeenCalled();
    expect(prisma.rolePermission.createMany).not.toHaveBeenCalled();
  });

  it('grants newly derived permissions to a seeded system role that already has permissions', async () => {
    // prisma/seed.ts stamps systemKey + a permission set on every system role it creates.
    // Treating that as "customized" made this bootstrap a no-op, so any module missing from
    // seed.ts's hardcoded list stayed ungranted and 403'd for every role.
    prisma.role.findMany.mockResolvedValue([
      {
        id: 'role-1',
        code: 'SUPER_ADMIN',
        systemKey: 'SUPER_ADMIN',
        name: 'Super Admin',
      },
    ]);
    prisma.permission.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'perm-read', code: 'policy-management:read' }]);

    const service = new AccessControlBootstrapService(
      prisma,
      new Map([
        [
          'policy-module',
          {
            controllers: new Map([
              ['PolicyManagementController', { metatype: PolicyManagementController }],
            ]),
          },
        ],
      ]) as any
    );

    await service.onModuleInit();

    expect(prisma.rolePermission.createMany).toHaveBeenCalledWith({
      data: [{ roleId: 'role-1', permissionId: 'perm-read' }],
      skipDuplicates: true,
    });
  });

  it('does not restore removed permissions for a system role an operator remapped', async () => {
    prisma.role.findMany.mockResolvedValue([
      {
        id: 'role-1',
        code: 'PEOPLE_ADMIN',
        systemKey: 'SUPER_ADMIN',
        name: 'People Admin',
      },
    ]);
    prisma.permission.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'perm-read',
          code: 'policy-management:read',
        },
      ]);

    const service = new AccessControlBootstrapService(
      prisma,
      new Map([
        [
          'policy-module',
          {
            controllers: new Map([
              [
                'PolicyManagementController',
                {
                  metatype: PolicyManagementController,
                },
              ],
            ]),
          },
        ],
      ]) as any
    );

    await service.onModuleInit();

    expect(prisma.rolePermission.createMany).not.toHaveBeenCalled();
  });
});
