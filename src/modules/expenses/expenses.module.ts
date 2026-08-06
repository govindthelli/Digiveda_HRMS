import { Module } from '@nestjs/common';
import { ExpensesController } from './expenses.controller';
import { ExpensesService } from './expenses.service';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { AdminConfigModule } from '../admin-config/admin-config.module';
import { ReceiptOcrService } from './receipt-ocr.service';

@Module({
  imports: [PrismaModule, AdminConfigModule],
  controllers: [ExpensesController],
  providers: [ExpensesService, ReceiptOcrService],
})
export class ExpensesModule {}
