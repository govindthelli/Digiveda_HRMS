import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import * as path from 'path';

import appConfig from './config/app.config';
import databaseConfig from './config/database.config';
import jwtConfig from './config/jwt.config';
import emailConfig from './config/email.config';
import fileUploadConfig from './config/file-upload.config';
import securityConfig from './config/security.config';
import { PrismaModule } from './common/prisma/prisma.module';
import { AuthorizationModule } from './common/authorization/authorization.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { PermissionsGuard } from './common/guards/permissions.guard';
import { DistributedRateLimitGuard } from './common/guards/distributed-rate-limit.guard';
import { IpWhitelistGuard } from './common/guards/ip-whitelist.guard';
import { AdminConfigModule } from './modules/admin-config/admin-config.module';
import { CompanyHierarchyCacheService } from './common/services/company-hierarchy-cache.service';
import { isBackgroundJobsEnabled } from './common/utils/background-jobs.util';
import { FoundationDomainModule } from './modules/domains/foundation-domain.module';
import { WorkforceOperationsDomainModule } from './modules/domains/workforce-operations-domain.module';
import { TalentLifecycleDomainModule } from './modules/domains/talent-lifecycle-domain.module';
import { IntelligenceEnterpriseDomainModule } from './modules/domains/intelligence-enterprise-domain.module';
import { SchedulerModule } from './modules/scheduler/scheduler.module';
import { ApiPlatformModule } from './modules/api-platform/api-platform.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { SearchModule } from './modules/search/search.module';

const backgroundProcessingImports = isBackgroundJobsEnabled()
  ? [ScheduleModule.forRoot(), SchedulerModule]
  : [];

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig, databaseConfig, jwtConfig, emailConfig, fileUploadConfig, securityConfig],
      // Compiled output is backend/dist/app.module.js, so __dirname is backend/dist at runtime;
      // ../.env(.local) therefore resolve to backend/.env(.local). Production relies on real
      // process env (12-factor/container), not these dotenv files — they are a dev convenience only.
      envFilePath: [
        path.resolve(__dirname, '../.env.local'),
        path.resolve(__dirname, '../.env'),
      ],
    }),
    PrismaModule,
    AuthorizationModule,
    SearchModule,
    ApiPlatformModule,
    AdminConfigModule,
    ...backgroundProcessingImports,
    RealtimeModule,
    NotificationsModule,
    FoundationDomainModule,
    WorkforceOperationsDomainModule,
    TalentLifecycleDomainModule,
    IntelligenceEnterpriseDomainModule,
  ],
  providers: [
    CompanyHierarchyCacheService,
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: IpWhitelistGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    {
      provide: APP_GUARD,
      useClass: PermissionsGuard,
    },
    {
      provide: APP_GUARD,
      useClass: DistributedRateLimitGuard,
    },
  ],
})
export class AppModule {}
