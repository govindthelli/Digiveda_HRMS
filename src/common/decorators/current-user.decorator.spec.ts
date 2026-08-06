describe('CurrentUser decorator', () => {
  afterEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
  });

  it('returns null when request user is missing', async () => {
    let capturedFactory: ((data: string | undefined, ctx: any) => unknown) | undefined;

    jest.doMock('@nestjs/common', () => ({
      createParamDecorator: jest.fn((factory: any) => {
        capturedFactory = factory;
        return jest.fn();
      }),
    }));

    await import('./current-user.decorator');

    const context = {
      switchToHttp: () => ({
        getRequest: () => ({ user: undefined }),
      }),
    };

    expect(capturedFactory).toBeDefined();
    expect(capturedFactory!(undefined, context)).toBeNull();
  });

  it('returns whole user or selected field when user exists', async () => {
    let capturedFactory: ((data: string | undefined, ctx: any) => unknown) | undefined;

    jest.doMock('@nestjs/common', () => ({
      createParamDecorator: jest.fn((factory: any) => {
        capturedFactory = factory;
        return jest.fn();
      }),
    }));

    await import('./current-user.decorator');

    const user = { id: 'u1', email: 'user@example.com', role: 'ADMIN' };
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({ user }),
      }),
    };

    expect(capturedFactory).toBeDefined();
    expect(capturedFactory!(undefined, context)).toEqual(user);
    expect(capturedFactory!('email', context)).toBe('user@example.com');
  });

  it('merges tenant context into the effective user without mutating request.user', async () => {
    let capturedFactory: ((data: string | undefined, ctx: any) => unknown) | undefined;

    jest.doMock('@nestjs/common', () => ({
      createParamDecorator: jest.fn((factory: any) => {
        capturedFactory = factory;
        return jest.fn();
      }),
    }));

    await import('./current-user.decorator');

    const user = {
      id: 'u1',
      companyId: 'company-1',
      employee: { id: 'emp-1', companyId: 'company-1' },
    };
    const request = {
      user,
      tenantContext: {
        companyId: 'company-2',
        activeCompanyId: 'company-2',
        homeCompanyId: 'company-1',
      },
    };
    const context = {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    };

    expect(capturedFactory).toBeDefined();
    expect(capturedFactory!(undefined, context)).toEqual(
      expect.objectContaining({
        id: 'u1',
        homeCompanyId: 'company-1',
        activeCompanyId: 'company-2',
        employee: expect.objectContaining({
          id: 'emp-1',
          companyId: 'company-1',
          homeCompanyId: 'company-1',
          activeCompanyId: 'company-2',
        }),
      })
    );
    expect(capturedFactory!('activeCompanyId', context)).toBe('company-2');
    expect(request.user).toEqual(user);
  });
});
