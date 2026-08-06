/**
 * Prisma Middleware for Soft Delete
 *
 * Automatically filters out soft-deleted records from queries and
 * converts delete operations to soft deletes.
 */

import { Prisma } from '@prisma/client';
import { SOFT_DELETE_MODELS } from '../prisma/prisma-schema-metadata';

/**
 * Creates Prisma middleware for soft delete functionality
 *
 * Features:
 * 1. Automatically excludes deleted records from findMany, findFirst, findUnique
 * 2. Converts delete operations to update with deletedAt timestamp
 * 3. Allows explicit inclusion of deleted records via query param
 *
 * @example
 * // In your PrismaService
 * this.$use(softDeleteMiddleware());
 */
export function softDeleteMiddleware(): Prisma.Middleware {
  return async (params, next) => {
    const model = params.model;

    // Only apply to models that support soft delete
    if (!model || !SOFT_DELETE_MODELS.has(model)) {
      return next(params);
    }

    // Handle DELETE operations - convert to soft delete
    if (params.action === 'delete') {
      params.action = 'update';
      params.args.data = { deletedAt: new Date() };
      return next(params);
    }

    // Handle DELETE MANY operations - convert to soft delete
    if (params.action === 'deleteMany') {
      params.action = 'updateMany';
      if (params.args.data) {
        params.args.data.deletedAt = new Date();
      } else {
        params.args.data = { deletedAt: new Date() };
      }
      return next(params);
    }

    // Handle READ operations - exclude deleted records unless explicitly included
    if (
      params.action === 'findUnique' ||
      params.action === 'findFirst' ||
      params.action === 'findMany' ||
      params.action === 'count'
    ) {
      // Check if query explicitly wants to include deleted records
      const includeDeleted = params.args?.includeDeleted === true;

      // Remove the custom includeDeleted param before passing to Prisma
      if (params.args?.includeDeleted !== undefined) {
        delete params.args.includeDeleted;
      }

      // Don't filter if explicitly requested to include deleted
      if (includeDeleted) {
        return next(params);
      }

      // Add deletedAt: null filter to exclude soft-deleted records
      if (!params.args) {
        params.args = {};
      }

      if (!params.args.where) {
        params.args.where = {};
      }

      // Only add filter if not already specified
      if (params.args.where.deletedAt === undefined) {
        params.args.where.deletedAt = null;
      }
    }

    // Handle UPDATE operations - don't allow updating deleted records unless restoring
    if (params.action === 'update' || params.action === 'updateMany') {
      const isRestore = params.args?.data?.deletedAt === null;

      // If not restoring, ensure we're not updating deleted records
      if (!isRestore) {
        if (!params.args.where) {
          params.args.where = {};
        }

        // Only add filter if not already specified
        if (params.args.where.deletedAt === undefined) {
          params.args.where.deletedAt = null;
        }
      }
    }

    return next(params);
  };
}

/**
 * Helper function to include deleted records in a query
 *
 * @example
 * const users = await prisma.user.findMany(withDeleted());
 * const user = await prisma.user.findFirst(withDeleted({ where: { email } }));
 */
export function withDeleted<T extends Record<string, any>>(args?: T): T & { includeDeleted: true } {
  return {
    ...args,
    includeDeleted: true,
  } as T & { includeDeleted: true };
}

/**
 * Helper function to find only deleted records
 *
 * @example
 * const deletedUsers = await prisma.user.findMany(onlyDeleted());
 */
export function onlyDeleted<T extends Record<string, any>>(args?: T): T {
  const baseArgs = { ...(args ?? {}) } as T & { where?: Record<string, any> };
  baseArgs.where = { ...(baseArgs.where ?? {}), deletedAt: { not: null } };
  return baseArgs as T;
}
