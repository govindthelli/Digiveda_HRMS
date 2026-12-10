import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { EmailController } from './email.controller';
import { EmailService } from './email.service';
import { TrackedEmailTransportService } from './tracked-email-transport.service';
import { PrismaModule } from '../../common/prisma/prisma.module';

/**
 * Email Module
 *
 * Provides email sending capabilities with:
 * - SMTP integration using nodemailer
 * - Template support with Handlebars
 * - Queue support for async sending
 * - Automatic retry mechanism
 * - Email tracking (prepared for future implementation)
 */
@Module({
  imports: [ConfigModule, PrismaModule],
  // TrackedEmailTransportService is used only by the scheduled report delivery ledger.
  controllers: [EmailController],
  providers: [EmailService, TrackedEmailTransportService],
  exports: [EmailService, TrackedEmailTransportService],
})
export class EmailModule {}
