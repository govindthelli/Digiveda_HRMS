import { onlyDeleted, softDeleteMiddleware, withDeleted } from './soft-delete.middleware';

describe('softDeleteMiddleware', () => {
  it('passes through unsupported models unchanged', async () => {
    const middleware = softDeleteMiddleware();
    const params: any = { model: 'Company', action: 'findMany', args: { where: { id: 1 } } };
    const next = jest.fn().mockResolvedValue('ok');

    await expect(middleware(params, next)).resolves.toBe('ok');
    expect(next).toHaveBeenCalledWith(params);
    expect(params.args.where).toEqual({ id: 1 });
  });

  it('auto-discovers new deletedAt models instead of relying on a hardcoded allowlist', async () => {
    const middleware = softDeleteMiddleware();
    const params: any = {
      model: 'Loan',
      action: 'findMany',
      args: { where: { employeeId: 'e1' } },
    };
    const next = jest.fn().mockResolvedValue('ok');

    await middleware(params, next);

    expect(params.args.where).toEqual({ employeeId: 'e1', deletedAt: null });
  });

  it('converts delete to update with deletedAt timestamp', async () => {
    const middleware = softDeleteMiddleware();
    const params: any = { model: 'User', action: 'delete', args: {} };
    const next = jest.fn().mockResolvedValue('ok');

    await middleware(params, next);

    expect(params.action).toBe('update');
    expect(params.args.data.deletedAt).toBeInstanceOf(Date);
  });

  it('converts deleteMany to updateMany and preserves existing data', async () => {
    const middleware = softDeleteMiddleware();
    const params: any = {
      model: 'Department',
      action: 'deleteMany',
      args: { data: { updatedBy: 'user-1' } },
    };
    const next = jest.fn().mockResolvedValue('ok');

    await middleware(params, next);

    expect(params.action).toBe('updateMany');
    expect(params.args.data.updatedBy).toBe('user-1');
    expect(params.args.data.deletedAt).toBeInstanceOf(Date);
  });

  it('creates deleteMany data when args.data is missing', async () => {
    const middleware = softDeleteMiddleware();
    const params: any = { model: 'User', action: 'deleteMany', args: {} };
    const next = jest.fn().mockResolvedValue('ok');

    await middleware(params, next);

    expect(params.action).toBe('updateMany');
    expect(params.args.data.deletedAt).toBeInstanceOf(Date);
  });

  it('adds deletedAt: null filter for read queries by default', async () => {
    const middleware = softDeleteMiddleware();
    const params: any = { model: 'User', action: 'findMany', args: {} };
    const next = jest.fn().mockResolvedValue('ok');

    await middleware(params, next);

    expect(params.args.where).toEqual({ deletedAt: null });
  });

  it('does not override explicit deletedAt filter in read queries', async () => {
    const middleware = softDeleteMiddleware();
    const params: any = {
      model: 'User',
      action: 'findFirst',
      args: { where: { deletedAt: { not: null } } },
    };
    const next = jest.fn().mockResolvedValue('ok');

    await middleware(params, next);

    expect(params.args.where.deletedAt).toEqual({ not: null });
  });

  it('supports includeDeleted flag and strips custom param before prisma call', async () => {
    const middleware = softDeleteMiddleware();
    const params: any = {
      model: 'Department',
      action: 'count',
      args: { includeDeleted: true, where: { code: 'ENG' } },
    };
    const next = jest.fn().mockResolvedValue('ok');

    await middleware(params, next);

    expect(params.args.includeDeleted).toBeUndefined();
    expect(params.args.where).toEqual({ code: 'ENG' });
  });

  it('adds deletedAt filter for updates unless restoring', async () => {
    const middleware = softDeleteMiddleware();
    const updateParams: any = {
      model: 'User',
      action: 'update',
      args: { where: { id: 'u1' }, data: { name: 'Updated' } },
    };
    const restoreParams: any = {
      model: 'User',
      action: 'updateMany',
      args: { where: { id: 'u2' }, data: { deletedAt: null } },
    };
    const next = jest.fn().mockResolvedValue('ok');

    await middleware(updateParams, next);
    await middleware(restoreParams, next);

    expect(updateParams.args.where.deletedAt).toBeNull();
    expect(restoreParams.args.where).toEqual({ id: 'u2' });
  });
});

describe('soft-delete helper functions', () => {
  it('withDeleted adds includeDeleted flag while preserving existing args', () => {
    expect(withDeleted({ where: { id: 'u1' } })).toEqual({
      where: { id: 'u1' },
      includeDeleted: true,
    });
  });

  it('onlyDeleted scopes where clause to deleted records', () => {
    expect(onlyDeleted()).toEqual({
      where: { deletedAt: { not: null } },
    });
    expect(onlyDeleted({ where: { id: 'u1' } })).toEqual({
      where: { id: 'u1', deletedAt: { not: null } },
    });
  });
});
