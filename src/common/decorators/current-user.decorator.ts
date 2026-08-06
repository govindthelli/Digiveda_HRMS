import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export const CurrentUser = createParamDecorator(
  (data: string | undefined, ctx: ExecutionContext) => {
    const request = ctx.switchToHttp().getRequest();
    const user = request.user;
    const tenantContext = request.tenantContext;

    if (!user) {
      return null;
    }

    const resolvedHomeCompanyId =
      tenantContext?.homeCompanyId ?? user?.employee?.companyId ?? user?.companyId;
    const resolvedActiveCompanyId =
      tenantContext?.activeCompanyId ?? tenantContext?.companyId ?? resolvedHomeCompanyId;
    const effectiveUser =
      tenantContext && typeof tenantContext === 'object'
        ? {
            ...user,
            homeCompanyId: resolvedHomeCompanyId,
            activeCompanyId: resolvedActiveCompanyId,
            employee:
              user.employee && typeof user.employee === 'object'
                ? {
                    ...user.employee,
                    homeCompanyId: resolvedHomeCompanyId,
                    activeCompanyId: resolvedActiveCompanyId,
                  }
                : user.employee,
          }
        : user;

    return data ? effectiveUser[data] : effectiveUser;
  }
);
