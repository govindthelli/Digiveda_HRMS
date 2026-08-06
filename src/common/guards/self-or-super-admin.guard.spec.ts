import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { SelfOrSuperAdminGuard } from './self-or-super-admin.guard';

function createContext(request: Record<string, unknown>): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as ExecutionContext;
}

describe('SelfOrSuperAdminGuard', () => {
  it('allows users to access their own resource', () => {
    const guard = new SelfOrSuperAdminGuard('id');

    expect(
      guard.canActivate(
        createContext({
          user: { id: 'user-1', isSuperAdmin: false },
          params: { id: 'user-1' },
        })
      )
    ).toBe(true);
  });

  it('allows super admins to access any resource', () => {
    const guard = new SelfOrSuperAdminGuard('id');

    expect(
      guard.canActivate(
        createContext({
          user: { id: 'admin-1', isSuperAdmin: true },
          params: { id: 'user-2' },
        })
      )
    ).toBe(true);
  });

  it('rejects cross-user access for non-super-admins', () => {
    const guard = new SelfOrSuperAdminGuard('id');

    expect(() =>
      guard.canActivate(
        createContext({
          user: { id: 'user-1', isSuperAdmin: false },
          params: { id: 'user-2' },
        })
      )
    ).toThrow(ForbiddenException);
  });
});
