import { ForbiddenException } from '@nestjs/common';
import { SearchController } from './search.controller';

describe('SearchController', () => {
  let controller: SearchController;
  let service: {
    isAvailable: jest.Mock;
    search: jest.Mock;
    deleteIndex: jest.Mock;
    createIndex: jest.Mock;
    getHealthSnapshot: jest.Mock;
  };

  beforeEach(() => {
    service = {
      isAvailable: jest.fn().mockReturnValue(true),
      search: jest.fn().mockResolvedValue({
        total: 0,
        hits: [],
        aggregations: undefined,
        took: 1,
      }),
      deleteIndex: jest.fn(),
      createIndex: jest.fn(),
      getHealthSnapshot: jest.fn().mockResolvedValue({ enabled: true, connected: true }),
    };

    controller = new SearchController(service as any);
  });

  it('scopes search requests to the authenticated user company', async () => {
    await controller.search(
      {
        query: 'engineer',
      } as any,
      {
        activeCompanyId: 'company-1',
        employee: { companyId: 'company-1' },
        role: { code: 'HR_ADMIN' },
      } as any
    );

    expect(service.search).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-1',
      })
    );
  });

  it('rejects cross-company search requests for non-super-admin users', async () => {
    await expect(
      controller.search(
        {
          query: 'engineer',
          companyId: 'company-2',
        } as any,
        {
          activeCompanyId: 'company-1',
          employee: { companyId: 'company-1' },
          role: { code: 'HR_ADMIN' },
        } as any
      )
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows super-admin users to target an explicit tenant scope', async () => {
    await controller.search(
      {
        query: 'engineer',
        companyId: 'company-2',
      } as any,
      {
        activeCompanyId: 'company-1',
        employee: { companyId: 'company-1' },
        role: { code: 'SUPER_ADMIN' },
        isSuperAdmin: true,
      } as any
    );

    expect(service.search).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-2',
      })
    );
  });
});
