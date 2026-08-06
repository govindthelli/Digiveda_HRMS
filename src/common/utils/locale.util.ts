import type { PrismaService } from '../prisma/prisma.service';

export const DEFAULT_APP_LOCALE = 'en-US';

const LOCALE_ALIASES: Record<string, string> = {
  en: 'en-US',
  hi: 'hi-IN',
};

const hasLocaleSupport = (candidate: string) =>
  Intl.DateTimeFormat.supportedLocalesOf([candidate]).length > 0 ||
  Intl.NumberFormat.supportedLocalesOf([candidate]).length > 0;

export const normalizeOptionalLocaleCode = (value?: string | null): string | null => {
  const raw = String(value ?? '')
    .trim()
    .replace(/_/g, '-');

  if (!raw) {
    return null;
  }

  const aliased = LOCALE_ALIASES[raw.toLowerCase()] ?? raw;

  try {
    const canonical = new Intl.Locale(aliased).toString();
    return hasLocaleSupport(canonical) ? canonical : null;
  } catch {
    return null;
  }
};

export const normalizeLocaleCode = (value?: string | null, fallback = DEFAULT_APP_LOCALE): string =>
  normalizeOptionalLocaleCode(value) ?? fallback;

export const normalizeOptionalCurrencyCode = (value?: string | null): string | null => {
  const raw = String(value ?? '')
    .trim()
    .toUpperCase();

  if (!/^[A-Z]{3}$/.test(raw)) {
    return null;
  }

  try {
    new Intl.NumberFormat(DEFAULT_APP_LOCALE, {
      style: 'currency',
      currency: raw,
    });
    return raw;
  } catch {
    return null;
  }
};

export const resolveCompanyLocale = async (
  prisma: PrismaService,
  options: {
    requestedLocale?: string | null;
    companyId?: string | null;
    companyLanguage?: string | null;
    fallbackLocale?: string;
  } = {}
): Promise<string> => {
  const fallbackLocale = normalizeLocaleCode(options.fallbackLocale, DEFAULT_APP_LOCALE);
  const requestedLocale = normalizeOptionalLocaleCode(options.requestedLocale);
  if (requestedLocale) {
    return requestedLocale;
  }

  const companyLanguage = normalizeOptionalLocaleCode(options.companyLanguage);
  if (companyLanguage) {
    return companyLanguage;
  }

  if (!options.companyId) {
    return fallbackLocale;
  }

  const company = await prisma.company.findUnique({
    where: { id: options.companyId },
    select: { language: true },
  });

  return normalizeLocaleCode(company?.language, fallbackLocale);
};

export const resolveCompanyDefaultCurrency = async (
  prisma: PrismaService,
  companyId?: string | null
): Promise<string | null> => {
  const normalizedCompanyId = String(companyId ?? '').trim();
  if (!normalizedCompanyId) {
    return null;
  }

  const company = await prisma.company.findUnique({
    where: { id: normalizedCompanyId },
    select: { currency: true },
  });

  return normalizeOptionalCurrencyCode(company?.currency);
};

export const formatLocaleDate = (
  input: string | number | Date,
  locale?: string | null,
  options: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'long', year: 'numeric' },
  fallbackLocale = DEFAULT_APP_LOCALE
): string => {
  const normalizedLocale = normalizeLocaleCode(locale, fallbackLocale);
  return new Intl.DateTimeFormat(normalizedLocale, options).format(new Date(input));
};

export const formatLocaleNumber = (
  value: number,
  locale?: string | null,
  options?: Intl.NumberFormatOptions,
  fallbackLocale = DEFAULT_APP_LOCALE
): string => {
  const normalizedLocale = normalizeLocaleCode(locale, fallbackLocale);
  return new Intl.NumberFormat(normalizedLocale, options).format(value);
};

export const formatLocaleCurrency = (
  value: number,
  locale?: string | null,
  currency?: string | null,
  options?: Intl.NumberFormatOptions,
  fallbackLocale = DEFAULT_APP_LOCALE
): string => {
  const normalizedLocale = normalizeLocaleCode(locale, fallbackLocale);
  const normalizedCurrency = normalizeOptionalCurrencyCode(currency);

  if (!normalizedCurrency) {
    return formatLocaleNumber(value, normalizedLocale, options, fallbackLocale);
  }

  return new Intl.NumberFormat(normalizedLocale, {
    ...options,
    style: 'currency',
    currency: normalizedCurrency,
  }).format(value);
};
