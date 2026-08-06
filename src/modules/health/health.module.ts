import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { FileUploadModule } from '../file-upload/file-upload.module';
import { SsoModule } from '../sso/sso.module';
import { SearchModule } from '../search/search.module';

@Module({
  imports: [FileUploadModule, SsoModule, SearchModule],
  controllers: [HealthController],
  providers: [HealthService],
})
export class HealthModule {}
