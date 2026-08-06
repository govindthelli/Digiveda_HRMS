import { Module } from '@nestjs/common';
import { ClientLocationsService } from './client-locations.service';
import { ClientLocationsController } from './client-locations.controller';
import { PrismaModule } from '../../common/prisma';

@Module({
  imports: [PrismaModule],
  controllers: [ClientLocationsController],
  providers: [ClientLocationsService],
  exports: [ClientLocationsService],
})
export class ClientLocationsModule {}
