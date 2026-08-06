import { Module } from '@nestjs/common';
import { EmployeesModule } from '../employees/employees.module';
import { UsersModule } from '../users/users.module';
import { ApiPlatformModule } from '../api-platform/api-platform.module';
import { ScimAuthGuard } from './scim-auth.guard';
import { ScimController } from './scim.controller';
import { ScimService } from './scim.service';

@Module({
  imports: [ApiPlatformModule, UsersModule, EmployeesModule],
  controllers: [ScimController],
  providers: [ScimService, ScimAuthGuard],
})
export class ScimModule {}
