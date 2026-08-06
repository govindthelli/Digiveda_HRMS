import { getRequestIpAddress } from './request-ip.util';

describe('getRequestIpAddress', () => {
  it('returns a normalized Express request ip address', () => {
    expect(
      getRequestIpAddress({ ip: '::ffff:203.0.113.10', socket: { remoteAddress: null } } as any)
    ).toBe('203.0.113.10');
  });

  it('falls back to the socket remote address when request.ip is absent', () => {
    expect(
      getRequestIpAddress({
        ip: undefined,
        socket: { remoteAddress: ' 198.51.100.7 ' },
      } as any)
    ).toBe('198.51.100.7');
  });

  it('returns undefined when no usable address is available', () => {
    expect(getRequestIpAddress({ ip: '', socket: { remoteAddress: '' } } as any)).toBeUndefined();
    expect(getRequestIpAddress(undefined)).toBeUndefined();
  });
});
