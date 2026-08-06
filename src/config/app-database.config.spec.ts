describe('app.config and database.config', () => {
  const loadFactories = async () => {
    let appFactory: typeof import('./app.config').default | undefined;
    let dbFactory: typeof import('./database.config').default | undefined;

    await jest.isolateModulesAsync(async () => {
      appFactory = (await import('./app.config')).default;
      dbFactory = (await import('./database.config')).default;
    });

    return { appFactory: appFactory!, dbFactory: dbFactory! };
  };

  const originalEnv = {
    NODE_ENV: process.env.NODE_ENV,
    API_PORT: process.env.API_PORT,
    API_PREFIX: process.env.API_PREFIX,
    APP_BASE_URL: process.env.APP_BASE_URL,
    CORS_ORIGINS: process.env.CORS_ORIGINS,
    UPLOAD_PATH: process.env.UPLOAD_PATH,
    MAX_FILE_SIZE: process.env.MAX_FILE_SIZE,
    DATABASE_URL: process.env.DATABASE_URL,
    REDIS_HOST: process.env.REDIS_HOST,
    REDIS_PORT: process.env.REDIS_PORT,
    REDIS_PASSWORD: process.env.REDIS_PASSWORD,
  };

  afterEach(() => {
    process.env.NODE_ENV = originalEnv.NODE_ENV;
    process.env.API_PORT = originalEnv.API_PORT;
    process.env.API_PREFIX = originalEnv.API_PREFIX;
    process.env.APP_BASE_URL = originalEnv.APP_BASE_URL;
    process.env.CORS_ORIGINS = originalEnv.CORS_ORIGINS;
    process.env.UPLOAD_PATH = originalEnv.UPLOAD_PATH;
    process.env.MAX_FILE_SIZE = originalEnv.MAX_FILE_SIZE;
    process.env.DATABASE_URL = originalEnv.DATABASE_URL;
    process.env.REDIS_HOST = originalEnv.REDIS_HOST;
    process.env.REDIS_PORT = originalEnv.REDIS_PORT;
    process.env.REDIS_PASSWORD = originalEnv.REDIS_PASSWORD;
    jest.resetModules();
  });

  it('throws when required app env vars are missing', async () => {
    delete process.env.NODE_ENV;
    delete process.env.API_PORT;
    delete process.env.API_PREFIX;
    delete process.env.APP_BASE_URL;
    delete process.env.CORS_ORIGINS;
    delete process.env.UPLOAD_PATH;
    delete process.env.MAX_FILE_SIZE;

    const { appFactory } = await loadFactories();
    expect(() => appFactory()).toThrow('FATAL: Missing required environment variable "NODE_ENV"');
  });

  it('returns configured app and database values from env', async () => {
    process.env.NODE_ENV = 'production';
    process.env.API_PORT = '4100';
    process.env.API_PREFIX = 'v2';
    process.env.APP_BASE_URL = 'https://api.example.com';
    process.env.CORS_ORIGINS = 'https://a.example,https://b.example';
    process.env.UPLOAD_PATH = '/srv/uploads';
    process.env.MAX_FILE_SIZE = '2048';
    process.env.DATABASE_URL = 'postgresql://db';
    process.env.REDIS_HOST = 'redis.internal';
    process.env.REDIS_PORT = '6380';
    process.env.REDIS_PASSWORD = 'secret';

    const { appFactory, dbFactory } = await loadFactories();

    expect(appFactory()).toEqual({
      nodeEnv: 'production',
      port: 4100,
      baseUrl: 'https://api.example.com',
      prefix: 'v2',
      corsOrigins: ['https://a.example', 'https://b.example'],
      uploadPath: '/srv/uploads',
      maxFileSize: 2048,
    });
    expect(dbFactory()).toEqual({
      url: 'postgresql://db',
      redisHost: 'redis.internal',
      redisPort: 6380,
      redisPassword: 'secret',
    });
  });
});
