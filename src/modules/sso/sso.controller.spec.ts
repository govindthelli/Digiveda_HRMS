import { SsoController } from './sso.controller';

describe('SsoController', () => {
  let controller: SsoController;

  const service = {
    listCompanySsoProviders: jest.fn(),
    createSession: jest.fn(),
    getUserSessions: jest.fn(),
    validateSession: jest.fn(),
    revokeSession: jest.fn(),
    revokeAllSessionsForUser: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new SsoController(service as any);
  });

  it('lists providers for company', async () => {
    service.listCompanySsoProviders.mockResolvedValue({ data: [], total: 0 });

    const result = await controller.listCompanyProviders('company-1');

    expect(service.listCompanySsoProviders).toHaveBeenCalledWith('company-1');
    expect(result).toEqual({ data: [], total: 0 });
  });

  it('creates session via dto', async () => {
    service.createSession.mockResolvedValue({ message: 'created' });

    const dto = {
      userId: 'user-1',
      integrationId: 'integration-1',
      externalId: 'external-1',
    } as any;
    const result = await controller.createSession(dto);

    expect(service.createSession).toHaveBeenCalledWith(dto);
    expect(result).toEqual({ message: 'created' });
  });

  it('passes actor scope and request metadata to user session queries', async () => {
    service.getUserSessions.mockResolvedValue({ data: [], total: 0 });

    const user = {
      id: 'admin-1',
      companyId: 'company-1',
      employee: { companyId: 'company-1' },
    } as any;
    const request = {
      ip: '::ffff:203.0.113.10',
      headers: { 'user-agent': 'jest' },
      originalUrl: '/api/v1/sso/sessions/user/user-1',
      url: '/api/v1/sso/sessions/user/user-1',
      method: 'GET',
    } as any;

    await controller.getUserSessions(user, 'user-1', true, request);

    expect(service.getUserSessions).toHaveBeenCalledWith(
      'user-1',
      true,
      expect.objectContaining({
        actorUserId: 'admin-1',
        actorCompanyId: 'company-1',
        ipAddress: '203.0.113.10',
        requestMethod: 'GET',
      })
    );
  });

  it('delegates validation and revocation endpoints', async () => {
    service.validateSession.mockResolvedValue({ data: { valid: true } });
    service.revokeSession.mockResolvedValue({ message: 'revoked' });
    service.revokeAllSessionsForUser.mockResolvedValue({ affected: 2 });

    await controller.validateSession('session-1');
    await controller.revokeSession('session-1');
    await controller.revokeAllSessionsForUser('user-1');

    expect(service.validateSession).toHaveBeenCalledWith('session-1');
    expect(service.revokeSession).toHaveBeenCalledWith('session-1');
    expect(service.revokeAllSessionsForUser).toHaveBeenCalledWith('user-1');
  });
});
