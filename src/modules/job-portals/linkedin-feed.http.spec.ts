import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PrismaService } from '../../common/prisma';
import { DistributedRateLimitGuard } from '../../common/guards/distributed-rate-limit.guard';
import { DistributedRateLimitService } from '../../common/services/distributed-rate-limit.service';
import { JobPortalPostingsService } from './job-portal-postings.service';
import { JobPortalsController } from './job-portals.controller';
import { JobPortalsService } from './job-portals.service';
import { LinkedInFeedService } from './linkedin-feed.service';

describe('LinkedIn feed HTTP', () => {
  let app: INestApplication;
  const increment = jest.fn();
  const feed = {
    render: jest.fn(async (token: string) => (token.startsWith('good-token') ? '<?xml version="1.0" encoding="UTF-8"?><source></source>' : null)),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [JobPortalsController],
      providers: [
        { provide: APP_GUARD, useClass: DistributedRateLimitGuard },
        { provide: LinkedInFeedService, useValue: feed },
        { provide: JobPortalsService, useValue: {} },
        { provide: JobPortalPostingsService, useValue: {} },
        {
          provide: ConfigService,
          useValue: { get: (name: string) => ({ LINKEDIN_FEED_RATE_LIMIT_LIMIT: '1', LINKEDIN_FEED_RATE_LIMIT_TTL: '60000' }[name]) },
        },
        { provide: DistributedRateLimitService, useValue: { increment } },
        { provide: PrismaService, useValue: {} },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    increment.mockReset();
  });

  it('returns XML for a valid token and a generic 404 otherwise', async () => {
    increment.mockResolvedValue({ count: 1, resetAt: Date.now() + 60000 });
    const ok = await request(app.getHttpServer()).get('/job-portals/linkedin/feed/good-token.xml');
    expect(ok.status).toBe(200);
    expect(ok.headers['content-type']).toContain('application/xml');
    expect(ok.text).toContain('<source>');

    const missing = await request(app.getHttpServer()).get('/job-portals/linkedin/feed/bad-token.xml');
    expect(missing.status).toBe(404);
    expect(missing.text).toBe('Not found');
    expect(missing.text).not.toContain('Acme');
    expect(missing.text).not.toContain('bad-token');
  });

  it('applies the linkedin feed rate limit', async () => {
    increment.mockResolvedValue({ count: 2, resetAt: Date.now() + 60000 });
    const limited = await request(app.getHttpServer()).get('/job-portals/linkedin/feed/good-token.xml');
    expect(limited.status).toBe(429);
    expect(increment).toHaveBeenCalledWith('linkedin-feed', expect.any(String), 60000, { consistency: 'hard' });
    expect(limited.text).not.toContain('good-token');
  });
});
