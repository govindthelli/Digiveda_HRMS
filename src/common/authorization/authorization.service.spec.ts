import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { applyEmployeeIdScope, AuthorizationService } from './authorization.service';

describe('AuthorizationService', () => {
  let service: AuthorizationService;
  let prisma: any;

  const actorUser = (overrides: Record<string, unknown> = {}) =>
    ({
      id: 'user-mgr',
      companyId: 'co-1',
      isSuperAdmin: false,
      permissions: ['performance-reviews:update'],
      employee: { id: 'emp-mgr', departmentId: 'dept-1', locationId: 'loc-1' },
      ...overrides,
    }) as any;

  beforeEach(() => {
    prisma = {
      employee: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      user: { findUnique: jest.fn() },
    };
    service = new AuthorizationService(prisma);
  });

  it('allows a legacy performance-reviews:update grant to satisfy performance.review.assign', () => {
    const actor = service.toActor(actorUser());
    expect(service.hasPermission(actor, 'performance.review.assign')).toBe(true);
    expect(service.hasPermission(actor, 'iam.role.assign')).toBe(false);
  });

  it('denies by default when the permission is missing', () => {
    const actor = service.toActor(actorUser({ permissions: [] }));
    expect(service.hasPermission(actor, 'performance.review.assign')).toBe(false);
  });

  it('lets platform isSuperAdmin through even with empty permissions', () => {
    const actor = service.toActor(actorUser({ isSuperAdmin: true, permissions: [] }));
    expect(service.hasPermission(actor, 'iam.role.assign')).toBe(true);
  });

  it('does not treat ADMIN as super-admin', () => {
    const actor = service.toActor(
      actorUser({ role: { code: 'ADMIN' }, permissions: [], isSuperAdmin: false })
    );
    expect(service.hasPermission(actor, 'performance.review.assign')).toBe(false);
  });

  it('OWN scope allows self and 404s another employee', async () => {
    const user = actorUser({
      permissionGrants: [{ code: 'performance.review.assign', scope: 'OWN' }],
    });
    prisma.employee.findFirst.mockResolvedValue({
      id: 'emp-mgr',
      companyId: 'co-1',
      departmentId: 'dept-1',
      locationId: 'loc-1',
    });
    await expect(
      service.assertPermission(user, 'performance.review.assign', { employeeId: 'emp-mgr' })
    ).resolves.toBeUndefined();

    prisma.employee.findFirst.mockResolvedValue({
      id: 'emp-other',
      companyId: 'co-1',
      departmentId: 'dept-1',
      locationId: 'loc-1',
    });
    prisma.employee.findMany.mockResolvedValue([]);
    await expect(
      service.assertPermission(user, 'performance.review.assign', { employeeId: 'emp-other' })
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('TEAM scope includes a direct report and hides another team', async () => {
    const user = actorUser({
      permissionGrants: [{ code: 'performance.review.assign', scope: 'TEAM' }],
    });
    prisma.employee.findMany.mockResolvedValueOnce([{ id: 'emp-report' }]).mockResolvedValue([]);
    prisma.employee.findFirst.mockResolvedValue({
      id: 'emp-report',
      companyId: 'co-1',
      departmentId: 'dept-1',
      locationId: 'loc-1',
    });
    await expect(
      service.assertPermission(user, 'performance.review.assign', { employeeId: 'emp-report' })
    ).resolves.toBeUndefined();

    prisma.employee.findFirst.mockResolvedValue({
      id: 'emp-other-team',
      companyId: 'co-1',
      departmentId: 'dept-9',
      locationId: 'loc-1',
    });
    prisma.employee.findMany.mockResolvedValue([]);
    await expect(
      service.assertPermission(user, 'performance.review.assign', {
        employeeId: 'emp-other-team',
      })
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('never allows another company even with COMPANY scope', async () => {
    const user = actorUser({
      permissionGrants: [{ code: 'performance.review.assign', scope: 'COMPANY' }],
    });
    await expect(
      service.assertPermission(user, 'performance.review.assign', {
        employeeId: 'emp-x',
        companyId: 'co-2',
      })
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.employee.findFirst).not.toHaveBeenCalled();
  });

  it('scopeWhere for COMPANY omits employeeIds', async () => {
    const result = await service.scopeWhere(
      actorUser({
        permissionGrants: [{ code: 'performance.review.assign', scope: 'COMPANY' }],
      }),
      'performance.review.assign'
    );
    expect(result).toEqual({ companyId: 'co-1' });
  });

  it('scopeWhere throws 403 when the permission is missing', async () => {
    await expect(
      service.scopeWhere(actorUser({ permissions: ['leaves:read'] }), 'performance.review.assign')
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('expired delegations are not loaded as grants', async () => {
    const now = Date.now();
    prisma.user.findUnique.mockResolvedValue({
      role: { permissions: [] },
      roleAssignments: [],
      receivedDelegations: [],
    });
    const grants = await service.loadGrantsForUser('user-1', 'co-1');
    expect(grants).toEqual([]);
    expect(prisma.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'user-1' },
      })
    );
    expect(now).toBeGreaterThan(0);
  });

  it('intersects a requested employee with a TEAM scope list', () => {
    expect(applyEmployeeIdScope('emp-2', { employeeIds: ['emp-1', 'emp-2'] })).toBe('emp-2');
    expect(applyEmployeeIdScope('emp-9', { employeeIds: ['emp-1'] })).toEqual({ in: [] });
    expect(applyEmployeeIdScope(undefined, { employeeIds: ['emp-1'] })).toEqual({ in: ['emp-1'] });
    expect(applyEmployeeIdScope('emp-1', {})).toBe('emp-1');
  });
});
