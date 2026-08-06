import { BadRequestException } from '@nestjs/common';
import { assertHostnameResolvesSafely, assertSafeOutboundUrl } from './network-security.util';

describe('assertSafeOutboundUrl', () => {
  it('allows a standard https destination', async () => {
    await expect(assertSafeOutboundUrl('https://example.com/path')).resolves.toBe(
      'https://example.com/path'
    );
  });

  it('rejects localhost and private addresses', async () => {
    await expect(assertSafeOutboundUrl('https://127.0.0.1/admin')).rejects.toThrow(
      BadRequestException
    );
    await expect(assertSafeOutboundUrl('https://localhost/admin')).rejects.toThrow(
      BadRequestException
    );
  });

  it('rejects credentialed and plain http urls by default', async () => {
    await expect(assertSafeOutboundUrl('https://user:pass@example.com')).rejects.toThrow(
      BadRequestException
    );
    await expect(assertSafeOutboundUrl('http://example.com')).rejects.toThrow(BadRequestException);
  });

  it('rejects IPv4-mapped IPv6 to cloud metadata (::ffff:169.254.169.254)', async () => {
    await expect(
      assertSafeOutboundUrl('http://[::ffff:169.254.169.254]/latest/meta-data/', {
        allowHttp: true,
      })
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects IPv4-mapped IPv6 to loopback (::ffff:127.0.0.1)', async () => {
    await expect(
      assertSafeOutboundUrl('http://[::ffff:127.0.0.1]/admin', { allowHttp: true })
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects the hex form of IPv4-mapped IPv6 to loopback (::ffff:7f00:1)', async () => {
    await expect(
      assertSafeOutboundUrl('http://[::ffff:7f00:1]/admin', { allowHttp: true })
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects IPv4-mapped IPv6 to an RFC1918 host (::ffff:10.0.0.5)', async () => {
    await expect(
      assertSafeOutboundUrl('http://[::ffff:10.0.0.5]/', { allowHttp: true })
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects the NAT64 well-known prefix (64:ff9b::a.b.c.d)', async () => {
    await expect(
      assertSafeOutboundUrl('http://[64:ff9b::a9fe:a9fe]/', { allowHttp: true })
    ).rejects.toThrow(BadRequestException);
  });

  it('still allows a genuine global-unicast IPv6 literal', async () => {
    await expect(assertSafeOutboundUrl('https://[2606:4700:4700::1111]/')).resolves.toContain(
      '2606:4700:4700::1111'
    );
  });
});

describe('assertHostnameResolvesSafely (connect-time re-validation)', () => {
  it('passes for a public hostname', async () => {
    await expect(assertHostnameResolvesSafely('https://example.com/path')).resolves.toBeUndefined();
  });

  it('rejects a hostname that resolves to a loopback/private literal IP', async () => {
    await expect(assertHostnameResolvesSafely('https://127.0.0.1/admin')).rejects.toThrow(
      BadRequestException
    );
    await expect(assertHostnameResolvesSafely('https://localhost/admin')).rejects.toThrow(
      BadRequestException
    );
  });

  it('still rejects localhost/loopback even when allow-listed (no unconditional bypass)', async () => {
    await expect(
      assertHostnameResolvesSafely('https://localhost/admin', { allowedHosts: ['localhost'] })
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects IPv4-mapped IPv6 metadata/loopback literals', async () => {
    await expect(assertHostnameResolvesSafely('https://[::ffff:169.254.169.254]/')).rejects.toThrow(
      BadRequestException
    );
    await expect(assertHostnameResolvesSafely('https://[::ffff:127.0.0.1]/')).rejects.toThrow(
      BadRequestException
    );
  });
});
