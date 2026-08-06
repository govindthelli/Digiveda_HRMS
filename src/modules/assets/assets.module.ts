import { Module } from '@nestjs/common';
import { AssetsController } from './assets.controller';
import { AssetsService } from './assets.service';
import { AssetDepreciationService } from './asset-depreciation.service';
import { PrismaModule } from '../../common/prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  controllers: [AssetsController],
  providers: [AssetsService, AssetDepreciationService],
  exports: [AssetsService, AssetDepreciationService],
})
export class AssetsModule {}
