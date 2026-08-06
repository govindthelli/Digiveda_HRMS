/**
 * Base Service with Soft Delete Functionality
 *
 * Provides common methods for soft delete operations that can be extended by entity services.
 */

import { NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

export interface SoftDeleteOptions {
  /**
   * Whether to include deleted records in the query
   * @default false
   */
  includeDeleted?: boolean;
}

export interface RestoreOptions {
  /**
   * User ID who performed the restore action (for audit trail)
   */
  restoredBy?: string;
}

/**
 * Base class for services that support soft delete
 */
export abstract class SoftDeleteService<T> {
  protected abstract readonly prisma: PrismaClient;
  protected abstract readonly modelName: string;

  /**
   * Get the Prisma model delegate for the entity
   */
  protected abstract getModel(): any;

  /**
   * Build where clause that excludes soft-deleted records by default
   */
  protected buildWhereClause(where: any = {}, options: SoftDeleteOptions = {}): any {
    if (options.includeDeleted) {
      return where;
    }

    return {
      ...where,
      deletedAt: null,
    };
  }

  /**
   * Find all records (excluding deleted by default)
   */
  async findAll(options: SoftDeleteOptions = {}): Promise<T[]> {
    const model = this.getModel();
    return model.findMany({
      where: this.buildWhereClause({}, options),
    });
  }

  /**
   * Find one record by ID (excluding deleted by default)
   */
  async findOne(id: string, options: SoftDeleteOptions = {}): Promise<T | null> {
    const model = this.getModel();
    return model.findFirst({
      where: this.buildWhereClause({ id }, options),
    });
  }

  /**
   * Soft delete a record by setting deletedAt timestamp
   * @param id - Record ID to soft delete
   * @returns The soft-deleted record
   */
  async softDelete(id: string): Promise<T> {
    const model = this.getModel();

    // First check if record exists and is not already deleted
    const existing = await model.findFirst({
      where: { id, deletedAt: null },
    });

    if (!existing) {
      throw new NotFoundException(`${this.modelName} with ID ${id} not found or already deleted`);
    }

    return model.update({
      where: { id },
      data: {
        deletedAt: new Date(),
      },
    });
  }

  /**
   * Soft delete multiple records
   * @param ids - Array of record IDs to soft delete
   * @returns Count of deleted records
   */
  async softDeleteMany(ids: string[]): Promise<{ count: number }> {
    const model = this.getModel();

    return model.updateMany({
      where: {
        id: { in: ids },
        deletedAt: null, // Only delete records that aren't already deleted
      },
      data: {
        deletedAt: new Date(),
      },
    });
  }

  /**
   * Restore a soft-deleted record
   * @param id - Record ID to restore
   * @param options - Restore options
   * @returns The restored record
   */
  async restore(id: string, _options: RestoreOptions = {}): Promise<T> {
    const model = this.getModel();

    // First check if record exists and is deleted
    const existing = await model.findFirst({
      where: { id, deletedAt: { not: null } },
    });

    if (!existing) {
      throw new NotFoundException(`${this.modelName} with ID ${id} not found or not deleted`);
    }

    return model.update({
      where: { id },
      data: {
        deletedAt: null,
      },
    });
  }

  /**
   * Restore multiple soft-deleted records
   * @param ids - Array of record IDs to restore
   * @returns Count of restored records
   */
  async restoreMany(ids: string[]): Promise<{ count: number }> {
    const model = this.getModel();

    return model.updateMany({
      where: {
        id: { in: ids },
        deletedAt: { not: null }, // Only restore records that are deleted
      },
      data: {
        deletedAt: null,
      },
    });
  }

  /**
   * Permanently delete a record (use with caution!)
   * @param id - Record ID to permanently delete
   * @returns The deleted record
   */
  async hardDelete(id: string): Promise<T> {
    const model = this.getModel();

    // Optionally, you can check if it's soft-deleted first
    const existing = await model.findUnique({
      where: { id },
    });

    if (!existing) {
      throw new NotFoundException(`${this.modelName} with ID ${id} not found`);
    }

    return model.delete({
      where: { id },
    });
  }

  /**
   * Get only deleted records
   */
  async findDeleted(): Promise<T[]> {
    const model = this.getModel();

    return model.findMany({
      where: {
        deletedAt: { not: null },
      },
      orderBy: {
        deletedAt: 'desc',
      },
    });
  }

  /**
   * Check if a record is soft-deleted
   */
  async isDeleted(id: string): Promise<boolean> {
    const model = this.getModel();

    const record = await model.findUnique({
      where: { id },
      select: { deletedAt: true },
    });

    return record?.deletedAt !== null;
  }

  /**
   * Count records (excluding deleted by default)
   */
  async count(options: SoftDeleteOptions = {}): Promise<number> {
    const model = this.getModel();

    return model.count({
      where: this.buildWhereClause({}, options),
    });
  }
}
