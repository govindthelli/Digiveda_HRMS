import { BadRequestException } from '@nestjs/common';
import { DataVerificationStatus, EmployeeVerificationType } from '@prisma/client';
import { assertSafeOutboundUrl } from '../../common/utils/network-security.util';
import { IdentityVerificationService } from './identity-verification.service';

jest.mock('../../common/utils/network-security.util', () => ({
  assertSafeOutboundUrl: jest.fn(async (url: string) => url),
}));

describe('IdentityVerificationService', () => {
  let service: IdentityVerificationService;
  let configValues: Record<string, string>;
  let fetchMock: jest.Mock;
  const assertSafeOutboundUrlMock = assertSafeOutboundUrl as jest.MockedFunction<
    typeof assertSafeOutboundUrl
  >;

  beforeEach(() => {
    configValues = {};
    fetchMock = jest.fn();
    global.fetch = fetchMock as any;

    service = new IdentityVerificationService({
      get: jest.fn((key: string) => configValues[key]),
    } as any);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('returns null when the configured provider is disabled', async () => {
    await expect(
      service.verify(EmployeeVerificationType.PAN_VERIFICATION, {
        pan: 'ABCDE1234F',
      })
    ).resolves.toBeNull();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('normalizes a successful HTTP provider response', async () => {
    configValues = {
      VERIFICATION_PAN_PROVIDER: 'HTTP',
      VERIFICATION_PAN_HTTP_URL: 'https://verification.example/pan',
      VERIFICATION_PAN_HTTP_METHOD: 'PATCH',
      VERIFICATION_PAN_HTTP_TIMEOUT_MS: '7500',
      VERIFICATION_PAN_HTTP_HEADERS: JSON.stringify({
        Authorization: 'Bearer token-123',
      }),
    };
    fetchMock.mockResolvedValue({
      ok: true,
      headers: { get: jest.fn(() => 'application/json') },
      json: jest.fn().mockResolvedValue({
        status: 'SUCCESS',
        score: '0.98',
        txnId: 'txn-1',
      }),
    });

    const result = await service.verify(EmployeeVerificationType.PAN_VERIFICATION, {
      pan: 'ABCDE1234F',
    });

    expect(assertSafeOutboundUrlMock).toHaveBeenCalledWith('https://verification.example/pan');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://verification.example/pan',
      expect.objectContaining({
        method: 'PATCH',
        headers: expect.objectContaining({
          Authorization: 'Bearer token-123',
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({ pan: 'ABCDE1234F' }),
      })
    );
    expect(result).toEqual({
      status: DataVerificationStatus.VERIFIED,
      score: 0.98,
      referenceId: 'txn-1',
      provider: 'PAN_HTTP_PROVIDER',
      details: {
        status: 'SUCCESS',
        score: '0.98',
        txnId: 'txn-1',
      },
    });
  });

  it('auto-enables the provider when only the HTTP URL is configured (AUTO mode)', async () => {
    configValues = {
      // No VERIFICATION_AADHAR_PROVIDER set -> defaults to AUTO
      VERIFICATION_AADHAR_HTTP_URL: 'https://verification.example/aadhaar',
    };
    fetchMock.mockResolvedValue({
      ok: true,
      headers: { get: jest.fn(() => 'application/json') },
      json: jest.fn().mockResolvedValue({ isVerified: true, reference: 'ref-9' }),
    });

    const result = await service.verify(EmployeeVerificationType.AADHAR_UIDAI, {
      aadhaar: '123412341234',
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://verification.example/aadhaar',
      expect.objectContaining({ method: 'POST' })
    );
    expect(result).toMatchObject({
      status: DataVerificationStatus.VERIFIED,
      referenceId: 'ref-9',
      provider: 'AADHAR_HTTP_PROVIDER',
    });
  });

  it('stays disabled in AUTO mode when no URL is configured', async () => {
    configValues = {
      // AUTO (default) + no URL -> disabled
      VERIFICATION_BANK_HTTP_URL: '',
    };

    await expect(
      service.verify(EmployeeVerificationType.BANK_ACCOUNT, { accountNumber: '1' })
    ).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('respects an explicit DISABLED override even when a URL is present', async () => {
    configValues = {
      VERIFICATION_PAN_PROVIDER: 'DISABLED',
      VERIFICATION_PAN_HTTP_URL: 'https://verification.example/pan',
    };

    await expect(
      service.verify(EmployeeVerificationType.PAN_VERIFICATION, { pan: 'ABCDE1234F' })
    ).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects invalid provider header configuration before making the call', async () => {
    configValues = {
      VERIFICATION_BANK_PROVIDER: 'HTTP',
      VERIFICATION_BANK_HTTP_URL: 'https://verification.example/bank',
      VERIFICATION_BANK_HTTP_HEADERS: '{invalid-json',
    };

    await expect(
      service.verify(EmployeeVerificationType.BANK_ACCOUNT, {
        accountNumber: '1234567890',
      })
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
