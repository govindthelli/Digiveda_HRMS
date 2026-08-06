import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma';

type CacheEntry<T> = {
  value: T;
  expiresAt: number;
};

@Injectable()
export class CompanyHierarchyCacheService {
  private readonly logger = new Logger(CompanyHierarchyCacheService.name);
  private readonly ttlMs = 5 * 60 * 1000;
  private readonly rootCompanyCache = new Map<string, CacheEntry<string>>();
  private readonly hierarchyCache = new Map<string, CacheEntry<string[]>>();

  constructor(private readonly prisma: PrismaService) {}

  async getRootCompanyId(companyId: string): Promise<string> {
    const cached = this.getCacheValue(this.rootCompanyCache, companyId);
    if (cached) {
      return cached;
    }

    let cursorId = companyId;
    const visited = new Set<string>();

    while (cursorId) {
      if (visited.has(cursorId)) {
        throw new ForbiddenException('Invalid company hierarchy detected');
      }
      visited.add(cursorId);

      const company = await this.prisma.company.findUnique({
        where: { id: cursorId },
        select: { id: true, parentCompanyId: true },
      });

      if (!company) {
        throw new ForbiddenException('Authenticated company no longer exists');
      }

      if (!company.parentCompanyId) {
        this.setCacheValue(this.rootCompanyCache, companyId, company.id);
        return company.id;
      }

      cursorId = company.parentCompanyId;
    }

    this.setCacheValue(this.rootCompanyCache, companyId, companyId);
    return companyId;
  }

  async getHierarchyIds(rootCompanyId: string): Promise<string[]> {
    const cached = this.getCacheValue(this.hierarchyCache, rootCompanyId);
    if (cached) {
      return cached;
    }

    const visited = new Set<string>();
    const queue = [rootCompanyId];
    const hierarchyIds: string[] = [];

    while (queue.length > 0) {
      const currentId = queue.shift();
      if (!currentId || visited.has(currentId)) {
        continue;
      }

      visited.add(currentId);
      hierarchyIds.push(currentId);

      const children = await this.prisma.company.findMany({
        where: { parentCompanyId: currentId, isActive: true },
        select: { id: true },
      });

      for (const child of children) {
        if (!visited.has(child.id)) {
          queue.push(child.id);
        }
      }
    }

    if (hierarchyIds.length === 0) {
      this.logger.warn(`No hierarchy entries resolved for root company ${rootCompanyId}`);
      hierarchyIds.push(rootCompanyId);
    }

    this.setCacheValue(this.hierarchyCache, rootCompanyId, hierarchyIds);
    return hierarchyIds;
  }

  invalidate(companyId?: string) {
    if (!companyId) {
      this.rootCompanyCache.clear();
      this.hierarchyCache.clear();
      return;
    }

    this.rootCompanyCache.delete(companyId);
    this.hierarchyCache.delete(companyId);
  }

  private getCacheValue<T>(cache: Map<string, CacheEntry<T>>, key: string): T | undefined {
    const entry = cache.get(key);
    if (!entry) {
      return undefined;
    }

    if (entry.expiresAt <= Date.now()) {
      cache.delete(key);
      return undefined;
    }

    return entry.value;
  }

  private setCacheValue<T>(cache: Map<string, CacheEntry<T>>, key: string, value: T) {
    cache.set(key, {
      value,
      expiresAt: Date.now() + this.ttlMs,
    });
  }
}
