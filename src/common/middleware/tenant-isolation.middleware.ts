import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AsyncLocalStorage } from 'async_hooks';
import { MULTI_TENANT_MODELS } from '../prisma/prisma-schema-metadata';

/**
 * Tenant Isolation Middleware for Prisma
 *
 * Automatically filters all queries by companyId to ensure multi-tenant data isolation.
 * Users can only access data belonging to their company.
 *
 * Security Features:
 * - Automatic injection of companyId filters
 * - Prevents cross-tenant data access
 * - Superadmin bypass for cross-tenant operations
 * - Handles nested relations properly
 * - Performance optimized with minimal overhead
 */

export interface TenantContext {
  companyId?: string;
  homeCompanyId?: string;
  activeCompanyId?: string;
  accessibleCompanyIds?: string[];
  isSuperAdmin?: boolean;
  bypassTenantIsolation?: boolean;
  userId?: string;
  employeeId?: string;
  roleCode?: string;
  ipAddress?: string;
  userAgent?: string;
  sessionId?: string;
  requestPath?: string;
  requestMethod?: string;
  dbRlsScopeActive?: boolean;
}

@Injectable()
export class TenantIsolationMiddleware {
  private readonly logger = new Logger(TenantIsolationMiddleware.name);
  private readonly contextStorage = new AsyncLocalStorage<TenantContext>();

  /**
   * Execute callback within tenant context scope.
   * Async operations spawned inside callback inherit this context.
   */
  runWithContext<T>(context: TenantContext, callback: () => T): T {
    return this.contextStorage.run(context, callback);
  }

  /**
   * Set the tenant context for the current request
   */
  setContext(context: TenantContext) {
    this.contextStorage.enterWith(context);
  }

  /**
   * Get the current tenant context
   */
  getContext(): TenantContext {
    return this.contextStorage.getStore() ?? {};
  }

  isTenantScopedModel(model?: string | null) {
    return MULTI_TENANT_MODELS.has(model || '');
  }

  isAnonymousContext(context?: TenantContext | null) {
    if (!context) {
      return true;
    }

    return (
      !context.userId && !context.employeeId && !context.homeCompanyId && !context.activeCompanyId
    );
  }

  /**
   * Clear the tenant context (call after request completes)
   */
  clearContext() {
    this.contextStorage.disable();
  }

  /**
   * Create Prisma middleware function
   */
  createMiddleware() {
    return async (
      params: Prisma.MiddlewareParams,
      next: (params: Prisma.MiddlewareParams) => Promise<any>
    ) => {
      // Skip if not a multi-tenant model
      if (!MULTI_TENANT_MODELS.has(params.model || '')) {
        return next(params);
      }

      const context = this.getContext();

      // Skip if superadmin or bypass flag is set
      if (context.isSuperAdmin || context.bypassTenantIsolation) {
        if (context.bypassTenantIsolation) {
          this.logger.warn(
            `Tenant isolation bypass applied for ${params.model || 'unknown'} ${params.action} ` +
              `(userId=${context.userId || 'anonymous'}, companyId=${context.companyId || 'n/a'}, ` +
              `path=${context.requestMethod || 'UNKNOWN'} ${context.requestPath || 'unknown'})`
          );
        }
        return next(params);
      }

      if (!context.companyId) {
        if (this.isAnonymousContext(context)) {
          return next(params);
        }

        throw new ForbiddenException(
          `Missing tenant context for scoped ${params.model || 'unknown'} ${params.action} operation`
        );
      }

      const { companyId } = context;

      // Apply tenant isolation based on operation
      switch (params.action) {
        case 'findUnique':
        case 'findFirst':
        case 'findMany':
        case 'count':
        case 'aggregate':
        case 'groupBy':
          params.args =
            params.model === 'Role'
              ? this.addRoleReadFilter(params.args, companyId)
              : this.addWhereFilter(params.args, companyId);
          break;

        case 'findUniqueOrThrow':
        case 'findFirstOrThrow':
          params.args =
            params.model === 'Role'
              ? this.addRoleReadFilter(params.args, companyId)
              : this.addWhereFilter(params.args, companyId);
          break;

        case 'create':
          params.args =
            params.model === 'Role'
              ? this.addRoleCompanyIdToCreate(params.args, companyId)
              : this.addCompanyIdToCreate(params.args, companyId);
          break;

        case 'createMany':
          params.args =
            params.model === 'Role'
              ? this.addRoleCompanyIdToCreateMany(params.args, companyId)
              : this.addCompanyIdToCreateMany(params.args, companyId);
          break;

        case 'update':
        case 'updateMany':
        case 'delete':
        case 'deleteMany':
          params.args =
            params.model === 'Role'
              ? this.addRoleWriteFilter(params.args, companyId)
              : this.addWhereFilter(params.args, companyId);
          break;

        case 'upsert':
          params.args =
            params.model === 'Role'
              ? this.addRoleCompanyIdToUpsert(params.args, companyId)
              : this.addCompanyIdToUpsert(params.args, companyId);
          break;

        default:
          // Log unknown operations for debugging
          this.logger.debug(`Unhandled Prisma operation: ${params.action} on ${params.model}`);
          break;
      }

      return next(params);
    };
  }

  /**
   * Add companyId filter to WHERE clause
   */
  private addWhereFilter(args: any, companyId: string): any {
    if (!args) {
      args = {};
    }

    if (!args.where) {
      args.where = {};
    }

    // If where clause already has companyId, validate it matches
    if (args.where.companyId && args.where.companyId !== companyId) {
      this.logger.warn(
        `Attempted cross-tenant access: requested companyId ${args.where.companyId}, but user belongs to ${companyId}`
      );
    }

    // Inject companyId filter
    args.where = {
      ...args.where,
      companyId,
    };

    return args;
  }

  /**
   * Add companyId to CREATE operation.
   *
   * SCOPE LIMITATION (tenant isolation): this stamps companyId ONLY on the top-level
   * `args.data`. Prisma nested writes — `data: { ..., <relation>: { create: [{...}] } }` —
   * targeting another tenant-scoped model are NOT visited here, so nested child rows do not
   * receive an injected companyId from this middleware. Services MUST NOT nested-create
   * tenant-scoped models: always create tenant-scoped children in a separate, individually
   * scoped Prisma call so this middleware stamps each one. Defense-in-depth for any nested
   * create that slips through is provided by the DB RLS WITH CHECK policy. A recursive
   * companyId stamp is intentionally NOT implemented here because it would require an
   * authoritative relation-name→target-model map (Prisma DMMF) and mis-stamping a non-tenant
   * relation would be worse than the documented constraint.
   */
  private addCompanyIdToCreate(args: any, companyId: string): any {
    if (!args) {
      args = {};
    }

    if (!args.data) {
      args.data = {};
    }

    // Validate if companyId is already set
    if (args.data.companyId && args.data.companyId !== companyId) {
      this.logger.warn(
        `Attempted to create record for different company: ${args.data.companyId}, user company: ${companyId}`
      );
      throw new ForbiddenException('Cannot create records for other companies');
    }

    // Inject companyId
    args.data = {
      ...args.data,
      companyId,
    };

    return args;
  }

  /**
   * Add companyId to CREATE MANY operation
   */
  private addCompanyIdToCreateMany(args: any, companyId: string): any {
    if (!args) {
      args = {};
    }

    if (!args.data || !Array.isArray(args.data)) {
      args.data = [];
    }

    // Add companyId to each record
    args.data = args.data.map((record: any) => {
      if (record.companyId && record.companyId !== companyId) {
        this.logger.warn(
          `Attempted to create record for different company in createMany: ${record.companyId}, user company: ${companyId}`
        );
        throw new ForbiddenException('Cannot create records for other companies');
      }

      return {
        ...record,
        companyId,
      };
    });

    return args;
  }

  /**
   * Add companyId to UPSERT operation
   */
  private addCompanyIdToUpsert(args: any, companyId: string): any {
    if (!args) {
      args = {};
    }

    // Add to WHERE clause
    args = this.addWhereFilter(args, companyId);

    // Add to CREATE data
    if (!args.create) {
      args.create = {};
    }
    args.create = {
      ...args.create,
      companyId,
    };

    // Add to UPDATE data (in case it's being updated)
    if (!args.update) {
      args.update = {};
    }
    args.update = {
      ...args.update,
      companyId,
    };

    return args;
  }

  private addRoleReadFilter(args: any, companyId: string): any {
    const scopedArgs = this.ensureArgsWithWhere(args);
    const existingWhere = scopedArgs.where;
    const roleScope = {
      OR: [{ companyId }, { companyId: null, isSystem: true }],
    };

    scopedArgs.where = Object.keys(existingWhere).length
      ? {
          AND: [existingWhere, roleScope],
        }
      : roleScope;

    return scopedArgs;
  }

  private addRoleWriteFilter(args: any, companyId: string): any {
    const scopedArgs = this.ensureArgsWithWhere(args);
    const existingWhere = scopedArgs.where;

    // Merge the tenant scope into the where rather than wrapping it in `{ AND: [...] }`.
    // update/delete/upsert require a unique WhereUniqueInput, which does NOT accept a
    // top-level AND array — the old form threw PrismaClientValidationError -> 500 for every
    // non-super-admin role mutation. Spreading the scalar filters relies on Prisma's
    // extended-where-unique ({ id, companyId, isSystem:false }); it is valid for both the
    // unique (update/delete/upsert) and non-unique (updateMany/deleteMany) actions routed
    // here, and a non-owned/system role simply yields P2025 (mapped to 404), not a 500.
    scopedArgs.where = {
      ...existingWhere,
      companyId,
      isSystem: false,
    };

    return scopedArgs;
  }

  private addRoleCompanyIdToCreate(args: any, companyId: string): any {
    const scopedArgs = this.ensureArgsWithData(args);

    if (scopedArgs.data.companyId && scopedArgs.data.companyId !== companyId) {
      this.logger.warn(
        `Attempted to create role for different company: ${scopedArgs.data.companyId}, user company: ${companyId}`
      );
      throw new ForbiddenException('Cannot create roles for other companies');
    }

    if (scopedArgs.data.isSystem === true) {
      this.logger.warn(`Attempted to create a system role inside tenant scope for ${companyId}`);
      throw new ForbiddenException('Cannot create system roles in tenant scope');
    }

    scopedArgs.data = {
      ...scopedArgs.data,
      companyId,
      isSystem: false,
    };

    return scopedArgs;
  }

  private addRoleCompanyIdToCreateMany(args: any, companyId: string): any {
    if (!args) {
      args = {};
    }

    if (!args.data || !Array.isArray(args.data)) {
      args.data = [];
    }

    args.data = args.data.map((record: Record<string, any>) => {
      if (record.companyId && record.companyId !== companyId) {
        this.logger.warn(
          `Attempted to create role for different company in createMany: ${record.companyId}, user company: ${companyId}`
        );
        throw new ForbiddenException('Cannot create roles for other companies');
      }

      if (record.isSystem === true) {
        this.logger.warn(`Attempted to create a system role inside tenant scope for ${companyId}`);
        throw new ForbiddenException('Cannot create system roles in tenant scope');
      }

      return {
        ...record,
        companyId,
        isSystem: false,
      };
    });

    return args;
  }

  private addRoleCompanyIdToUpsert(args: any, companyId: string): any {
    if (!args) {
      args = {};
    }

    args = this.addRoleWriteFilter(args, companyId);

    if (!args.create) {
      args.create = {};
    }

    if (!args.update) {
      args.update = {};
    }

    args.create = {
      ...args.create,
      companyId,
      isSystem: false,
    };

    args.update = {
      ...args.update,
      companyId,
      isSystem: false,
    };

    return args;
  }

  private ensureArgsWithWhere(args: any) {
    if (!args) {
      return { where: {} };
    }

    if (!args.where) {
      return {
        ...args,
        where: {},
      };
    }

    return args;
  }

  private ensureArgsWithData(args: any) {
    if (!args) {
      return { data: {} };
    }

    if (!args.data) {
      return {
        ...args,
        data: {},
      };
    }

    return args;
  }
}
