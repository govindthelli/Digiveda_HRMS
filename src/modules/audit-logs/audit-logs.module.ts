import { Global, Module } from '@nestjs/common';
import { AuditLogsService } from './audit-logs.service';
import { AuditLogsController } from './audit-logs.controller';

// Global so the APP_GUARD authorization guards (RolesGuard/PermissionsGuard) can
// inject AuditLogsService to persist authorization-denied events (SEC-M11).
@Global()
@Module({
  controllers: [AuditLogsController],
  providers: [AuditLogsService],
  exports: [AuditLogsService],
})
export class AuditLogsModule {}
