import { ForbiddenException } from '@nestjs/common';
import { CompanyHierarchyCacheService } from './company-hierarchy-cache.service';

describe('CompanyHierarchyCacheService', () => {
  let service: CompanyHierarchyCacheService;
  let prisma: any;

  beforeEach(() => {
    prisma = {
      company: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
      },
    };
    service = new CompanyHierarchyCacheService(prisma);
  });

  it('caches resolved root company ids', async () => {
    prisma.company.findUnique.mockResolvedValue({ id: 'root-1', parentCompanyId: null });

    await expect(service.getRootCompanyId('root-1')).resolves.toBe('root-1');
    await expect(service.getRootCompanyId('root-1')).resolves.toBe('root-1');

    expect(prisma.company.findUnique).toHaveBeenCalledTimes(1);
  });

  it('walks and caches hierarchy descendants breadth-first', async () => {
    prisma.company.findMany
      .mockResolvedValueOnce([{ id: 'child-1' }, { id: 'child-2' }])
      .mockResolvedValueOnce([{ id: 'grandchild-1' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    await expect(service.getHierarchyIds('root-1')).resolves.toEqual([
      'root-1',
      'child-1',
      'child-2',
      'grandchild-1',
    ]);
  });

  it('rejects invalid parent cycles', async () => {
    prisma.company.findUnique
      .mockResolvedValueOnce({ id: 'child-1', parentCompanyId: 'parent-1' })
      .mockResolvedValueOnce({ id: 'parent-1', parentCompanyId: 'child-1' });

    await expect(service.getRootCompanyId('child-1')).rejects.toBeInstanceOf(ForbiddenException);
  });
});
