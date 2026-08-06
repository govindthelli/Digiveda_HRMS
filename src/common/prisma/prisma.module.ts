import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { TenantIsolationMiddleware } from '../middleware/tenant-isolation.middleware';
import { EncryptionService } from '../utils/encryption.util';
import { DistributedRateLimitService } from '../services/distributed-rate-limit.service';
import { DistributedJobLockService } from '../services/distributed-job-lock.service';
import { IdempotencyService } from '../services/idempotency.service';

@Global()
@Module({
  providers: [
    TenantIsolationMiddleware,
    EncryptionService,
    PrismaService,
    DistributedRateLimitService,
    DistributedJobLockService,
    IdempotencyService,
  ],
  exports: [
    TenantIsolationMiddleware,
    EncryptionService,
    PrismaService,
    DistributedRateLimitService,
    DistributedJobLockService,
    IdempotencyService,
  ],
})
export class PrismaModule {}
