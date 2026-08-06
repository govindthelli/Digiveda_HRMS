import { Module } from '@nestjs/common';
import { ApiPlatformService } from './api-platform.service';
import { ApiPlatformController } from './api-platform.controller';
import { ApiPlatformAuthController } from './api-platform-auth.controller';

@Module({
  controllers: [ApiPlatformController, ApiPlatformAuthController],
  providers: [ApiPlatformService],
  exports: [ApiPlatformService],
})
export class ApiPlatformModule {}
