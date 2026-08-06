import {
  DEFAULT_APP_LOCALE,
  formatLocaleCurrency,
  formatLocaleDate,
  formatLocaleNumber,
  normalizeLocaleCode,
  normalizeOptionalCurrencyCode,
  normalizeOptionalLocaleCode,
  resolveCompanyLocale,
} from './locale.util';

describe('locale.util', () => {
  it('normalizes locale aliases and separators', () => {
    expect(normalizeOptionalLocaleCode('en')).toBe('en-US');
    expect(normalizeOptionalLocaleCode('hi')).toBe('hi-IN');
    expect(normalizeOptionalLocaleCode('en_IN')).toBe('en-IN');
    expect(normalizeOptionalLocaleCode('')).toBeNull();
    expect(normalizeLocaleCode(undefined)).toBe(DEFAULT_APP_LOCALE);
  });

  it('formats dates and numbers with a normalized locale', () => {
    expect(formatLocaleDate('2026-03-15T00:00:00.000Z', 'en')).toContain('2026');
    expect(formatLocaleNumber(123456.78, 'en', { maximumFractionDigits: 0 })).toBe('123,457');
  });

  it('normalizes optional currency codes and formats currency only when supported', () => {
    expect(normalizeOptionalCurrencyCode('usd')).toBe('USD');
    expect(normalizeOptionalCurrencyCode('')).toBeNull();
    expect(normalizeOptionalCurrencyCode('INVALID')).toBeNull();
    expect(formatLocaleCurrency(1234, 'en-US', 'USD', { maximumFractionDigits: 0 })).toContain('$');
    expect(formatLocaleCurrency(1234, 'en-US', null, { maximumFractionDigits: 0 })).toBe('1,234');
  });

  it('resolves locale from request, company language, or company lookup', async () => {
    const prisma = {
      company: {
        findUnique: jest.fn().mockResolvedValue({ language: 'hi' }),
      },
    } as any;

    await expect(
      resolveCompanyLocale(prisma, { requestedLocale: 'fr-FR', companyId: 'company-1' })
    ).resolves.toBe('fr-FR');
    await expect(
      resolveCompanyLocale(prisma, { companyLanguage: 'en', companyId: 'company-1' })
    ).resolves.toBe('en-US');
    await expect(resolveCompanyLocale(prisma, { companyId: 'company-1' })).resolves.toBe('hi-IN');
    expect(prisma.company.findUnique).toHaveBeenCalledTimes(1);
  });
});
