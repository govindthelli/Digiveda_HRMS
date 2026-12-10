import {
  Controller,
  Delete,
  Post,
  Get,
  Patch,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
  Req,
  Res,
  Query,
  Param,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { RegisterPushTokenDto, UnregisterPushTokenDto } from './dto/register-push-token.dto';
import { EnsureMobileDeviceBindingDto } from './dto/ensure-mobile-device-binding.dto';
import { UpdateMobilePreferencesDto } from './dto/update-mobile-preferences.dto';
import { MfaCodeDto } from './dto/mfa.dto';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CsrfExempt } from '../../common/decorators/csrf-exempt.decorator';
import { AllowAnyAuthenticated } from '../../common/decorators';
import { getRequestIpAddress } from '../../common/utils/request-ip.util';

interface AuthenticatedRequestUser {
  id: string;
  email: string;
  roleId: string;
  companyId?: string | null;
  isActive?: boolean;
  isVerified?: boolean;
  lastLoginAt?: Date | null;
  createdAt?: Date;
  role?: {
    id: string;
    name: string;
    code: string;
    displayCode?: string | null;
    systemKey?: string | null;
    effectiveCode?: string | null;
  } | null;
  employee?: {
    id: string;
    employeeCode?: string;
    firstName?: string;
    lastName?: string;
    companyId?: string;
    departmentId?: string | null;
    locationId?: string | null;
  } | null;
}

type AuthenticatedRequest = Request & {
  user?: AuthenticatedRequestUser;
  csrfToken?: () => string;
};

type SafeAuthUser = {
  id: string;
  email: string;
  isActive?: boolean;
  isVerified?: boolean;
  lastLoginAt?: Date | null;
  createdAt?: Date;
  role: {
    id: string;
    name: string;
    code: string;
    displayCode?: string | null;
    systemKey?: string | null;
    effectiveCode?: string | null;
  } | null;
  employee: {
    id: string;
    employeeCode?: string;
    firstName?: string;
    lastName?: string;
    companyId?: string;
    homeCompanyId?: string;
    activeCompanyId?: string;
    departmentId?: string | null;
    locationId?: string | null;
  } | null;
};

type LoginResponse =
  | { user: SafeAuthUser }
  | {
      accessToken: string;
      refreshToken: string;
      expiresIn: string;
      accessTokenTtlSeconds: number;
      refreshTokenTtlSeconds: number;
      sessionId?: string;
      deviceBindingId?: string | null;
      user: SafeAuthUser;
    };

type RefreshTokensResponse =
  | { success: true }
  | {
      success: true;
      accessToken: string;
      refreshToken: string;
      expiresIn: string;
      accessTokenTtlSeconds: number;
      refreshTokenTtlSeconds: number;
      sessionId?: string;
      deviceBindingId?: string | null;
    };

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post('login')
  @UseGuards(AuthGuard('local'))
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'User login' })
  @ApiResponse({ status: 200, description: 'Login successful' })
  @ApiResponse({ status: 401, description: 'Invalid credentials' })
  async login(
    @Req() request: Request,
    @Body() loginDto: LoginDto,
    @Res({ passthrough: true }) response: Response
  ): Promise<LoginResponse> {
    const reqUser = (request as AuthenticatedRequest).user;

    if (!reqUser) {
      // This should never happen when using AuthGuard('local'), but keeping a
      // defensive fallback avoids returning a broken response shape.
      throw new UnauthorizedException('Authentication failed');
    }

    const deviceContext = this.extractMobileDeviceContext(request);
    const isNativeClient = this.isNativeClient(request);
    const result = await this.authService.loginWithUser(
      {
        id: reqUser.id,
        email: reqUser.email,
        roleId: reqUser.roleId,
        companyId: reqUser.companyId ?? reqUser.employee?.companyId ?? null,
      },
      deviceContext
    );

    // Set httpOnly cookies for security
    const isProduction = process.env.NODE_ENV === 'production';

    const baseCookieOptions = {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'strict' as const,
      path: '/',
    };
    const homeCompanyId = reqUser.companyId ?? reqUser.employee?.companyId;
    const activeCompanyId = await this.authService.resolveActiveCompanyId({
      homeCompanyId,
      employeeId: reqUser.employee?.id,
      requestedCompanyId: this.readSignedActiveCompanyId(request),
    });

    if (!isNativeClient) {
      response.cookie('accessToken', result.accessToken, {
        ...baseCookieOptions,
        maxAge: result.accessTokenTtlSeconds * 1000,
      });

      response.cookie('refreshToken', result.refreshToken, {
        ...baseCookieOptions,
        maxAge: result.refreshTokenTtlSeconds * 1000,
      });
      if (activeCompanyId) {
        response.cookie('activeCompanyId', activeCompanyId, {
          ...baseCookieOptions,
          maxAge: result.refreshTokenTtlSeconds * 1000,
          signed: true,
        });
      }
    }

    // Return safe user payload only (no tokens in response body)
    const safeUser = {
      id: reqUser.id,
      email: reqUser.email,
      isActive: reqUser.isActive,
      isVerified: reqUser.isVerified,
      lastLoginAt: reqUser.lastLoginAt,
      createdAt: reqUser.createdAt,
      role: reqUser.role
        ? {
            id: reqUser.role.id,
            name: reqUser.role.name,
            code: reqUser.role.displayCode || reqUser.role.code,
            displayCode: reqUser.role.displayCode || reqUser.role.code,
            systemKey: reqUser.role.systemKey ?? null,
            effectiveCode: reqUser.role.effectiveCode || reqUser.role.code,
          }
        : null,
      employee: reqUser.employee
        ? {
            id: reqUser.employee.id,
            employeeCode: reqUser.employee.employeeCode,
            firstName: reqUser.employee.firstName,
            lastName: reqUser.employee.lastName,
            companyId: reqUser.employee.companyId,
            homeCompanyId: reqUser.employee.companyId,
            activeCompanyId: activeCompanyId ?? reqUser.employee.companyId,
            departmentId: reqUser.employee.departmentId,
            locationId: reqUser.employee.locationId,
          }
        : null,
    };

    if (!isNativeClient) {
      return {
        user: safeUser,
      };
    }

    return {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      expiresIn: result.expiresIn,
      accessTokenTtlSeconds: result.accessTokenTtlSeconds,
      refreshTokenTtlSeconds: result.refreshTokenTtlSeconds,
      sessionId: result.sessionId,
      deviceBindingId: result.deviceBindingId,
      user: safeUser,
    };
  }

  @Post('logout')
  @AllowAnyAuthenticated()
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'User logout' })
  @ApiResponse({ status: 200, description: 'Logout successful' })
  async logout(
    @CurrentUser('id') userId: string,
    @Req() request: Request,
    @Body() body: { refreshToken?: string } = {},
    @Res({ passthrough: true }) response: Response
  ) {
    const cookieRefreshToken = request.cookies?.refreshToken;
    const refreshToken =
      typeof cookieRefreshToken === 'string'
        ? cookieRefreshToken
        : typeof body?.refreshToken === 'string'
          ? body.refreshToken
          : undefined;

    // Clear cookies (must match cookie options used when setting)
    const isProduction = process.env.NODE_ENV === 'production';
    const baseCookieOptions = {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'strict' as const,
      path: '/',
    };
    response.clearCookie('accessToken', baseCookieOptions);
    response.clearCookie('refreshToken', baseCookieOptions);
    response.clearCookie('activeCompanyId', baseCookieOptions);

    return this.authService.logout(userId, refreshToken);
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Refresh access token' })
  @ApiResponse({ status: 200, description: 'Tokens refreshed successfully' })
  @ApiResponse({ status: 401, description: 'Invalid or expired refresh token' })
  async refreshTokens(
    @Req() request: Request,
    @Body() body: { refreshToken?: string } = {},
    @Res({ passthrough: true }) response: Response
  ): Promise<RefreshTokensResponse> {
    const cookieRefreshToken = request.cookies?.refreshToken;
    const refreshToken =
      typeof cookieRefreshToken === 'string'
        ? cookieRefreshToken
        : typeof body?.refreshToken === 'string'
          ? body.refreshToken
          : undefined;

    if (!refreshToken) {
      throw new UnauthorizedException('No refresh token provided');
    }

    const deviceContext = this.extractMobileDeviceContext(request);
    const isNativeClient = this.isNativeClient(request);
    const result = await this.authService.refreshTokens({ refreshToken }, deviceContext);

    // Update cookies with new tokens
    const isProduction = process.env.NODE_ENV === 'production';
    const baseCookieOptions = {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'strict' as const,
      path: '/',
    };

    if (!isNativeClient) {
      response.cookie('accessToken', result.accessToken, {
        ...baseCookieOptions,
        maxAge: result.accessTokenTtlSeconds * 1000,
      });

      if (result.refreshToken) {
        response.cookie('refreshToken', result.refreshToken, {
          ...baseCookieOptions,
          maxAge: result.refreshTokenTtlSeconds * 1000,
        });
      }
      const activeCompanyId = await this.authService.resolveActiveCompanyId({
        homeCompanyId: result.companyId,
        employeeId: result.employeeId,
        requestedCompanyId: this.readSignedActiveCompanyId(request),
      });
      if (activeCompanyId) {
        response.cookie('activeCompanyId', activeCompanyId, {
          ...baseCookieOptions,
          maxAge: result.refreshTokenTtlSeconds * 1000,
          signed: true,
        });
      }
    }

    if (!isNativeClient) {
      return {
        success: true,
      };
    }

    return {
      success: true,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      expiresIn: result.expiresIn,
      accessTokenTtlSeconds: result.accessTokenTtlSeconds,
      refreshTokenTtlSeconds: result.refreshTokenTtlSeconds,
      sessionId: result.sessionId,
      deviceBindingId: result.deviceBindingId,
    };
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request password reset' })
  @ApiResponse({ status: 200, description: 'Password reset email sent' })
  async forgotPassword(@Body() forgotPasswordDto: ForgotPasswordDto) {
    return this.authService.forgotPassword(forgotPasswordDto);
  }

  @Public()
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset password with token' })
  @ApiResponse({ status: 200, description: 'Password reset successful' })
  @ApiResponse({ status: 400, description: 'Invalid or expired token' })
  async resetPassword(@Body() resetPasswordDto: ResetPasswordDto) {
    return this.authService.resetPassword(resetPasswordDto);
  }

  @Get('me')
  @AllowAnyAuthenticated()
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Get current user profile' })
  @ApiResponse({ status: 200, description: 'User profile retrieved' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getProfile(@CurrentUser('id') userId: string, @Req() request: Request) {
    const profile = await this.authService.getProfile(userId, this.readSignedActiveCompanyId(request));
    if (!profile.employee) {
      return profile;
    }

    const homeCompanyId = profile.employee.companyId;
    const activeCompanyId = await this.authService.resolveActiveCompanyId({
      homeCompanyId,
      employeeId: profile.employee.id,
      requestedCompanyId: this.readSignedActiveCompanyId(request),
    });

    return {
      ...profile,
      employee: {
        ...profile.employee,
        homeCompanyId,
        activeCompanyId,
      },
    };
  }

  @Get('mfa/status')
  @AllowAnyAuthenticated()
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Get the current user MFA / authenticator status' })
  @ApiResponse({ status: 200, description: 'MFA status retrieved' })
  getMfaStatus(@CurrentUser('id') userId: string) {
    return this.authService.getMfaStatus(userId);
  }

  @Post('mfa/totp/setup')
  @AllowAnyAuthenticated()
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Begin authenticator (TOTP) enrollment' })
  @ApiResponse({ status: 201, description: 'Authenticator secret + otpauth URL returned' })
  setupTotp(@CurrentUser('id') userId: string) {
    return this.authService.setupTotp(userId);
  }

  @Post('mfa/totp/activate')
  @AllowAnyAuthenticated()
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Activate authenticator MFA by verifying a code' })
  @ApiResponse({ status: 201, description: 'Authenticator enabled; recovery codes returned' })
  activateTotp(@CurrentUser('id') userId: string, @Body() dto: MfaCodeDto) {
    return this.authService.activateTotp(userId, dto.code);
  }

  @Post('mfa/totp/disable')
  @AllowAnyAuthenticated()
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Disable authenticator MFA after verifying a code' })
  @ApiResponse({ status: 200, description: 'Authenticator disabled' })
  disableTotp(@CurrentUser('id') userId: string, @Body() dto: MfaCodeDto) {
    return this.authService.disableTotp(userId, dto.code);
  }

  @Post('mobile/push-token')
  @AllowAnyAuthenticated()
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Register or refresh mobile push token for current user' })
  @ApiResponse({ status: 200, description: 'Push token registered successfully' })
  registerPushToken(@CurrentUser('id') userId: string, @Body() dto: RegisterPushTokenDto) {
    return this.authService.registerPushToken(userId, dto);
  }

  @Delete('mobile/push-token')
  @AllowAnyAuthenticated()
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Unregister mobile push token(s) for current user' })
  @ApiResponse({ status: 200, description: 'Push token(s) unregistered successfully' })
  unregisterPushToken(@CurrentUser('id') userId: string, @Body() dto: UnregisterPushTokenDto = {}) {
    return this.authService.unregisterPushToken(userId, dto);
  }

  @Get('mobile/push-token')
  @AllowAnyAuthenticated()
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'List active mobile push tokens for current user' })
  @ApiResponse({ status: 200, description: 'Active push tokens retrieved' })
  listPushTokens(@CurrentUser('id') userId: string) {
    return this.authService.listPushTokens(userId);
  }

  @Post('mobile/remote-wipe')
  @AllowAnyAuthenticated()
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Request remote wipe for current user mobile device(s)' })
  @ApiResponse({ status: 200, description: 'Remote wipe request registered' })
  requestRemoteWipe(
    @CurrentUser('id') userId: string,
    @Body() body: { deviceBindingId?: string } = {}
  ) {
    return this.authService.requestRemoteWipe(userId, body.deviceBindingId);
  }

  @Get('mobile/security-status')
  @AllowAnyAuthenticated()
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Get mobile security status including remote wipe requirement' })
  @ApiResponse({ status: 200, description: 'Mobile security status retrieved' })
  getMobileSecurityStatus(
    @CurrentUser('id') userId: string,
    @Query('deviceBindingId') deviceBindingId?: string
  ) {
    return this.authService.getMobileSecurityStatus(userId, deviceBindingId);
  }

  @Get('mobile/preferences')
  @AllowAnyAuthenticated()
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Get persisted mobile preferences for current user' })
  getMobilePreferences(@CurrentUser('id') userId: string) {
    return this.authService.getMobilePreferences(userId);
  }

  @Patch('mobile/preferences')
  @AllowAnyAuthenticated()
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Update persisted mobile preferences for current user' })
  updateMobilePreferences(
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateMobilePreferencesDto
  ) {
    return this.authService.updateMobilePreferences(userId, dto);
  }

  @Post('mobile/device-binding')
  @AllowAnyAuthenticated()
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Ensure a server-issued mobile device binding exists for current user' })
  ensureMobileDeviceBinding(
    @CurrentUser('id') userId: string,
    @Body() dto: EnsureMobileDeviceBindingDto,
    @Req() request: Request
  ) {
    return this.authService.ensureMobileDeviceBinding(
      userId,
      dto,
      this.extractMobileDeviceContext(request)
    );
  }

  @Get('mobile/sessions')
  @AllowAnyAuthenticated()
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'List active and recent mobile sessions for current user' })
  listMobileSessions(@CurrentUser('id') userId: string, @Req() request: Request) {
    return this.authService.listMobileSessions(
      userId,
      this.extractHeader(request, 'x-mobile-session-id')
    );
  }

  @Delete('mobile/sessions/:sessionId')
  @AllowAnyAuthenticated()
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Revoke a mobile session for current user' })
  revokeMobileSession(@CurrentUser('id') userId: string, @Param('sessionId') sessionId: string) {
    return this.authService.revokeMobileSession(userId, sessionId);
  }

  @Public()
  @CsrfExempt()
  @Get('csrf-token')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get CSRF token for protected requests' })
  @ApiResponse({ status: 200, description: 'CSRF token retrieved' })
  async getCsrfToken(@Req() req: Request) {
    // The CSRF middleware attaches csrfToken method to the request.
    return {
      csrfToken: (req as AuthenticatedRequest).csrfToken?.() || null,
    };
  }

  private extractHeader(request: Request, headerName: string) {
    const raw = request.headers?.[headerName];
    if (Array.isArray(raw)) {
      return raw[0]?.trim() || undefined;
    }
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return raw.trim();
    }
    return undefined;
  }

  private extractMobileDeviceContext(request: Request) {
    return {
      bindingId: this.extractHeader(request, 'x-device-binding-id'),
      installationId: this.extractHeader(request, 'x-device-installation-id'),
      platform: this.extractHeader(request, 'x-device-platform'),
      deviceName: this.extractHeader(request, 'x-device-name'),
      deviceModel: this.extractHeader(request, 'x-device-model'),
      appVersion: this.extractHeader(request, 'x-app-version'),
      userAgent: this.extractHeader(request, 'user-agent'),
      ipAddress: getRequestIpAddress(request),
    };
  }

  private isNativeClient(request: Request) {
    return Boolean(
      this.extractHeader(request, 'x-device-installation-id') ||
      this.extractHeader(request, 'x-device-binding-id') ||
      this.extractHeader(request, 'x-mobile-session-id') ||
      this.extractHeader(request, 'x-device-platform')
    );
  }

  private readSignedActiveCompanyId(request: Request) {
    const activeCompanyId = request.signedCookies?.activeCompanyId;
    return typeof activeCompanyId === 'string' && activeCompanyId.trim().length > 0
      ? activeCompanyId.trim()
      : undefined;
  }
}
