import { Body, Controller, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { AllowAnyAuthenticated } from '../../common/decorators';
import { getRequestIpAddress } from '../../common/utils/request-ip.util';
import {
  ApiClientAuthIdentity,
  ApiPlatformService,
  OauthTokenCaller,
} from './api-platform.service';
import { IntrospectOauthTokenDto, IssueOauthTokenDto, RevokeOauthTokenDto } from './dto';

type AuthenticatedRequest = Request & {
  apiAuth?: ApiClientAuthIdentity;
  user?: {
    isSuperAdmin?: boolean;
    isApiClient?: boolean;
    apiKeyId?: string | null;
    role?: { code?: string | null } | null;
  };
};

@ApiTags('API Platform OAuth')
@Controller('api-platform/oauth')
export class ApiPlatformAuthController {
  constructor(private readonly apiPlatformService: ApiPlatformService) {}

  @Public()
  @Post('token')
  @ApiOperation({ summary: 'Issue OAuth access token using client_credentials + API key' })
  @ApiResponse({ status: 201, description: 'OAuth token issued successfully' })
  @ApiResponse({ status: 400, description: 'Invalid grant or scope request' })
  @ApiResponse({ status: 401, description: 'Invalid or inactive API key' })
  issueToken(@Body() dto: IssueOauthTokenDto, @Req() req: Request) {
    return this.apiPlatformService.issueOauthToken(dto, {
      ipAddress: getRequestIpAddress(req),
      userAgent: req.headers['user-agent'] || undefined,
    });
  }

  @Post('introspect')
  @AllowAnyAuthenticated()
  @ApiOperation({
    summary: 'Introspect OAuth access token (owning API client or super-admin only)',
  })
  @ApiResponse({ status: 200, description: 'Token introspection result' })
  introspect(@Body() dto: IntrospectOauthTokenDto, @Req() req: AuthenticatedRequest) {
    return this.apiPlatformService.introspectOauthToken(dto.token, this.resolveCaller(req));
  }

  @Post('revoke')
  @AllowAnyAuthenticated()
  @ApiOperation({
    summary: 'Revoke OAuth access token (owning API client or super-admin only)',
  })
  @ApiResponse({ status: 200, description: 'Token revoked (idempotent)' })
  revoke(@Body() dto: RevokeOauthTokenDto, @Req() req: AuthenticatedRequest) {
    return this.apiPlatformService.revokeOauthToken(dto.token, this.resolveCaller(req));
  }

  /**
   * Build the ownership context for introspect/revoke from the authenticated
   * principal. API clients are scoped to their own apiKeyId; super-admins are
   * granted cross-tenant access.
   */
  private resolveCaller(req: AuthenticatedRequest): OauthTokenCaller {
    const roleCode = String(req.user?.role?.code || '')
      .trim()
      .toUpperCase();
    return {
      apiKeyId: req.apiAuth?.apiKeyId ?? req.user?.apiKeyId ?? null,
      isSuperAdmin: req.user?.isSuperAdmin === true || roleCode === 'SUPER_ADMIN',
    };
  }
}
