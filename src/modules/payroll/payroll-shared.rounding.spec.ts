import { PayrollSharedService } from './payroll-shared.service';

/**
 * Focused unit tests for the payroll money rounding contract (finding F110).
 *
 * `roundCurrency` is the single rounding primitive used pervasively across
 * computePayroll and the F&F settlement math. These tests pin the documented
 * contract: round to 2 decimal places, half-away-from-zero, with binary
 * floating-point representation error corrected, and non-finite inputs collapsed
 * to 0.
 */
class RoundingHarness extends PayrollSharedService {
  constructor() {
    // roundCurrency is a pure numeric helper and does not touch any injected
    // dependency, so the abstract base can be exercised with stub deps.
    super(
      undefined as never,
      undefined as never,
      undefined as never,
      undefined as never,
      undefined as never,
      undefined as never,
      undefined as never
    );
  }

  round(amount: number): number {
    return this.roundCurrency(amount);
  }
}

describe('PayrollSharedService rounding contract (roundCurrency)', () => {
  let harness: RoundingHarness;

  beforeEach(() => {
    harness = new RoundingHarness();
  });

  it('rounds to two decimal places', () => {
    expect(harness.round(1.234)).toBe(1.23);
    expect(harness.round(1.235)).toBe(1.24);
    expect(harness.round(99.999)).toBe(100);
    expect(harness.round(0)).toBe(0);
  });

  it('rounds half away from zero even when binary float error hides the boundary', () => {
    // 1.005 * 100 === 100.49999999999999 in IEEE-754, so naive Math.round floors
    // it to 100 -> 1.00. The contract must yield 1.01.
    expect(harness.round(1.005)).toBe(1.01);
    expect(harness.round(2.675)).toBe(2.68);
    expect(harness.round(0.615)).toBe(0.62);
  });

  it('rounds negative amounts away from zero and normalises -0', () => {
    expect(harness.round(-1.005)).toBe(-1.01);
    expect(harness.round(-1.234)).toBe(-1.23);
    // -0 must serialise as 0, not "-0".
    expect(Object.is(harness.round(-0.0001), 0)).toBe(true);
  });

  it('collapses non-finite inputs to 0 so one bad component cannot poison totals', () => {
    expect(harness.round(Number.NaN)).toBe(0);
    expect(harness.round(Number.POSITIVE_INFINITY)).toBe(0);
    expect(harness.round(Number.NEGATIVE_INFINITY)).toBe(0);
  });
});
