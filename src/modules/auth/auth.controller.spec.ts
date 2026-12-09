import { UnauthorizedException } from '@nestjs/common';
import { AuthController } from './auth.controller';

describe('AuthController', () => {
  let controller: AuthController;
  let service: {
    loginWithUser: jest.Mock;
    logout: jest.Mock;
    refreshTokens: jest.Mock;
    forgotPassword: jest.Mock;
    resetPassword: jest.Mock;
    getProfile: jest.Mock;
    registerPushToken: jest.Mock;
    unregisterPushToken: jest.Mock;
    listPushTokens: jest.Mock;
    requestRemoteWipe: jest.Mock;
    getMobileSecurityStatus: jest.Mock;
    getMobilePreferences: jest.Mock;
    updateMobilePreferences: jest.Mock;
    ensureMobileDeviceBinding: jest.Mock;
    listMobileSessions: jest.Mock;
    revokeMobileSession: jest.Mock;
    resolveActiveCompanyId: jest.Mock;
  };

  beforeEach(() => {
    service = {
      loginWithUser: jest.fn(),
      logout: jest.fn(),
      refreshTokens: jest.fn(),
      forgotPassword: jest.fn(),
      resetPassword: jest.fn(),
      getProfile: jest.fn(),
      registerPushToken: jest.fn(),
      unregisterPushToken: jest.fn(),
      listPushTokens: jest.fn(),
      requestRemoteWipe: jest.fn(),
      getMobileSecurityStatus: jest.fn(),
      getMobilePreferences: jest.fn(),
      updateMobilePreferences: jest.fn(),
      ensureMobileDeviceBinding: jest.fn(),
      listMobileSessions: jest.fn(),
      revokeMobileSession: jest.fn(),
      resolveActiveCompanyId: jest.fn(async ({ homeCompanyId, requestedCompanyId }) => {
        return requestedCompanyId || homeCompanyId || undefined;
      }),
    };

    controller = new AuthController(service as any);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should login user and set cookies', async () => {
    const request = {
      user: {
        id: 'user-1',
        email: 'test@example.com',
        roleId: 'role-1',
        role: { id: 'role-1', name: 'Super Admin', code: 'SUPER_ADMIN' },
        employee: {
          id: 'emp-1',
          employeeCode: 'EMP001',
          firstName: 'John',
          lastName: 'Doe',
          companyId: 'company-1',
        },
      },
    } as any;
    const response = { cookie: jest.fn() } as any;
    const dto = { email: 'test@example.com', password: 'password123' } as any;

    service.loginWithUser.mockResolvedValue({
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      companyId: 'company-1',
    });

    const result = await controller.login(request, dto, response);

    expect(service.loginWithUser).toHaveBeenCalledWith(
      {
        id: 'user-1',
        email: 'test@example.com',
        roleId: 'role-1',
        companyId: 'company-1',
      },
      expect.objectContaining({
        userAgent: undefined,
        installationId: undefined,
      })
    );
    expect(response.cookie).toHaveBeenCalledWith('accessToken', 'access-token', expect.any(Object));
    expect(response.cookie).toHaveBeenCalledWith(
      'refreshToken',
      'refresh-token',
      expect.any(Object)
    );
    expect(response.cookie).toHaveBeenCalledWith(
      'activeCompanyId',
      'company-1',
      expect.any(Object)
    );
    expect(result).toEqual({
      user: expect.objectContaining({
        id: 'user-1',
        email: 'test@example.com',
      }),
    });
  });

  it('resets a stale active entity cookie to the authenticated user company on login', async () => {
    service.resolveActiveCompanyId.mockResolvedValue('company-1');

    const request = {
      signedCookies: {
        activeCompanyId: 'other-company',
      },
      user: {
        id: 'user-1',
        email: 'test@example.com',
        roleId: 'role-1',
        role: { id: 'role-1', name: 'Super Admin', code: 'SUPER_ADMIN' },
        employee: {
          id: 'emp-1',
          employeeCode: 'EMP001',
          firstName: 'John',
          lastName: 'Doe',
          companyId: 'company-1',
        },
      },
    } as any;
    const response = { cookie: jest.fn() } as any;

    service.loginWithUser.mockResolvedValue({
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      companyId: 'company-1',
    });

    const result = await controller.login(request, {} as any, response);

    expect(service.resolveActiveCompanyId).toHaveBeenCalledWith({
      homeCompanyId: 'company-1',
      employeeId: 'emp-1',
      requestedCompanyId: 'other-company',
    });
    expect(response.cookie).toHaveBeenCalledWith(
      'activeCompanyId',
      'company-1',
      expect.any(Object)
    );
    expect((result as any).user.employee.activeCompanyId).toBe('company-1');
  });

  it('should reject login when request.user is missing', async () => {
    const request = {} as any;
    const response = { cookie: jest.fn() } as any;
    const dto = { email: 'test@example.com', password: 'password123' } as any;

    await expect(controller.login(request, dto, response)).rejects.toThrow(UnauthorizedException);
  });

  it('should logout user and clear cookies', async () => {
    const request = { cookies: { refreshToken: 'refresh-token' } } as any;
    const response = { clearCookie: jest.fn() } as any;
    service.logout.mockResolvedValue({ message: 'Logged out successfully' });

    const result = await controller.logout('user-1', request, {}, response);

    expect(response.clearCookie).toHaveBeenCalledTimes(3);
    expect(service.logout).toHaveBeenCalledWith('user-1', 'refresh-token');
    expect(result).toEqual({ message: 'Logged out successfully' });
  });

  it('should refresh tokens and set cookies', async () => {
    const request = { cookies: { refreshToken: 'refresh-token' } } as any;
    const response = { cookie: jest.fn() } as any;

    service.refreshTokens.mockResolvedValue({
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
      expiresIn: '15m',
      companyId: 'company-1',
    });

    const result = await controller.refreshTokens(request, {}, response);

    expect(service.refreshTokens).toHaveBeenCalledWith(
      {
        refreshToken: 'refresh-token',
      },
      expect.objectContaining({
        userAgent: undefined,
        installationId: undefined,
      })
    );
    expect(response.cookie).toHaveBeenCalledWith('accessToken', 'new-access', expect.any(Object));
    expect(response.cookie).toHaveBeenCalledWith('refreshToken', 'new-refresh', expect.any(Object));
    expect(response.cookie).toHaveBeenCalledWith(
      'activeCompanyId',
      'company-1',
      expect.any(Object)
    );
    expect(result).toEqual({ success: true });
  });

  it('sanitizes stale active entity cookie during refresh', async () => {
    service.resolveActiveCompanyId.mockResolvedValue('company-1');
    const request = {
      cookies: { refreshToken: 'refresh-token' },
      signedCookies: { activeCompanyId: 'other-company' },
    } as any;
    const response = { cookie: jest.fn() } as any;

    service.refreshTokens.mockResolvedValue({
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
      expiresIn: '15m',
      companyId: 'company-1',
      employeeId: 'emp-1',
    });

    await controller.refreshTokens(request, {}, response);

    expect(service.resolveActiveCompanyId).toHaveBeenCalledWith({
      homeCompanyId: 'company-1',
      employeeId: 'emp-1',
      requestedCompanyId: 'other-company',
    });
    expect(response.cookie).toHaveBeenCalledWith(
      'activeCompanyId',
      'company-1',
      expect.any(Object)
    );
  });

  it('should reject refresh when cookie token is missing', async () => {
    await expect(
      controller.refreshTokens({ cookies: {} } as any, {}, { cookie: jest.fn() } as any)
    ).rejects.toThrow(UnauthorizedException);
  });

  it('should request password reset', async () => {
    const dto = { email: 'test@example.com' } as any;
    service.forgotPassword.mockResolvedValue({
      message: 'Password reset email sent',
    });

    const result = await controller.forgotPassword(dto);

    expect(service.forgotPassword).toHaveBeenCalledWith(dto);
    expect(result).toEqual({ message: 'Password reset email sent' });
  });

  it('should reset password', async () => {
    const dto = { token: 'reset-token', password: 'newpassword123' } as any;
    service.resetPassword.mockResolvedValue({ message: 'Password reset successful' });

    const result = await controller.resetPassword(dto);

    expect(service.resetPassword).toHaveBeenCalledWith(dto);
    expect(result).toEqual({ message: 'Password reset successful' });
  });

  it('should get user profile', async () => {
    service.getProfile.mockResolvedValue({ id: 'user-1', email: 'test@example.com' });

    const result = await controller.getProfile('user-1', {} as any);

    expect(service.getProfile).toHaveBeenCalledWith('user-1', undefined);
    expect(result).toEqual({ id: 'user-1', email: 'test@example.com' });
  });

  it('sanitizes stale active entity cookie on profile restore', async () => {
    service.resolveActiveCompanyId.mockResolvedValue('company-1');
    service.getProfile.mockResolvedValue({
      id: 'user-1',
      email: 'test@example.com',
      employee: {
        id: 'emp-1',
        employeeCode: 'EMP001',
        firstName: 'John',
        lastName: 'Doe',
        companyId: 'company-1',
      },
    });

    const result = await controller.getProfile('user-1', {
      signedCookies: { activeCompanyId: 'other-company' },
    } as any);

    expect(service.resolveActiveCompanyId).toHaveBeenCalledWith({
      homeCompanyId: 'company-1',
      employeeId: 'emp-1',
      requestedCompanyId: 'other-company',
    });
    expect((result as any).employee.activeCompanyId).toBe('company-1');
    expect((result as any).employee.homeCompanyId).toBe('company-1');
  });

  it('should register mobile push token', async () => {
    const dto = {
      token: 'ExponentPushToken[sample]',
      provider: 'EXPO',
      platform: 'android',
    } as any;
    service.registerPushToken.mockResolvedValue({ message: 'Push token registered successfully' });

    const result = await controller.registerPushToken('user-1', dto);

    expect(service.registerPushToken).toHaveBeenCalledWith('user-1', dto);
    expect(result).toEqual({ message: 'Push token registered successfully' });
  });

  it('should unregister mobile push token', async () => {
    const dto = { token: 'ExponentPushToken[sample]' } as any;
    service.unregisterPushToken.mockResolvedValue({
      message: 'Push token unregistered successfully',
    });

    const result = await controller.unregisterPushToken('user-1', dto);

    expect(service.unregisterPushToken).toHaveBeenCalledWith('user-1', dto);
    expect(result).toEqual({ message: 'Push token unregistered successfully' });
  });

  it('should list mobile push tokens', async () => {
    service.listPushTokens.mockResolvedValue({ total: 1, data: [{ id: 'pt1' }] });

    const result = await controller.listPushTokens('user-1');

    expect(service.listPushTokens).toHaveBeenCalledWith('user-1');
    expect(result).toEqual({ total: 1, data: [{ id: 'pt1' }] });
  });

  it('should request remote wipe for current user', async () => {
    service.requestRemoteWipe.mockResolvedValue({
      message: 'Remote wipe requested',
      requestedDeviceBindingId: 'device-1',
      impactedTokens: 1,
    });

    const result = await controller.requestRemoteWipe('user-1', { deviceBindingId: 'device-1' });

    expect(service.requestRemoteWipe).toHaveBeenCalledWith('user-1', 'device-1');
    expect(result).toEqual({
      message: 'Remote wipe requested',
      requestedDeviceBindingId: 'device-1',
      impactedTokens: 1,
    });
  });

  it('should fetch mobile security status', async () => {
    service.getMobileSecurityStatus.mockResolvedValue({
      deviceBindingId: 'device-1',
      remoteWipeRequired: false,
      hasActivePushBinding: true,
    });

    const result = await controller.getMobileSecurityStatus('user-1', 'device-1');

    expect(service.getMobileSecurityStatus).toHaveBeenCalledWith('user-1', 'device-1');
    expect(result).toEqual({
      deviceBindingId: 'device-1',
      remoteWipeRequired: false,
      hasActivePushBinding: true,
    });
  });

  it('should get mobile preferences', async () => {
    service.getMobilePreferences.mockResolvedValue({ language: 'EN' });

    const result = await controller.getMobilePreferences('user-1');

    expect(service.getMobilePreferences).toHaveBeenCalledWith('user-1');
    expect(result).toEqual({ language: 'EN' });
  });

  it('should update mobile preferences', async () => {
    service.updateMobilePreferences.mockResolvedValue({
      message: 'Mobile preferences updated successfully',
      data: { language: 'HI' },
    });

    const result = await controller.updateMobilePreferences('user-1', { language: 'HI' } as any);

    expect(service.updateMobilePreferences).toHaveBeenCalledWith('user-1', { language: 'HI' });
    expect(result).toEqual({
      message: 'Mobile preferences updated successfully',
      data: { language: 'HI' },
    });
  });

  it('should ensure mobile device binding', async () => {
    const request = {
      headers: {
        'x-device-platform': 'android',
        'x-device-name': 'Pixel',
      },
    } as any;
    service.ensureMobileDeviceBinding.mockResolvedValue({
      message: 'Mobile device binding ensured',
      data: { id: 'binding-1' },
    });

    const result = await controller.ensureMobileDeviceBinding(
      'user-1',
      { installationId: 'install-1' } as any,
      request
    );

    expect(service.ensureMobileDeviceBinding).toHaveBeenCalledWith(
      'user-1',
      { installationId: 'install-1' },
      expect.objectContaining({
        installationId: undefined,
        platform: 'android',
        deviceName: 'Pixel',
      })
    );
    expect(result).toEqual({
      message: 'Mobile device binding ensured',
      data: { id: 'binding-1' },
    });
  });

  it('should list mobile sessions', async () => {
    const request = {
      headers: {
        'x-mobile-session-id': 'session-1',
      },
    } as any;
    service.listMobileSessions.mockResolvedValue({ total: 1, data: [{ id: 'session-1' }] });

    const result = await controller.listMobileSessions('user-1', request);

    expect(service.listMobileSessions).toHaveBeenCalledWith('user-1', 'session-1');
    expect(result).toEqual({ total: 1, data: [{ id: 'session-1' }] });
  });

  it('should revoke a mobile session', async () => {
    service.revokeMobileSession.mockResolvedValue({ message: 'Mobile session revoked' });

    const result = await controller.revokeMobileSession('user-1', 'session-2');

    expect(service.revokeMobileSession).toHaveBeenCalledWith('user-1', 'session-2');
    expect(result).toEqual({ message: 'Mobile session revoked' });
  });
});
