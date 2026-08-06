describe('TenantContext decorator', () => {
  afterEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
  });

  it('returns default tenant context when user is missing', async () => {
    let capturedFactory: ((data: unknown, ctx: any) => unknown) | undefined;

    jest.doMock('@nestjs/common', () => ({
      createParamDecorator: jest.fn((factory: any) => {
        capturedFactory = factory;
        return jest.fn();
      }),
    }));

    await import('./tenant-context.decorator');

    const context = {
      switchToHttp: () => ({
        getRequest: () => ({ user: undefined }),
      }),
    };

    expect(capturedFactory).toBeDefined();
    expect(capturedFactory!(undefined, context)).toEqual({
      companyId: undefined,
      isSuperAdmin: false,
    });
  });

  it('extracts tenant context from authenticated user', async () => {
    let capturedFactory: ((data: unknown, ctx: any) => unknown) | undefined;

    jest.doMock('@nestjs/common', () => ({
      createParamDecorator: jest.fn((factory: any) => {
        capturedFactory = factory;
        return jest.fn();
      }),
    }));

    await import('./tenant-context.decorator');

    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          user: {
            employee: { companyId: 'company-1' },
            isSuperAdmin: true,
          },
        }),
      }),
    };

    expect(capturedFactory).toBeDefined();
    expect(capturedFactory!(undefined, context)).toEqual({
      companyId: 'company-1',
      isSuperAdmin: true,
    });
  });

  it('prefers the active tenant context over the home company', async () => {
    let capturedFactory: ((data: unknown, ctx: any) => unknown) | undefined;

    jest.doMock('@nestjs/common', () => ({
      createParamDecorator: jest.fn((factory: any) => {
        capturedFactory = factory;
        return jest.fn();
      }),
    }));

    await import('./tenant-context.decorator');

    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          tenantContext: {
            companyId: 'company-2',
            activeCompanyId: 'company-2',
            isSuperAdmin: false,
          },
          user: {
            employee: { companyId: 'company-1' },
            isSuperAdmin: false,
          },
        }),
      }),
    };

    expect(capturedFactory).toBeDefined();
    expect(capturedFactory!(undefined, context)).toEqual({
      companyId: 'company-2',
      isSuperAdmin: false,
    });
  });
});

describe('BypassTenantIsolation decorator', () => {
  afterEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
  });

  it('sets bypass metadata on method descriptor', async () => {
    const defineMetadataMock = jest.fn();
    (Reflect as any).defineMetadata = defineMetadataMock;

    jest.doMock('@nestjs/common', () => ({
      createParamDecorator: jest.fn(() => jest.fn()),
    }));

    const { BypassTenantIsolation } = await import('./tenant-context.decorator');

    class TestController {
      handler() {
        return true;
      }
    }

    const descriptor = Object.getOwnPropertyDescriptor(TestController.prototype, 'handler')!;
    const decorator = BypassTenantIsolation();
    const returnedDescriptor = decorator(TestController.prototype, 'handler', descriptor);

    expect(returnedDescriptor).toBeUndefined();
    expect(defineMetadataMock).toHaveBeenCalledWith(
      'bypassTenantIsolation',
      true,
      descriptor.value
    );
  });
});
