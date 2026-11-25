import { ForbiddenException } from '@nestjs/common';
import { AuthenticatedUser } from '../interfaces/authenticated-request.interface';
import { requireTenantScopeCompanyId, resolveTenantScopeCompanyId } from './tenant-scope.util';

const MESSAGE = 'Company context is required for F&F offboarding operations';

const user = (overrides: Partial<AuthenticatedUser> = {}): AuthenticatedUser => ({
  id: 'user-1',
  email: 'user@example.com',
  role: { code: 'HR_ADMIN' },
  ...overrides,
});

describe('tenant-scope util', () => {
  describe('requireTenantScopeCompanyId', () => {
    it('returns the company of a tenant-bound user', () => {
      expect(requireTenantScopeCompanyId(user({ companyId: 'company-1' }), MESSAGE)).toBe(
        'company-1'
      );
    });

    it('returns the active company before the home company', () => {
      expect(
        requireTenantScopeCompanyId(
          user({ companyId: 'company-1', activeCompanyId: 'company-2' }),
          MESSAGE
        )
      ).toBe('company-2');
    });

    it('returns the employee company when the user has no company of its own', () => {
      expect(
        requireTenantScopeCompanyId(
          user({ role: { code: 'EMPLOYEE' }, employee: { id: 'emp-1', companyId: 'company-1' } }),
          MESSAGE
        )
      ).toBe('company-1');
    });

    it('throws 403 with the given message for a tenant user with no company', () => {
      const call = () => requireTenantScopeCompanyId(user(), MESSAGE);
      expect(call).toThrow(ForbiddenException);
      expect(call).toThrow(MESSAGE);
    });

    it('throws 403 for a tenant user whose company ids are blank strings', () => {
      expect(() =>
        requireTenantScopeCompanyId(user({ companyId: '   ', activeCompanyId: '' }), MESSAGE)
      ).toThrow(ForbiddenException);
    });

    it('throws 403 when there is no user', () => {
      expect(() => requireTenantScopeCompanyId(undefined, MESSAGE)).toThrow(ForbiddenException);
    });

    it('returns null for a platform isSuperAdmin with no company', () => {
      expect(
        requireTenantScopeCompanyId(
          user({ role: { code: 'SUPER_ADMIN' }, isSuperAdmin: true }),
          MESSAGE
        )
      ).toBeNull();
    });

    it('returns the switched-into company for a platform isSuperAdmin with activeCompanyId', () => {
      expect(
        requireTenantScopeCompanyId(
          user({ role: { code: 'SUPER_ADMIN' }, isSuperAdmin: true, activeCompanyId: 'company-2' }),
          MESSAGE
        )
      ).toBe('company-2');
    });

    it('throws 403 for a tenant SUPER_ADMIN role holder with no company', () => {
      const tenantSuperAdmin = user({ role: { code: 'SUPER_ADMIN' }, isSuperAdmin: false });

      // The shared resolver still treats this caller as unscoped (tech debt);
      // the fail-closed variant must not.
      expect(resolveTenantScopeCompanyId(tenantSuperAdmin)).toBeNull();
      expect(() => requireTenantScopeCompanyId(tenantSuperAdmin, MESSAGE)).toThrow(
        ForbiddenException
      );
    });

    it('throws 403 when isSuperAdmin is truthy but not strictly true', () => {
      expect(() =>
        requireTenantScopeCompanyId(
          user({ role: { code: 'SUPER_ADMIN' }, isSuperAdmin: 'true' }),
          MESSAGE
        )
      ).toThrow(ForbiddenException);
    });

    it('returns the company of a tenant SUPER_ADMIN bound to a company', () => {
      expect(
        requireTenantScopeCompanyId(
          user({ role: { code: 'SUPER_ADMIN' }, companyId: 'company-1' }),
          MESSAGE
        )
      ).toBe('company-1');
    });
  });
});
