describe('jwt.config', () => {
  const loadJwtFactory = async () => {
    let factory: typeof import('./jwt.config').default | undefined;

    await jest.isolateModulesAsync(async () => {
      factory = (await import('./jwt.config')).default;
    });

    return factory!;
  };

  const originalEnv = {
    JWT_SECRET: process.env.JWT_SECRET,
    JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET,
    JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN,
    JWT_REFRESH_EXPIRES_IN: process.env.JWT_REFRESH_EXPIRES_IN,
    JWT_RESET_SECRET: process.env.JWT_RESET_SECRET,
    JWT_RESET_EXPIRES_IN: process.env.JWT_RESET_EXPIRES_IN,
  };

  afterEach(() => {
    process.env.JWT_SECRET = originalEnv.JWT_SECRET;
    process.env.JWT_REFRESH_SECRET = originalEnv.JWT_REFRESH_SECRET;
    process.env.JWT_EXPIRES_IN = originalEnv.JWT_EXPIRES_IN;
    process.env.JWT_REFRESH_EXPIRES_IN = originalEnv.JWT_REFRESH_EXPIRES_IN;
    process.env.JWT_RESET_SECRET = originalEnv.JWT_RESET_SECRET;
    process.env.JWT_RESET_EXPIRES_IN = originalEnv.JWT_RESET_EXPIRES_IN;
    jest.resetModules();
  });

  it('throws when access secret is missing/short', async () => {
    process.env.JWT_SECRET = 'short';
    process.env.JWT_REFRESH_SECRET = 'r'.repeat(40);

    const factory = await loadJwtFactory();
    expect(() => factory()).toThrow('FATAL: JWT_SECRET must be set with minimum 32 characters');
  });

  it('throws when refresh secret is missing/short', async () => {
    process.env.JWT_SECRET = 's'.repeat(40);
    process.env.JWT_REFRESH_SECRET = 'short';

    const factory = await loadJwtFactory();
    expect(() => factory()).toThrow(
      'FATAL: JWT_REFRESH_SECRET must be set with minimum 32 characters'
    );
  });

  it('throws when reset token configuration is missing', async () => {
    process.env.JWT_SECRET = 's'.repeat(40);
    process.env.JWT_REFRESH_SECRET = 'r'.repeat(40);
    process.env.JWT_EXPIRES_IN = '30m';
    process.env.JWT_REFRESH_EXPIRES_IN = '7d';
    delete process.env.JWT_RESET_SECRET;
    delete process.env.JWT_RESET_EXPIRES_IN;

    const factory = await loadJwtFactory();
    expect(() => factory()).toThrow(
      'FATAL: Missing required environment variable "JWT_RESET_SECRET"'
    );
  });

  it('throws when reset secret is shorter than 32 characters', async () => {
    process.env.JWT_SECRET = 's'.repeat(40);
    process.env.JWT_REFRESH_SECRET = 'r'.repeat(40);
    process.env.JWT_RESET_SECRET = 'reset-secret';
    process.env.JWT_RESET_EXPIRES_IN = '2h';

    const factory = await loadJwtFactory();
    expect(() => factory()).toThrow(
      'FATAL: JWT_RESET_SECRET must be set with minimum 32 characters'
    );
  });

  it('uses explicit reset configuration when provided', async () => {
    process.env.JWT_SECRET = 's'.repeat(40);
    process.env.JWT_REFRESH_SECRET = 'r'.repeat(40);
    process.env.JWT_EXPIRES_IN = '30m';
    process.env.JWT_REFRESH_EXPIRES_IN = '7d';
    process.env.JWT_RESET_SECRET = 'z'.repeat(40);
    process.env.JWT_RESET_EXPIRES_IN = '1h';

    const factory = await loadJwtFactory();
    expect(factory()).toEqual(
      expect.objectContaining({
        resetSecret: 'z'.repeat(40),
        resetExpiresIn: '1h',
      })
    );
  });

  it('throws when access token expiry exceeds one hour', async () => {
    process.env.JWT_SECRET = 's'.repeat(40);
    process.env.JWT_REFRESH_SECRET = 'r'.repeat(40);
    process.env.JWT_EXPIRES_IN = '2h';
    process.env.JWT_REFRESH_EXPIRES_IN = '7d';
    process.env.JWT_RESET_SECRET = 'z'.repeat(40);
    process.env.JWT_RESET_EXPIRES_IN = '2h';

    const factory = await loadJwtFactory();
    expect(() => factory()).toThrow('FATAL: JWT_EXPIRES_IN must not exceed 1 hour');
  });

  it('throws when access token expiry format is invalid', async () => {
    process.env.JWT_SECRET = 's'.repeat(40);
    process.env.JWT_REFRESH_SECRET = 'r'.repeat(40);
    process.env.JWT_EXPIRES_IN = 'forever';
    process.env.JWT_REFRESH_EXPIRES_IN = '7d';
    process.env.JWT_RESET_SECRET = 'z'.repeat(40);
    process.env.JWT_RESET_EXPIRES_IN = '2h';

    const factory = await loadJwtFactory();
    expect(() => factory()).toThrow(
      'FATAL: JWT_EXPIRES_IN must use a duration like 15m, 30s, 1h, or 7d'
    );
  });

  it('throws when refresh token expiry exceeds thirty days', async () => {
    process.env.JWT_SECRET = 's'.repeat(40);
    process.env.JWT_REFRESH_SECRET = 'r'.repeat(40);
    process.env.JWT_EXPIRES_IN = '30m';
    process.env.JWT_REFRESH_EXPIRES_IN = '31d';
    process.env.JWT_RESET_SECRET = 'z'.repeat(40);
    process.env.JWT_RESET_EXPIRES_IN = '1h';

    const factory = await loadJwtFactory();
    expect(() => factory()).toThrow('FATAL: JWT_REFRESH_EXPIRES_IN must not exceed 30 days');
  });

  it('throws when reset token expiry exceeds one hour', async () => {
    process.env.JWT_SECRET = 's'.repeat(40);
    process.env.JWT_REFRESH_SECRET = 'r'.repeat(40);
    process.env.JWT_EXPIRES_IN = '30m';
    process.env.JWT_REFRESH_EXPIRES_IN = '7d';
    process.env.JWT_RESET_SECRET = 'z'.repeat(40);
    process.env.JWT_RESET_EXPIRES_IN = '2h';

    const factory = await loadJwtFactory();
    expect(() => factory()).toThrow('FATAL: JWT_RESET_EXPIRES_IN must not exceed 1 hour');
  });
});
