import { Module } from '@nestjs/common';
import { MoodWellnessController } from './mood-wellness.controller';
import { MoodWellnessService } from './mood-wellness.service';
import { PrismaModule } from '../../common/prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  controllers: [MoodWellnessController],
  providers: [MoodWellnessService],
})
export class MoodWellnessModule {}
