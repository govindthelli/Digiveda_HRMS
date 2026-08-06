import { TenantIsolationMiddleware } from './tenant-isolation.middleware';

describe('TenantIsolationMiddleware', () => {
  let middleware: TenantIsolationMiddleware;

  beforeEach(() => {
    middleware = new TenantIsolationMiddleware();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should set/get/clear tenant context', () => {
    middleware.setContext({
      companyId: 'company-1',
      isSuperAdmin: false,
      bypassTenantIsolation: false,
    });
    expect(middleware.getContext()).toEqual({
      companyId: 'company-1',
      isSuperAdmin: false,
      bypassTenantIsolation: false,
    });

    middleware.clearContext();
    expect(middleware.getContext()).toEqual({});
  });

  it('identifies models that require tenant scoping', () => {
    expect(middleware.isTenantScopedModel('Employee')).toBe(true);
    expect(middleware.isTenantScopedModel('Role')).toBe(true);
  });

  it('should isolate tenant context across concurrent async flows', async () => {
    const middlewareFn = middleware.createMiddleware();
    const next = jest.fn(async params => params.args.where.companyId);

    const runFor = (companyId: string, waitMs: number) =>
      middleware.runWithContext({ companyId }, async () => {
        await new Promise(resolve => setTimeout(resolve, waitMs));
        return middlewareFn(
          { model: 'Employee', action: 'findMany', args: { where: { isActive: true } } } as any,
          next
        );
      });

    const [companyA, companyB] = await Promise.all([
      runFor('company-a', 10),
      runFor('company-b', 0),
    ]);

    expect(companyA).toBe('company-a');
    expect(companyB).toBe('company-b');
  });

  it('should skip non-multi-tenant models and bypass contexts', async () => {
    const handler = middleware.createMiddleware();
    const next = jest.fn(async params => ({ ok: true, params }));

    await expect(
      handler({ model: 'UnknownModel', action: 'findMany', args: {} } as any, next)
    ).resolves.toEqual(
      expect.objectContaining({
        ok: true,
      })
    );

    middleware.setContext({ companyId: 'company-1', isSuperAdmin: true });
    await handler({ model: 'Employee', action: 'findMany', args: {} } as any, next);

    middleware.setContext({ companyId: 'company-1', bypassTenantIsolation: true });
    await handler({ model: 'Employee', action: 'findMany', args: {} } as any, next);

    middleware.setContext({});
    await handler({ model: 'Employee', action: 'findMany', args: {} } as any, next);

    expect(next).toHaveBeenCalledTimes(4);
  });

  it('should inject company filter for read/update/delete style actions', async () => {
    const handler = middleware.createMiddleware();
    const next = jest.fn(async params => params);
    middleware.setContext({ companyId: 'company-1' });

    const read = await handler(
      { model: 'Employee', action: 'findMany', args: { where: { isActive: true } } } as any,
      next
    );
    expect(read.args.where).toEqual({ isActive: true, companyId: 'company-1' });

    const update = await handler(
      { model: 'Employee', action: 'update', args: { where: { id: 'e-1' } } } as any,
      next
    );
    expect(update.args.where).toEqual({ id: 'e-1', companyId: 'company-1' });

    const count = await handler(
      { model: 'Employee', action: 'count', args: undefined } as any,
      next
    );
    expect(count.args.where).toEqual({ companyId: 'company-1' });
  });

  it('should inject companyId for create and validate cross-tenant create attempts', async () => {
    const handler = middleware.createMiddleware();
    const next = jest.fn(async params => params);
    middleware.setContext({ companyId: 'company-1' });

    const created = await handler(
      { model: 'Employee', action: 'create', args: { data: { name: 'Kapil' } } } as any,
      next
    );
    expect(created.args.data).toEqual({ name: 'Kapil', companyId: 'company-1' });

    await expect(
      handler(
        {
          model: 'Employee',
          action: 'create',
          args: { data: { name: 'Kapil', companyId: 'other-company' } },
        } as any,
        next
      )
    ).rejects.toThrow('Cannot create records for other companies');
  });

  it('should inject companyId for receipt scan persistence', async () => {
    const handler = middleware.createMiddleware();
    const next = jest.fn(async params => params);
    middleware.setContext({ companyId: 'company-1' });

    const created = await handler(
      {
        model: 'ReceiptScan',
        action: 'create',
        args: { data: { scannedById: 'emp-1', rawText: 'ACME STORE' } },
      } as any,
      next
    );

    expect(created.args.data).toEqual({
      scannedById: 'emp-1',
      rawText: 'ACME STORE',
      companyId: 'company-1',
    });
  });

  it('should inject companyId for createMany and validate bad records', async () => {
    const handler = middleware.createMiddleware();
    const next = jest.fn(async params => params);
    middleware.setContext({ companyId: 'company-1' });

    const created = await handler(
      {
        model: 'Employee',
        action: 'createMany',
        args: { data: [{ name: 'A' }, { name: 'B', companyId: 'company-1' }] },
      } as any,
      next
    );
    expect(created.args.data).toEqual([
      { name: 'A', companyId: 'company-1' },
      { name: 'B', companyId: 'company-1' },
    ]);

    await expect(
      handler(
        {
          model: 'Employee',
          action: 'createMany',
          args: { data: [{ name: 'A', companyId: 'other-company' }] },
        } as any,
        next
      )
    ).rejects.toThrow('Cannot create records for other companies');
  });

  it('should inject tenant data for upsert and pass through unknown actions', async () => {
    const handler = middleware.createMiddleware();
    const next = jest.fn(async params => params);
    middleware.setContext({ companyId: 'company-1' });

    const upserted = await handler(
      {
        model: 'Employee',
        action: 'upsert',
        args: { where: { id: 'e-1' }, create: { name: 'A' }, update: { name: 'B' } },
      } as any,
      next
    );

    expect(upserted.args.where).toEqual({ id: 'e-1', companyId: 'company-1' });
    expect(upserted.args.create).toEqual({ name: 'A', companyId: 'company-1' });
    expect(upserted.args.update).toEqual({ name: 'B', companyId: 'company-1' });

    const passthrough = await handler(
      { model: 'Employee', action: 'executeRaw', args: { foo: 'bar' } } as any,
      next
    );
    expect(passthrough.args).toEqual({ foo: 'bar' });
  });

  it('should allow tenant reads of system roles but restrict writes to company-scoped custom roles', async () => {
    const handler = middleware.createMiddleware();
    const next = jest.fn(async params => params);
    middleware.setContext({ companyId: 'company-1' });

    const read = await handler(
      { model: 'Role', action: 'findMany', args: { where: { code: 'EMPLOYEE' } } } as any,
      next
    );
    expect(read.args.where).toEqual({
      AND: [
        { code: 'EMPLOYEE' },
        { OR: [{ companyId: 'company-1' }, { companyId: null, isSystem: true }] },
      ],
    });

    const update = await handler(
      { model: 'Role', action: 'update', args: { where: { id: 'role-1' } } } as any,
      next
    );
    // The tenant scope is MERGED into the unique where (extended-where-unique), not wrapped
    // in a top-level AND — Prisma's update/delete reject an AND array, which previously 500'd
    // every non-super-admin role mutation.
    expect(update.args.where).toEqual({
      id: 'role-1',
      companyId: 'company-1',
      isSystem: false,
    });

    const created = await handler(
      { model: 'Role', action: 'create', args: { data: { name: 'Manager' } } } as any,
      next
    );
    expect(created.args.data).toEqual({
      name: 'Manager',
      companyId: 'company-1',
      isSystem: false,
    });

    await expect(
      handler(
        {
          model: 'Role',
          action: 'create',
          args: { data: { name: 'Blocked', isSystem: true } },
        } as any,
        next
      )
    ).rejects.toThrow('Cannot create system roles in tenant scope');
  });

  it('should expose private helper behavior via direct invocation', () => {
    const where = (middleware as any).addWhereFilter(
      { where: { companyId: 'other-company', name: 'n' } },
      'company-1'
    );
    expect(where.where).toEqual({ companyId: 'company-1', name: 'n' });

    const create = (middleware as any).addCompanyIdToCreate(undefined, 'company-1');
    expect(create).toEqual({ data: { companyId: 'company-1' } });

    const many = (middleware as any).addCompanyIdToCreateMany(undefined, 'company-1');
    expect(many).toEqual({ data: [] });

    const upsert = (middleware as any).addCompanyIdToUpsert(undefined, 'company-1');
    expect(upsert).toEqual({
      where: { companyId: 'company-1' },
      create: { companyId: 'company-1' },
      update: { companyId: 'company-1' },
    });

    const roleRead = (middleware as any).addRoleReadFilter(
      { where: { code: 'EMPLOYEE' } },
      'company-1'
    );
    expect(roleRead.where).toEqual({
      AND: [
        { code: 'EMPLOYEE' },
        { OR: [{ companyId: 'company-1' }, { companyId: null, isSystem: true }] },
      ],
    });

    const roleUpsert = (middleware as any).addRoleCompanyIdToUpsert(undefined, 'company-1');
    expect(roleUpsert).toEqual({
      where: { companyId: 'company-1', isSystem: false },
      create: { companyId: 'company-1', isSystem: false },
      update: { companyId: 'company-1', isSystem: false },
    });
  });
});
