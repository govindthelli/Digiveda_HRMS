import { GoogleCalendarAdapter } from './adapters/google-calendar.adapter';

describe('GoogleCalendarAdapter', () => {
  const http = { request: jest.fn() };
  const google = new GoogleCalendarAdapter(http as any);

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.GOOGLE_CALENDAR_CLIENT_SECRET = 'super-secret';
  });

  afterAll(() => {
    delete process.env.GOOGLE_CALENDAR_CLIENT_SECRET;
  });

  it('exchanges a code and keeps an omitted refresh token undefined', async () => {
    http.request.mockResolvedValue({
      status: 200,
      body: { access_token: 'access-1', expires_in: 3600 },
    });

    const tokens = await google.exchangeAuthorizationCode({
      code: 'auth-code',
      codeVerifier: 'verifier',
      redirectUri: 'https://hr.example.com/callback',
      clientId: 'client',
    });

    expect(tokens).toEqual({ accessToken: 'access-1', refreshToken: undefined, expiresIn: 3600 });
    const request = http.request.mock.calls[0][0];
    expect(request.url).toBe('https://oauth2.googleapis.com/token');
    expect(request.body).toContain('code_verifier=verifier');
    expect(request.body).toContain('client_secret=super-secret');
    expect(JSON.stringify(tokens)).not.toContain('super-secret');
  });

  it('creates a Meet conference with a stable request id and conferenceDataVersion=1', async () => {
    http.request.mockResolvedValue({
      status: 200,
      body: {
        id: 'evt-1',
        htmlLink: 'https://calendar.google.com/event?eid=evt-1',
        hangoutLink: 'https://meet.google.com/abc-defg-hij',
        conferenceData: {
          createRequest: { status: { statusCode: 'success' } },
          entryPoints: [{ entryPointType: 'video', uri: 'https://meet.google.com/abc-defg-hij' }],
        },
      },
    });

    const event = await google.insertEvent({
      interviewId: 'interview-1',
      calendarId: 'primary',
      accessToken: 'access-1',
      summary: 'Technical: Ada',
      description: 'Engineer',
      start: new Date('2026-12-10T04:30:00.000Z'),
      end: new Date('2026-12-10T05:15:00.000Z'),
      timeZone: 'Asia/Kolkata',
      attendees: [
        { email: 'candidate@example.com' },
        { email: 'interviewer@example.com' },
        { email: 'panel@example.com' },
      ],
      createConference: true,
    });

    const request = http.request.mock.calls[0][0];
    expect(request.url).toContain('conferenceDataVersion=1');
    expect(request.url).toContain('sendUpdates=none');
    const body = JSON.parse(request.body);
    expect(body.conferenceData.createRequest.requestId).toBe('interview-1');
    expect(body.conferenceData.createRequest.conferenceSolutionKey.type).toBe('hangoutsMeet');
    expect(body.start.timeZone).toBe('Asia/Kolkata');
    expect(body.start.dateTime).toBe('2026-12-10T10:00:00');
    expect(body.end.dateTime).toBe('2026-12-10T10:45:00');
    expect(body.attendees.map((attendee: { email: string }) => attendee.email)).toEqual([
      'candidate@example.com',
      'interviewer@example.com',
      'panel@example.com',
    ]);
    expect(body.extendedProperties.private.hrmsInterviewId).toBe('interview-1');
    expect(event.meetUrl).toBe('https://meet.google.com/abc-defg-hij');
    expect(event.conferenceStatus).toBe('success');
  });

  it('does not treat a pending conference as a usable Meet link', async () => {
    http.request.mockResolvedValue({
      status: 200,
      body: {
        id: 'evt-1',
        conferenceData: { createRequest: { status: { statusCode: 'pending' } } },
      },
    });

    const event = await google.insertEvent({
      interviewId: 'interview-1',
      calendarId: 'primary',
      accessToken: 'access-1',
      summary: 'Technical: Ada',
      description: 'Engineer',
      start: new Date('2026-12-10T04:30:00.000Z'),
      end: new Date('2026-12-10T05:15:00.000Z'),
      timeZone: 'Asia/Kolkata',
      attendees: [],
      createConference: true,
    });

    expect(event.conferenceStatus).toBe('pending');
    expect(event.meetUrl).toBeNull();
  });

  it('retries a failed Meet conference on the same event with a new request id', async () => {
    http.request
      .mockResolvedValueOnce({
        status: 200,
        body: {
          id: 'evt-1',
          conferenceData: { createRequest: { requestId: 'interview-1', status: { statusCode: 'failure' } } },
        },
      })
      .mockResolvedValueOnce({
        status: 200,
        body: {
          id: 'evt-1',
          hangoutLink: 'https://meet.google.com/abc-defg-hij',
          conferenceData: {
            createRequest: { requestId: 'interview-1:meet:2', status: { statusCode: 'success' } },
            entryPoints: [{ entryPointType: 'video', uri: 'https://meet.google.com/abc-defg-hij' }],
          },
        },
      });

    const failed = await google.insertEvent({
      interviewId: 'interview-1',
      calendarId: 'primary',
      accessToken: 'access-1',
      summary: 'Technical',
      description: 'Engineer',
      start: new Date('2026-12-10T04:30:00.000Z'),
      end: new Date('2026-12-10T05:15:00.000Z'),
      timeZone: 'Asia/Kolkata',
      attendees: [],
      createConference: true,
    });
    expect(failed.conferenceStatus).toBe('failure');
    expect(failed.conferenceRequestId).toBe('interview-1');

    const recovered = await google.patchEvent('evt-1', {
      interviewId: 'interview-1',
      calendarId: 'primary',
      accessToken: 'access-1',
      summary: 'Technical',
      description: 'Engineer',
      start: new Date('2026-12-10T04:30:00.000Z'),
      end: new Date('2026-12-10T05:15:00.000Z'),
      timeZone: 'Asia/Kolkata',
      attendees: [],
      createConference: false,
      meetRequestId: 'interview-1:meet:2',
    }, 'none');
    const recovery = http.request.mock.calls[1][0];
    expect(recovery.method).toBe('PATCH');
    expect(recovery.url).toContain('/events/evt-1');
    expect(recovery.url).toContain('conferenceDataVersion=1');
    expect(recovery.url).toContain('sendUpdates=none');
    expect(JSON.parse(recovery.body).conferenceData.createRequest.requestId).toBe('interview-1:meet:2');
    expect(recovered.conferenceStatus).toBe('success');
    expect(recovered.meetUrl).toBe('https://meet.google.com/abc-defg-hij');
  });

  it('patches with conferenceDataVersion=1 and does not send a second createRequest', async () => {
    http.request.mockResolvedValue({
      status: 200,
      body: { id: 'evt-1', hangoutLink: 'https://meet.google.com/abc-defg-hij' },
    });

    await google.patchEvent('evt-1', {
      interviewId: 'interview-1',
      calendarId: 'primary',
      accessToken: 'access-1',
      summary: 'Moved',
      description: 'Engineer',
      start: new Date('2026-12-10T06:30:00.000Z'),
      end: new Date('2026-12-10T07:15:00.000Z'),
      timeZone: 'Asia/Kolkata',
      attendees: [{ email: 'candidate@example.com' }],
      createConference: false,
    });

    const request = http.request.mock.calls[0][0];
    expect(request.method).toBe('PATCH');
    expect(request.url).toContain('conferenceDataVersion=1');
    expect(request.url).toContain('sendUpdates=all');
    expect(JSON.parse(request.body).conferenceData).toBeUndefined();
  });

  it('treats a missing Google event as already deleted', async () => {
    http.request.mockResolvedValue({ status: 410, body: { error: 'gone' } });
    await expect(google.deleteEvent('primary', 'evt-1', 'access-1')).resolves.toBeUndefined();
  });
});
