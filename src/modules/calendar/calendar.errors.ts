export class CalendarTokenExchangeNotEnabledError extends Error {
  readonly code = 'CALENDAR_TOKEN_EXCHANGE_NOT_ENABLED';

  constructor() {
    super('Calendar provider sign-in is not enabled yet.');
    this.name = 'CalendarTokenExchangeNotEnabledError';
  }
}
