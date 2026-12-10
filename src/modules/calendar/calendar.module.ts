import { Module } from '@nestjs/common';
import { GoogleCalendarAdapter } from './adapters/google-calendar.adapter';
import { MicrosoftCalendarAdapter } from './adapters/microsoft-calendar.adapter';
import { CalendarConnectionController } from './calendar-connection.controller';
import { CalendarConnectionService } from './calendar-connection.service';
import { CalendarIntegrationService } from './calendar-integration.service';
import { CalendarOauthService } from './calendar-oauth.service';
import { FetchGoogleCalendarHttp } from './google-calendar.http';
import { GoogleInterviewSyncService } from './google-interview-sync.service';

@Module({
  controllers: [CalendarConnectionController],
  providers: [
    FetchGoogleCalendarHttp,
    GoogleCalendarAdapter,
    MicrosoftCalendarAdapter,
    CalendarConnectionService,
    CalendarOauthService,
    CalendarIntegrationService,
    GoogleInterviewSyncService,
  ],
  exports: [
    CalendarConnectionService,
    CalendarOauthService,
    CalendarIntegrationService,
    GoogleInterviewSyncService,
  ],
})
export class CalendarModule {}
