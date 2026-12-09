import { ForbiddenException } from '@nestjs/common';
import { AuthorizationService } from '../../common/authorization/authorization.service';
import { permissionAliases } from '../../common/authorization/permission-compat';
import { normalizePermissionCode } from '../../common/utils/access-control.util';

const CALENDAR_PERMISSIONS = ['recruitment.calendar.read', 'recruitment.calendar.manage'] as const;

describe('calendar connection permissions', () => {
  const authz = new AuthorizationService(undefined as any);

  it.each(CALENDAR_PERMISSIONS)('%s does not inherit interview scheduling permissions', permission => {
    const aliases = permissionAliases(permission);
    const normalized = normalizePermissionCode(permission);
    expect(aliases).toEqual(expect.arrayContaining([normalized, permission]));
    const extra = aliases.filter(alias => alias !== normalized && alias !== permission);
    expect(extra).toEqual([]);
    expect(extra).not.toEqual(expect.arrayContaining(['interviews:create', 'interviews:update']));
  });

  it.each(CALENDAR_PERMISSIONS)('denies an HR admin who only holds interviews:create for %s', permission => {
    const actor = { permissions: ['interviews:create'], isSuperAdmin: false } as any;
    expect(authz.hasPermission(actor, permission)).toBe(false);
  });

  it.each(CALENDAR_PERMISSIONS)('allows an explicit company grant for %s', permission => {
    const actor = {
      permissions: [permission],
      grants: [{ code: permission, scope: 'COMPANY' }],
      companyId: 'company-1',
      isSuperAdmin: false,
    } as any;
    expect(authz.hasPermission(actor, permission)).toBe(true);
    expect(authz.resolveScope(actor, permission)).toBe('COMPANY');
  });

  it('does not treat ADMIN as an implicit bypass', async () => {
    const user = { role: { code: 'ADMIN' }, permissions: [], isSuperAdmin: false } as any;
    await expect(authz.assertPermission(user, 'recruitment.calendar.manage')).rejects.toBeInstanceOf(
      ForbiddenException
    );
  });

  it('allows only the tenant-unbound super-admin bypass', () => {
    expect(authz.hasPermission({ permissions: [], isSuperAdmin: true } as any, 'recruitment.calendar.manage')).toBe(
      true
    );
  });
});
