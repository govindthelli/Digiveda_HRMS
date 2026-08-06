import {
  decodeBase32,
  encodeBase32,
  generateTotp,
  generateRecoveryCodes,
  normalizeRecoveryCode,
  verifyTotp,
  verifyTotpWithStep,
} from './totp.util';

// RFC 6238 Appendix B reference secret "12345678901234567890" (ASCII).
const RFC_SECRET_BASE32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

describe('totp.util', () => {
  it('round-trips base32 encode/decode', () => {
    const original = Buffer.from('12345678901234567890');
    expect(decodeBase32(encodeBase32(original)).equals(original)).toBe(true);
    expect(decodeBase32(RFC_SECRET_BASE32).toString()).toBe('12345678901234567890');
  });

  it('matches the RFC 6238 SHA-1 test vector at T=59 (6-digit)', () => {
    // RFC 6238 lists 94287082 (8-digit) at T=59; the 6-digit truncation is 287082.
    expect(generateTotp(RFC_SECRET_BASE32, 59, 30, 6)).toBe('287082');
    expect(generateTotp(RFC_SECRET_BASE32, 1111111109, 30, 6)).toBe('081804');
  });

  it('verifies a current code and rejects an invalid one', () => {
    expect(verifyTotp(RFC_SECRET_BASE32, '287082', 0, 59)).toBe(true);
    expect(verifyTotp(RFC_SECRET_BASE32, '000000', 0, 59)).toBe(false);
    expect(verifyTotp(RFC_SECRET_BASE32, 'abc', 0, 59)).toBe(false);
  });

  it('tolerates +/- one time step for clock drift', () => {
    // 287082 is valid at T=59 (step 1); with window=1 it is accepted one step later too.
    expect(verifyTotp(RFC_SECRET_BASE32, '287082', 1, 59 + 30)).toBe(true);
    expect(verifyTotp(RFC_SECRET_BASE32, '287082', 0, 59 + 60)).toBe(false);
  });

  it('returns the matched time-step for replay protection', () => {
    // T=59, period=30 => step floor(59/30) = 1.
    expect(verifyTotpWithStep(RFC_SECRET_BASE32, '287082', 0, 59)).toEqual({
      valid: true,
      step: 1,
    });
    // Same code one step later (window=1) still matches at step 1 (not 2).
    expect(verifyTotpWithStep(RFC_SECRET_BASE32, '287082', 1, 59 + 30).step).toBe(1);
    // Invalid code => no step, so a replay check cannot advance the high-water mark.
    expect(verifyTotpWithStep(RFC_SECRET_BASE32, '000000', 1, 59)).toEqual({
      valid: false,
      step: null,
    });
  });

  it('generates normalized single-use recovery codes', () => {
    const codes = generateRecoveryCodes(10);
    expect(codes).toHaveLength(10);
    codes.forEach(code => expect(code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/));
    expect(normalizeRecoveryCode('3f9a-2kd7')).toBe('3F9A2KD7');
  });
});
