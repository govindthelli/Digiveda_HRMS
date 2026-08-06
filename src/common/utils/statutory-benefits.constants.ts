/**
 * Statutory benefit constants for India.
 *
 * Single source of truth so payroll (full-and-final, statutory liability reports)
 * and the benefits module (gratuity projection) all apply the same legal limits.
 */

/**
 * Maximum tax-free / statutory gratuity payable under the Payment of Gratuity Act, 1972
 * (raised to ₹20,00,000 with effect from 29-Mar-2018). The gratuity amount payable is
 * capped at this ceiling regardless of salary or tenure.
 */
export const STATUTORY_GRATUITY_CAP = 2_000_000;

/**
 * Gratuity accrual formula factor: 15 days' wages for every completed year of service,
 * computed on a 26-working-day month i.e. (15 / 26) * lastDrawnWages * completedYears.
 */
export const GRATUITY_DAYS_FACTOR = 15 / 26;
