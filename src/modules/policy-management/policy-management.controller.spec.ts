import { PolicyManagementController } from './policy-management.controller';

describe('PolicyManagementController', () => {
  let controller: PolicyManagementController;
  let service: { acknowledgePolicy: jest.Mock };

  const user: any = {
    id: 'user-1',
    companyId: 'company-1',
    role: { code: 'EMPLOYEE' },
    employee: { id: 'emp-1', companyId: 'company-1' },
  };

  beforeEach(() => {
    service = { acknowledgePolicy: jest.fn().mockResolvedValue({ id: 'ack-1' }) };
    controller = new PolicyManagementController(service as any);
  });

  it('captures the request IP + user-agent for the acknowledgement audit trail', async () => {
    const request: any = {
      ip: '203.0.113.9',
      headers: { 'user-agent': 'Mozilla/5.0 (TestAgent)' },
      socket: {},
    };

    await controller.acknowledge('policy-1', {} as any, user, request);

    expect(service.acknowledgePolicy).toHaveBeenCalledWith(
      'policy-1',
      'emp-1',
      expect.objectContaining({
        ipAddress: '203.0.113.9',
        userAgent: 'Mozilla/5.0 (TestAgent)',
      }),
      expect.anything()
    );
  });

  it('prefers the request-derived client IP over a spoofed body value', async () => {
    const request: any = {
      ip: '198.51.100.7',
      headers: { 'user-agent': 'curl/8' },
      socket: { remoteAddress: '10.0.0.1' },
    };

    await controller.acknowledge('policy-1', { ipAddress: 'spoofed' } as any, user, request);

    const [, , ackArg] = service.acknowledgePolicy.mock.calls[0];
    expect(ackArg.ipAddress).toBe('198.51.100.7');
    expect(ackArg.userAgent).toBe('curl/8');
  });
});
