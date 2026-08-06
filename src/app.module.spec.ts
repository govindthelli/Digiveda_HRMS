import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { DistributedRateLimitGuard } from './common/guards/distributed-rate-limit.guard';
import { SchedulerModule } from './modules/scheduler/scheduler.module';

describe('AppModule metadata', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.resetModules();
  });

  async function loadModuleWithEnv(envOverrides: Record<string, string | undefined>) {
    const nextEnv: NodeJS.ProcessEnv = {
      ...originalEnv,
      DATABASE_URL:
        originalEnv.DATABASE_URL ?? 'postgresql://user:pass@localhost:5432/hrms_test?schema=public',
    };

    for (const [key, value] of Object.entries(envOverrides)) {
      if (value === undefined) {
        delete nextEnv[key];
      } else {
        nextEnv[key] = value;
      }
    }

    process.env = nextEnv;
    const moduleExports = await import('./app.module');
    return moduleExports.AppModule;
  }

  it('registers expected global guard providers with custom rate-limit env values', async () => {
    const AppModule = await loadModuleWithEnv({
      RATE_LIMIT_TTL: '30000',
      RATE_LIMIT_LIMIT: '45',
      BACKGROUND_JOBS_ENABLED: 'true',
    });

    const imports = Reflect.getMetadata('imports', AppModule) as Array<any>;
    const providers = Reflect.getMetadata('providers', AppModule) as Array<any>;

    expect(imports?.length).toBeGreaterThanOrEqual(7);
    const hasScheduleModule = imports.some(
      entry => entry === ScheduleModule || entry?.module === ScheduleModule
    );
    expect(hasScheduleModule).toBe(true);
    expect(imports).toContain(SchedulerModule);
    expect(providers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          provide: APP_GUARD,
          useClass: JwtAuthGuard,
        }),
        expect.objectContaining({
          provide: APP_GUARD,
          useClass: DistributedRateLimitGuard,
        }),
      ])
    );
  });

  it('loads successfully with default rate-limit fallbacks and disabled background jobs', async () => {
    const AppModule = await loadModuleWithEnv({
      RATE_LIMIT_TTL: undefined,
      RATE_LIMIT_LIMIT: undefined,
      BACKGROUND_JOBS_ENABLED: undefined,
    });

    const imports = Reflect.getMetadata('imports', AppModule) as Array<any>;
    const providers = Reflect.getMetadata('providers', AppModule) as Array<any>;

    expect(AppModule).toBeDefined();
    expect(imports?.length).toBeGreaterThanOrEqual(6);
    const hasScheduleModule = imports.some(
      entry => entry === ScheduleModule || entry?.module === ScheduleModule
    );
    expect(hasScheduleModule).toBe(false);
    expect(imports).not.toContain(SchedulerModule);
    expect(providers.filter(entry => entry?.provide === APP_GUARD)).toHaveLength(5);
  });
});
