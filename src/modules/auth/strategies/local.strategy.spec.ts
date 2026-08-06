import { LocalStrategy } from './local.strategy';

describe('LocalStrategy', () => {
  const authService = {
    validateUser: jest.fn(),
  };

  let strategy: LocalStrategy;

  beforeEach(() => {
    jest.clearAllMocks();
    strategy = new LocalStrategy(authService as any);
  });

  it('configures passport-local to use email and password fields', () => {
    expect((strategy as any)._usernameField).toBe('email');
    expect((strategy as any)._passwordField).toBe('password');
  });

  it('delegates validate to authService.validateUser using trusted request IP', async () => {
    authService.validateUser.mockResolvedValue({
      id: 'user-1',
      email: 'user@example.com',
    });

    const req = {
      body: { mfaCode: '123456', companyCode: 'ACME' },
      headers: { 'x-forwarded-for': '203.0.113.15, 10.0.0.1' },
      ip: '198.51.100.20',
    };
    const result = await strategy.validate(req as any, 'user@example.com', 'Password@123');

    expect(authService.validateUser).toHaveBeenCalledWith('user@example.com', 'Password@123', {
      mfaCode: '123456',
      ipAddress: '198.51.100.20',
      companyCode: 'ACME',
    });
    expect(result).toEqual({
      id: 'user-1',
      email: 'user@example.com',
    });
  });
});
