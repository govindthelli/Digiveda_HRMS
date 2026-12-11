import { ArgumentMetadata, BadRequestException, ValidationPipe } from '@nestjs/common';
import { CalendarProvider } from '@prisma/client';
import type { Response } from 'express';
import { CalendarConnectionController } from './calendar-connection.controller';
import { CalendarOauthCallbackQueryDto } from './dto/calendar-connection.dto';

const queryMetadata: ArgumentMetadata = {
  type: 'query',
  metatype: CalendarOauthCallbackQueryDto,
  data: undefined,
};

const strictCallbackPipe = () =>
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    transformOptions: { enableImplicitConversion: false },
  });

async function validationMessages(value: Record<string, unknown>) {
  try {
    await strictCallbackPipe().transform(value, queryMetadata);
    return [];
  } catch (error) {
    if (!(error instanceof BadRequestException)) {
      throw error;
    }
    const response = error.getResponse();
    return typeof response === 'object' && response && 'message' in response
      ? (response.message as string[])
      : [];
  }
}

describe('CalendarOauthCallbackQueryDto', () => {
  it('accepts the complete legitimate Google callback query shape', async () => {
    const result = await strictCallbackPipe().transform(
      {
        code: 'authorization-code',
        state: 'opaque-state',
        scope: 'openid email https://www.googleapis.com/auth/calendar.events',
        iss: 'https://accounts.google.com',
        authuser: '0',
        prompt: 'consent',
      },
      queryMetadata
    );

    expect(result).toEqual(
      expect.objectContaining({
        code: 'authorization-code',
        state: 'opaque-state',
        scope: 'openid email https://www.googleapis.com/auth/calendar.events',
        iss: 'https://accounts.google.com',
        authuser: '0',
        prompt: 'consent',
      })
    );
  });

  it('accepts Google authorization denial details for normal error handling', async () => {
    await expect(
      strictCallbackPipe().transform(
        {
          state: 'opaque-state',
          error: 'access_denied',
          error_description: 'The user denied the request.',
        },
        queryMetadata
      )
    ).resolves.toEqual(
      expect.objectContaining({
        state: 'opaque-state',
        error: 'access_denied',
        error_description: 'The user denied the request.',
      })
    );
  });

  it('continues to reject callback properties outside the explicit allowlist', async () => {
    await expect(
      validationMessages({ state: 'opaque-state', code: 'authorization-code', companyId: 'company-2' })
    ).resolves.toContain('property companyId should not exist');
  });

  it('rejects repeated informational parameters instead of coercing arrays', async () => {
    await expect(
      validationMessages({ state: 'opaque-state', code: 'authorization-code', scope: ['openid', 'email'] })
    ).resolves.toContain('scope must be a string');
  });
});

describe('CalendarConnectionController Google callback', () => {
  type ControllerArgs = ConstructorParameters<typeof CalendarConnectionController>;
  const originalWebUrl = process.env.WEB_URL;
  const oauth = { beginCallback: jest.fn() };
  const controller = new CalendarConnectionController(
    {} as ControllerArgs[0],
    oauth as unknown as ControllerArgs[1]
  );

  const response = () => {
    const res = {
      status: jest.fn(),
      json: jest.fn(),
      redirect: jest.fn(),
    };
    res.status.mockReturnValue(res);
    res.json.mockReturnValue(res);
    return res;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.WEB_URL = 'http://localhost:5173';
  });

  afterAll(() => {
    if (originalWebUrl === undefined) {
      delete process.env.WEB_URL;
    } else {
      process.env.WEB_URL = originalWebUrl;
    }
  });

  it('forwards only authoritative callback inputs and ignores informational Google fields', async () => {
    oauth.beginCallback.mockResolvedValue({ connected: true });
    const res = response();

    await controller.googleCallback(
      {
        code: 'authorization-code',
        state: 'opaque-state',
        scope: 'attacker-controlled-scope',
        iss: 'attacker-controlled-issuer',
        authuser: '99',
        prompt: 'consent',
      },
      res as unknown as Response
    );

    expect(oauth.beginCallback).toHaveBeenCalledWith(CalendarProvider.GOOGLE, {
      state: 'opaque-state',
      error: undefined,
      code: 'authorization-code',
    });
    expect(res.redirect).toHaveBeenCalledWith(
      302,
      'http://localhost:5173/settings/recruitment-calendar?calendar=connected'
    );
    expect(JSON.stringify(res.redirect.mock.calls)).not.toContain('authorization-code');
    expect(JSON.stringify(res.redirect.mock.calls)).not.toContain('attacker-controlled');
  });

  it('returns the frontend to a meaningful error state when Google denies authorization', async () => {
    oauth.beginCallback.mockRejectedValue(
      new BadRequestException('Calendar provider did not authorize this connection.')
    );
    const res = response();

    await controller.googleCallback(
      {
        state: 'opaque-state',
        error: 'access_denied',
        error_description: 'The user denied the request.',
      },
      res as unknown as Response
    );

    expect(oauth.beginCallback).toHaveBeenCalledWith(CalendarProvider.GOOGLE, {
      state: 'opaque-state',
      error: 'access_denied',
      code: undefined,
    });
    expect(res.redirect).toHaveBeenCalledWith(
      302,
      'http://localhost:5173/settings/recruitment-calendar?calendar=error'
    );
    expect(JSON.stringify(res.redirect.mock.calls)).not.toContain('access_denied');
    expect(JSON.stringify(res.redirect.mock.calls)).not.toContain('The user denied');
  });
});
