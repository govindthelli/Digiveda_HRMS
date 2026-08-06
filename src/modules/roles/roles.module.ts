import { Module } from '@nestjs/common';
import { AccessControlBootstrapService } from './access-control-bootstrap.service';
import { RolesService } from './roles.service';
import { RolesController } from './roles.controller';

@Module({
  controllers: [RolesController],
  providers: [RolesService, AccessControlBootstrapService],
  exports: [RolesService],
})
export class RolesModule {}
