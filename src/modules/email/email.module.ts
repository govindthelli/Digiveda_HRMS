import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { EmailService } from './email.service';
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
  providers: [EmailService],
  exports: [EmailService],
})
export class EmailModule {}
