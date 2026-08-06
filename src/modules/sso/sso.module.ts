import { Module } from '@nestjs/common';
import { AuditLogsModule } from '../audit-logs/audit-logs.module';
import { AuthModule } from '../auth/auth.module';
import { SsoAuthController } from './sso-auth.controller';
import { SsoController } from './sso.controller';
import { SsoService } from './sso.service';

@Module({
  imports: [AuthModule, AuditLogsModule],
  controllers: [SsoController, SsoAuthController],
  providers: [SsoService],
  exports: [SsoService],
})
export class SsoModule {}
