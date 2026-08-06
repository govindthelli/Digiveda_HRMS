import { RealtimeService } from './realtime.service';

describe('RealtimeService', () => {
  function buildService(enabled = true) {
    const configService = {
      get: jest.fn((key: string) => {
        if (key === 'REALTIME_ENABLED') {
          return enabled ? 'true' : 'false';
        }
        return undefined;
      }),
    };
    const service = new RealtimeService(configService as any);

    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    const server = { to } as any;
    service.setServer(server);

    return { service, server, to, emit };
  }

  it('blocks direct emits to a target user in a different company (cross-tenant IDOR)', () => {
    const { service, to, emit } = buildService();

    // Victim belongs to company-B.
    service.trackConnection('victim', 'socket-victim', 'company-B');

    // Attacker (company-A) attempts to push a forged event to the victim.
    service.emitToUser('victim', 'notifications:new', { spoofed: true }, 'company-A');

    expect(to).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  it('allows direct emits to a same-company target', () => {
    const { service, to, emit } = buildService();

    service.trackConnection('peer', 'socket-peer', 'company-A');
    service.emitToUser('peer', 'notifications:new', { ok: true }, 'company-A');

    expect(to).toHaveBeenCalledWith('user:peer');
    expect(emit).toHaveBeenCalledWith('notifications:new', { ok: true });
  });

  it('drops company-scoped emits to unknown/offline targets (company cannot be verified)', () => {
    const { service, to } = buildService();

    service.emitToUser('ghost', 'notifications:new', { ok: true }, 'company-A');

    expect(to).not.toHaveBeenCalled();
  });

  it('does not restrict trusted server-side emits that omit senderCompanyId', () => {
    const { service, to, emit } = buildService();

    // No senderCompanyId provided => trusted internal caller, always delivered.
    service.emitToUser('anyone', 'notifications:new', { ok: true });

    expect(to).toHaveBeenCalledWith('user:anyone');
    expect(emit).toHaveBeenCalledWith('notifications:new', { ok: true });
  });

  it('treats null sender company as matching only null-company targets', () => {
    const { service } = buildService();

    service.trackConnection('superadmin', 'socket-sa', null);
    expect(service.isSameCompanyTarget('superadmin', null)).toBe(true);
    expect(service.isSameCompanyTarget('superadmin', 'company-A')).toBe(false);
  });

  it('clears company tracking when a user fully disconnects', () => {
    const { service } = buildService();

    service.trackConnection('user-1', 'socket-1', 'company-A');
    expect(service.isSameCompanyTarget('user-1', 'company-A')).toBe(true);

    service.trackDisconnection('socket-1', 'company-A');
    // After full disconnect the target company can no longer be verified.
    expect(service.isSameCompanyTarget('user-1', 'company-A')).toBe(false);
  });
});
