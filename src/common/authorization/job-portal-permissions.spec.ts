import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { AuthorizationService } from './authorization.service';
import { permissionAliases } from './permission-compat';
import { normalizePermissionCode } from '../utils/access-control.util';

const PORTAL_PERMISSIONS = [
  'recruitment.job_portal.manage',
  'recruitment.job_portal.read',
  'recruitment.job_portal.publish',
  'recruitment.job_portal.retry',
  'recruitment.job_portal.close',
] as const;

describe('job portal permissions', () => {
  const authz = new AuthorizationService(undefined as any);

  it.each(PORTAL_PERMISSIONS)('%s has no legacy recruitment.job alias', permission => {
    const aliases = permissionAliases(permission);
    const normalized = normalizePermissionCode(permission);
    expect(aliases).toEqual(expect.arrayContaining([normalized, permission]));

    // The canonical dotted form itself starts with `recruitment.job.`; only
    // additional aliases must be free of legacy recruitment/job-postings prefixes.
    const nonCanonicalAliases = aliases.filter(alias => alias !== normalized && alias !== permission);
    expect(nonCanonicalAliases).toEqual(
      expect.not.arrayContaining([
        expect.stringMatching(/^recruitment:job:/),
        expect.stringMatching(/^recruitment\.job\./),
        expect.stringMatching(/^job-postings/),
      ])
    );
  });

  it.each(PORTAL_PERMISSIONS)('denies an ADMIN without an explicit grant for %s', permission => {
    const actor = { permissions: [], isSuperAdmin: false } as any;
    expect(authz.hasPermission(actor, permission)).toBe(false);
  });

  it.each(PORTAL_PERMISSIONS)('allows a granted company-scoped actor for %s', permission => {
    const actor = {
      permissions: [permission],
      grants: [{ code: permission, scope: 'COMPANY' }],
      companyId: 'company-1',
      isSuperAdmin: false,
    } as any;
    expect(authz.hasPermission(actor, permission)).toBe(true);
    expect(authz.resolveScope(actor, permission)).toBe('COMPANY');
  });

  it.each(PORTAL_PERMISSIONS)('allows the tenant-unbound super-admin bypass for %s', permission => {
    expect(authz.hasPermission({ permissions: [], isSuperAdmin: true } as any, permission)).toBe(true);
  });

  it('denies a granted actor targeting another company', async () => {
    const user = {
      companyId: 'company-1',
      permissions: ['recruitment.job_portal.publish'],
      employee: undefined,
      isSuperAdmin: false,
    } as any;
    await expect(
      authz.assertPermission(user, 'recruitment.job_portal.publish', { companyId: 'company-2' })
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('does not treat ADMIN as an implicit bypass', async () => {
    const user = { role: { code: 'ADMIN' }, permissions: [], isSuperAdmin: false } as any;
    await expect(authz.assertPermission(user, 'recruitment.job_portal.manage')).rejects.toBeInstanceOf(
      ForbiddenException
    );
  });
});
