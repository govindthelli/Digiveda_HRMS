import { createParamDecorator, ExecutionContext } from '@nestjs/common';

/**
 * Extract tenant context from the current request
 *
 * Usage:
 * @Get()
 * async findAll(@TenantContext() context: { companyId: string; isSuperAdmin: boolean }) {
 *   // Access context.companyId and context.isSuperAdmin
 * }
 */
export const TenantContext = createParamDecorator((data: unknown, ctx: ExecutionContext) => {
  const request = ctx.switchToHttp().getRequest();
  const user = request.user;
  const tenantContext = request.tenantContext;

  if (!user && !tenantContext) {
    return {
      companyId: undefined,
      isSuperAdmin: false,
    };
  }

  return {
    companyId:
      tenantContext?.activeCompanyId ?? tenantContext?.companyId ?? user?.employee?.companyId,
    isSuperAdmin: (tenantContext?.isSuperAdmin ?? user?.isSuperAdmin) || false,
  };
});

/**
 * Decorator to bypass tenant isolation for specific routes
 * Use with caution - only for superadmin operations
 *
 * Usage:
 * @Get('/cross-tenant-report')
 * @BypassTenantIsolation()
 * async getCrossTenantReport() {
 *   // This route can access data from all companies
 * }
 */
export const BypassTenantIsolation = (): ClassDecorator & MethodDecorator => {
  return ((target: object, _propertyKey?: string | symbol, descriptor?: PropertyDescriptor) => {
    const metadataTarget = descriptor?.value ?? target;
    Reflect.defineMetadata('bypassTenantIsolation', true, metadataTarget);
  }) as ClassDecorator & MethodDecorator;
};
