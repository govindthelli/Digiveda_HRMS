import { ForbiddenException } from '@nestjs/common';
import { IpWhitelistGuard } from './ip-whitelist.guard';

function makeContext(user: unknown, ip: string) {
  const request = { user, ip, headers: {}, socket: { remoteAddress: ip } };
  return {
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => request }),
  } as any;
}

describe('IpWhitelistGuard', () => {
  const policy = {
    ipWhitelistingEnabled: true,
    ipWhitelist: ['203.0.113.10', '10.0.0.0/24'],
  };
  const adminConfig = { getSecurityPolicy: jest.fn() };
  let guard: IpWhitelistGuard;

  beforeEach(() => {
    jest.clearAllMocks();
    adminConfig.getSecurityPolicy.mockResolvedValue(policy);
    guard = new IpWhitelistGuard(adminConfig as any);
  });

  const employee = { id: 'u1', role: { code: 'EMPLOYEE' }, employee: { companyId: 'c1' } };

  it('allows a request from a whitelisted exact IP', async () => {
    await expect(guard.canActivate(makeContext(employee, '203.0.113.10'))).resolves.toBe(true);
  });

  it('allows a request from a whitelisted CIDR range', async () => {
    await expect(guard.canActivate(makeContext(employee, '10.0.0.55'))).resolves.toBe(true);
  });

  it('blocks a request from a non-whitelisted IP', async () => {
    await expect(guard.canActivate(makeContext(employee, '198.51.100.7'))).rejects.toBeInstanceOf(
      ForbiddenException
    );
  });

  it('allows SUPER_ADMIN regardless of IP', async () => {
    const admin = { id: 'a1', role: { code: 'SUPER_ADMIN' }, employee: { companyId: 'c1' } };
    await expect(guard.canActivate(makeContext(admin, '198.51.100.7'))).resolves.toBe(true);
  });

  it('allows unauthenticated/public requests (no user)', async () => {
    await expect(guard.canActivate(makeContext(undefined, '198.51.100.7'))).resolves.toBe(true);
  });

  it('fails closed when the security policy cannot be loaded', async () => {
    adminConfig.getSecurityPolicy.mockRejectedValue(new Error('db down'));
    await expect(guard.canActivate(makeContext(employee, '198.51.100.7'))).rejects.toBeInstanceOf(
      ForbiddenException
    );
  });

  it('does not enforce when whitelisting is disabled', async () => {
    adminConfig.getSecurityPolicy.mockResolvedValue({
      ipWhitelistingEnabled: false,
      ipWhitelist: [],
    });
    await expect(guard.canActivate(makeContext(employee, '198.51.100.7'))).resolves.toBe(true);
  });
});
