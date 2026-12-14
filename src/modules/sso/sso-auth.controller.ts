import { Body, Controller, Get, Param, Post, Query, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import type { Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { SsoService } from './sso.service';
import { cookieSecure } from '../../config/env.util';
import { getRequestIpAddress } from '../../common/utils/request-ip.util';
import {
  AuthenticateLdapDto,
  CompleteOauthCallbackDto,
  ConsumeSamlAssertionDto,
  ExchangeOauthTokenDto,
  InitiateSsoAuthDto,
} from './dto';

@ApiTags('SSO Auth Flow')
@Controller('auth/sso')
export class SsoAuthController {
  constructor(private readonly ssoService: SsoService) {}

  @Public()
  @Get('providers/:companyId')
  @ApiOperation({ summary: 'List active SSO providers for a company (public login discovery)' })
  listPublicCompanyProviders(@Param('companyId') companyId: string) {
    return this.ssoService.listPublicCompanySsoProviders(companyId);
  }

  @Public()
  @Get('discovery')
  @ApiOperation({ summary: 'Discover SSO providers by company code or work email domain' })
  discoverProviders(@Query('companyCode') companyCode?: string, @Query('email') email?: string) {
    return this.ssoService.discoverCompanyProviders({ companyCode, email });
  }

  @Public()
  @Post('initiate')
  @ApiOperation({ summary: 'Initiate SSO login and receive provider redirect URL' })
  initiate(@Body() dto: InitiateSsoAuthDto) {
    return this.ssoService.initiateAuthFlow(dto);
  }

  @Public()
  @Get('oauth/login')
  @ApiOperation({ summary: 'Convenience endpoint for OAuth login initiation via query params' })
  loginWithOauth(@Query() query: InitiateSsoAuthDto) {
    return this.ssoService.initiateAuthFlow(query);
  }

  @Public()
  @Get('saml/login')
  @ApiOperation({ summary: 'Convenience endpoint for SAML login initiation via query params' })
  loginWithSaml(@Query() query: InitiateSsoAuthDto) {
    return this.ssoService.initiateAuthFlow(query);
  }

  @Public()
  @Get('oauth/callback')
  @ApiOperation({ summary: 'Complete OAuth callback (code + state) and issue local app tokens' })
  @ApiQuery({ name: 'code', required: true })
  @ApiQuery({ name: 'state', required: true })
  completeOauthCallback(
    @Query('code') code: string,
    @Query('state') state: string,
    @Req() request: Request,
    @Res() response: Response
  ) {
    const dto: CompleteOauthCallbackDto = {
      code,
      state,
      ipAddress: getRequestIpAddress(request),
      userAgent: this.extractUserAgent(request),
    };
    return this.ssoService.completeOauthCallback(dto).then(result => {
      if (result.redirectAfterLogin) {
        this.setAuthCookies(response, result.tokens, result.tokens.companyId ?? undefined, request);
        response.redirect(result.redirectAfterLogin);
        return undefined;
      }

      return response.json(result);
    });
  }

  @Public()
  @Post('oauth/exchange')
  @ApiOperation({
    summary: 'Exchange OAuth authorization code for provider tokens (metadata response)',
  })
  exchangeOauthToken(@Body() dto: ExchangeOauthTokenDto) {
    return this.ssoService.exchangeOauthToken(dto);
  }

  @Public()
  @Post('saml/assertion')
  @ApiOperation({ summary: 'Consume SAML assertion and issue local app tokens' })
  consumeSamlAssertion(
    @Body() dto: ConsumeSamlAssertionDto,
    @Req() request: Request,
    @Res() response: Response
  ) {
    return this.ssoService
      .consumeSamlAssertion({
        ...dto,
        ipAddress: dto.ipAddress ?? getRequestIpAddress(request),
        userAgent: dto.userAgent ?? this.extractUserAgent(request),
      })
      .then(result => {
        if (result.redirectAfterLogin) {
          this.setAuthCookies(response, result.tokens, result.tokens.companyId ?? undefined, request);
          response.redirect(result.redirectAfterLogin);
          return undefined;
        }

        return response.json(result);
      });
  }

  @Public()
  @Post('ldap/authenticate')
  @ApiOperation({
    summary: 'Authenticate user against LDAP integration and issue local app tokens',
  })
  authenticateWithLdap(
    @Body() dto: AuthenticateLdapDto,
    @Req() request: Request,
    @Res() response: Response
  ) {
    return this.ssoService
      .authenticateLdap(dto, {
        ipAddress: getRequestIpAddress(request),
        userAgent: this.extractUserAgent(request),
      })
      .then(result => {
        this.setAuthCookies(response, result.tokens, result.tokens.companyId ?? undefined, request);
        return response.json(result);
      });
  }

  private extractUserAgent(request: Request): string | undefined {
    const fromGetter = typeof request.get === 'function' ? request.get('user-agent') : undefined;
    if (typeof fromGetter === 'string' && fromGetter.length > 0) {
      return fromGetter;
    }

    const fromHeaders = request.headers?.['user-agent'];
    return typeof fromHeaders === 'string' && fromHeaders.length > 0 ? fromHeaders : undefined;
  }

  private setAuthCookies(
    response: Response,
    tokens: {
      accessToken: string;
      refreshToken: string;
      accessTokenTtlSeconds: number;
      refreshTokenTtlSeconds: number;
    },
    activeCompanyId?: string,
    request?: Request
  ) {
    const baseCookieOptions = {
      httpOnly: true,
      secure: cookieSecure(request),
      sameSite: 'strict' as const,
      path: '/',
    };

    response.cookie('accessToken', tokens.accessToken, {
      ...baseCookieOptions,
      maxAge: tokens.accessTokenTtlSeconds * 1000,
    });
    response.cookie('refreshToken', tokens.refreshToken, {
      ...baseCookieOptions,
      maxAge: tokens.refreshTokenTtlSeconds * 1000,
    });
    if (activeCompanyId) {
      response.cookie('activeCompanyId', activeCompanyId, {
        ...baseCookieOptions,
        maxAge: tokens.refreshTokenTtlSeconds * 1000,
        signed: true,
      });
    }
  }
}
