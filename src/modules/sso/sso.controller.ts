import {
  Body,
  Controller,
  Get,
  Param,
  ParseBoolPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { getRequestIpAddress } from '../../common/utils/request-ip.util';
import { SsoService } from './sso.service';
import { CreateSsoSessionDto } from './dto';

@ApiTags('SSO')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('SUPER_ADMIN')
@Controller('sso')
export class SsoController {
  constructor(private readonly ssoService: SsoService) {}

  @Get('providers/:companyId')
  @ApiOperation({ summary: 'List active SSO-enabled providers for a company' })
  @ApiParam({ name: 'companyId', description: 'Company ID' })
  listCompanyProviders(@Param('companyId') companyId: string) {
    return this.ssoService.listCompanySsoProviders(companyId);
  }

  @Post('sessions')
  @ApiOperation({ summary: 'Create or refresh an SSO session' })
  createSession(@Body() dto: CreateSsoSessionDto) {
    return this.ssoService.createSession(dto);
  }

  @Get('sessions/user/:userId')
  @ApiOperation({ summary: 'Get SSO sessions for a user' })
  @ApiParam({ name: 'userId', description: 'User ID' })
  @ApiQuery({
    name: 'includeInactive',
    required: false,
    type: Boolean,
    description: 'Include inactive sessions',
  })
  getUserSessions(
    @CurrentUser() user: AuthenticatedUser,
    @Param('userId') userId: string,
    @Query('includeInactive', new ParseBoolPipe({ optional: true }))
    includeInactive?: boolean,
    @Req() request?: Request
  ) {
    return this.ssoService.getUserSessions(userId, includeInactive ?? false, {
      actorUserId: user.id,
      actorCompanyId: user.companyId || user.employee?.companyId || null,
      requestPath: request?.originalUrl || request?.url,
      requestMethod: request?.method,
      ipAddress: getRequestIpAddress(request),
      userAgent:
        typeof request?.headers?.['user-agent'] === 'string'
          ? request.headers['user-agent']
          : undefined,
    });
  }

  @Get('sessions/:sessionId/validate')
  @ApiOperation({ summary: 'Validate an SSO session token state' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  validateSession(@Param('sessionId') sessionId: string) {
    return this.ssoService.validateSession(sessionId);
  }

  @Post('sessions/:sessionId/revoke')
  @ApiOperation({ summary: 'Revoke a specific SSO session' })
  @ApiParam({ name: 'sessionId', description: 'Session ID' })
  revokeSession(@Param('sessionId') sessionId: string) {
    return this.ssoService.revokeSession(sessionId);
  }

  @Post('sessions/user/:userId/revoke-all')
  @ApiOperation({ summary: 'Revoke all active SSO sessions for a user' })
  @ApiParam({ name: 'userId', description: 'User ID' })
  revokeAllSessionsForUser(@Param('userId') userId: string) {
    return this.ssoService.revokeAllSessionsForUser(userId);
  }
}
