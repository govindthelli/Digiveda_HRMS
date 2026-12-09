import { Injectable } from '@nestjs/common';
import { CalendarProvider } from '@prisma/client';
import { GoogleCalendarAdapter } from './adapters/google-calendar.adapter';
import { MicrosoftCalendarAdapter } from './adapters/microsoft-calendar.adapter';
import { CalendarProviderAdapter } from './adapters/calendar-provider.adapter';

@Injectable()
export class CalendarIntegrationService {
  constructor(
    private readonly google: GoogleCalendarAdapter,
    private readonly microsoft: MicrosoftCalendarAdapter
  ) {}

  adapterFor(provider: CalendarProvider): CalendarProviderAdapter {
    if (provider === CalendarProvider.GOOGLE) {
      return this.google;
    }
    return this.microsoft;
  }
}
