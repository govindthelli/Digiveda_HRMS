import { Body, Controller, Get, HttpException, HttpStatus, Param, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CalendarProvider } from '@prisma/client';
import type { Response } from 'express';
import { AuthenticatedUser } from '@common/interfaces/authenticated-request.interface';
import { CurrentUser, Public, RequirePermission, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CalendarConnectionService } from './calendar-connection.service';
import { CalendarOauthService } from './calendar-oauth.service';
import { CalendarOauthCallbackQueryDto, StartCalendarOauthDto } from './dto/calendar-connection.dto';
import { CalendarTokenExchangeNotEnabledError } from './calendar.errors';

const READ_ROLES = ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER'] as const;
const MANAGE_ROLES = ['SUPER_ADMIN', 'ADMIN', 'HR_ADMIN'] as const;

@ApiTags('Calendar connections')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Controller('calendar/connections')
export class CalendarConnectionController {
  constructor(
    private readonly connections: CalendarConnectionService,
    private readonly oauth: CalendarOauthService
  ) {}

  @Get()
  @Roles(...READ_ROLES)
  @RequirePermission('recruitment.calendar.read')
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.connections.list(user);
  }

  @Post('start')
  @Roles(...MANAGE_ROLES)
  @RequirePermission('recruitment.calendar.manage')
  start(@CurrentUser() user: AuthenticatedUser, @Body() dto: StartCalendarOauthDto) {
    return this.oauth.start(user, dto.provider as CalendarProvider, dto.companyId, dto.redirectUri);
  }

  @Get('google/callback')
  @Public()
  async googleCallback(@Query() query: CalendarOauthCallbackQueryDto, @Res() res: Response) {
    const target = this.webSettingsUrl();
    try {
      await this.oauth.beginCallback(CalendarProvider.GOOGLE, {
        state: query.state,
        error: query.error,
        code: query.code,
      });
      if (!target) {
        res.status(200).json({ connected: true, provider: 'GOOGLE' });
        return;
      }
      res.redirect(302, `${target}?calendar=connected`);
    } catch {
      if (!target) {
        res.status(400).json({ connected: false, provider: 'GOOGLE' });
        return;
      }
      res.redirect(302, `${target}?calendar=error`);
    }
  }

  @Get('microsoft/callback')
  @Public()
  microsoftCallback(@Query() query: CalendarOauthCallbackQueryDto) {
    return this.microsoftCallbackResult(query);
  }

  @Get(':id')
  @Roles(...READ_ROLES)
  @RequirePermission('recruitment.calendar.read')
  get(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.connections.get(id, user);
  }

  @Post(':id/disconnect')
  @Roles(...MANAGE_ROLES)
  @RequirePermission('recruitment.calendar.manage')
  disconnect(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.connections.disconnect(id, user);
  }

  private async microsoftCallbackResult(query: CalendarOauthCallbackQueryDto) {
    try {
      await this.oauth.beginCallback(CalendarProvider.MICROSOFT, {
        state: query.state,
        error: query.error,
      });
    } catch (error) {
      if (error instanceof CalendarTokenExchangeNotEnabledError) {
        throw new HttpException(
          { code: error.code, message: error.message },
          HttpStatus.NOT_IMPLEMENTED
        );
      }
      throw error;
    }
  }

  private webSettingsUrl() {
    const base = String(process.env.WEB_URL || process.env.APP_BASE_URL || '')
      .trim()
      .replace(/\/$/, '');
    return base ? `${base}/settings/recruitment-calendar` : '';
  }
}
