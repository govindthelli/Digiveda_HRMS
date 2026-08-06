import type { Prisma } from '@prisma/client';
import * as crypto from 'crypto';

const CONTACT_SEARCH_INFO = 'hrms-employee-contact-search';
// Only emit n-grams of length exactly MIN_GRAM_LENGTH..MAX_GRAM_LENGTH. 1- and 2-grams
// are intentionally NOT indexed: their keyspace is tiny (10 / 100 for phone digits,
// ~38 / ~1400 for lowercased email chars), so a single deterministic HMAC key would let
// anyone with read access to the *SearchTokens columns precompute every short gram and
// reassemble the underlying email/phone, defeating column encryption. Substring search
// below MIN_GRAM_LENGTH characters is unsupported by design; exact lookups still work via
// the full-value *SearchHash column.
const MIN_GRAM_LENGTH = 3;
const MAX_GRAM_LENGTH = 3;

export type EmployeeSearchableContactField =
  | 'workEmail'
  | 'personalEmail'
  | 'mobileWork'
  | 'mobilePersonal';

export type EmployeeSearchableContactFieldConfig = {
  field: EmployeeSearchableContactField;
  hashField: `${EmployeeSearchableContactField}SearchHash`;
  tokensField: `${EmployeeSearchableContactField}SearchTokens`;
  kind: 'email' | 'phone';
};

export const EMPLOYEE_SEARCHABLE_CONTACT_FIELDS: readonly EmployeeSearchableContactFieldConfig[] = [
  {
    field: 'workEmail',
    hashField: 'workEmailSearchHash',
    tokensField: 'workEmailSearchTokens',
    kind: 'email',
  },
  {
    field: 'personalEmail',
    hashField: 'personalEmailSearchHash',
    tokensField: 'personalEmailSearchTokens',
    kind: 'email',
  },
  {
    field: 'mobileWork',
    hashField: 'mobileWorkSearchHash',
    tokensField: 'mobileWorkSearchTokens',
    kind: 'phone',
  },
  {
    field: 'mobilePersonal',
    hashField: 'mobilePersonalSearchHash',
    tokensField: 'mobilePersonalSearchTokens',
    kind: 'phone',
  },
] as const;

export function buildEmployeeContactSearchIndex(data: Record<string, unknown>) {
  const updates: Record<string, string | string[] | null> = {};

  for (const config of EMPLOYEE_SEARCHABLE_CONTACT_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(data, config.field)) {
      continue;
    }

    const normalized = normalizeContactSearchValue(data[config.field], config.kind);
    if (!normalized) {
      updates[config.hashField] = null;
      updates[config.tokensField] = [];
      continue;
    }

    updates[config.hashField] = computeEmployeeContactSearchHash(normalized);
    updates[config.tokensField] = buildEmployeeContactSearchTokens(normalized);
  }

  return updates;
}

export function buildEmployeeContactContainsClauses(
  query: string,
  fields: readonly EmployeeSearchableContactField[] = EMPLOYEE_SEARCHABLE_CONTACT_FIELDS.map(
    config => config.field
  )
): Prisma.EmployeeWhereInput[] {
  return EMPLOYEE_SEARCHABLE_CONTACT_FIELDS.filter(config => fields.includes(config.field))
    .map(config => {
      const tokens = buildEmployeeContactSearchQueryTokens(query, config.kind);
      if (tokens.length === 0) {
        return null;
      }

      return {
        [config.tokensField]: {
          hasEvery: tokens,
        },
      } as Prisma.EmployeeWhereInput;
    })
    .filter(Boolean) as Prisma.EmployeeWhereInput[];
}

export function buildEmployeeContactExactClauses(
  query: string,
  fields: readonly EmployeeSearchableContactField[]
): Prisma.EmployeeWhereInput[] {
  return EMPLOYEE_SEARCHABLE_CONTACT_FIELDS.filter(config => fields.includes(config.field))
    .map(config => {
      const normalized = normalizeContactSearchValue(query, config.kind);
      if (!normalized) {
        return null;
      }

      return {
        [config.hashField]: computeEmployeeContactSearchHash(normalized),
      } as Prisma.EmployeeWhereInput;
    })
    .filter(Boolean) as Prisma.EmployeeWhereInput[];
}

export function buildEmployeeContactSearchTokens(value: string) {
  const normalized = value.trim();
  if (!normalized) {
    return [];
  }

  const tokens = new Set<string>();
  for (
    let gramLength = MIN_GRAM_LENGTH;
    gramLength <= Math.min(MAX_GRAM_LENGTH, normalized.length);
    gramLength += 1
  ) {
    for (let index = 0; index <= normalized.length - gramLength; index += 1) {
      tokens.add(computeEmployeeContactSearchHash(normalized.slice(index, index + gramLength)));
    }
  }

  return [...tokens].sort();
}

export function buildEmployeeContactSearchQueryTokens(value: string, kind: 'email' | 'phone') {
  const normalized = normalizeContactSearchValue(value, kind);
  if (!normalized) {
    return [];
  }

  // Queries shorter than the minimum indexed gram length cannot be served by the
  // token index (those short grams are deliberately not stored — see MIN_GRAM_LENGTH).
  // Returning [] drops this field from the contains-OR rather than emitting a token that
  // can never match.
  if (normalized.length < MIN_GRAM_LENGTH) {
    return [];
  }

  if (normalized.length <= MAX_GRAM_LENGTH) {
    return [computeEmployeeContactSearchHash(normalized)];
  }

  const tokens = new Set<string>();
  for (let index = 0; index <= normalized.length - MAX_GRAM_LENGTH; index += 1) {
    tokens.add(computeEmployeeContactSearchHash(normalized.slice(index, index + MAX_GRAM_LENGTH)));
  }
  return [...tokens].sort();
}

export function normalizeContactSearchValue(
  value: unknown,
  kind: 'email' | 'phone'
): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  if (kind === 'email') {
    return trimmed.toLowerCase();
  }

  const digitsOnly = trimmed.replace(/\D+/g, '');
  return digitsOnly || null;
}

export function matchesEmployeeContactSearch(
  value: unknown,
  query: string,
  kind: 'email' | 'phone'
) {
  const normalizedValue = normalizeContactSearchValue(value, kind);
  const normalizedQuery = normalizeContactSearchValue(query, kind);
  if (!normalizedValue || !normalizedQuery) {
    return false;
  }
  return normalizedValue.includes(normalizedQuery);
}

export function matchesAnyEmployeeContactSearch(
  record: Record<string, unknown>,
  query: string,
  fields: readonly EmployeeSearchableContactField[] = EMPLOYEE_SEARCHABLE_CONTACT_FIELDS.map(
    config => config.field
  )
) {
  return EMPLOYEE_SEARCHABLE_CONTACT_FIELDS.filter(config => fields.includes(config.field)).some(
    config => matchesEmployeeContactSearch(record[config.field], query, config.kind)
  );
}

export function computeEmployeeContactSearchHash(value: string) {
  return crypto.createHmac('sha256', getEmployeeContactSearchKey()).update(value).digest('hex');
}

let cachedEmployeeContactSearchKey: Buffer | null = null;

function getEmployeeContactSearchKey() {
  if (cachedEmployeeContactSearchKey) {
    return cachedEmployeeContactSearchKey;
  }

  const explicitKey = process.env.CONTACT_SEARCH_KEY?.trim();
  if (explicitKey) {
    if (explicitKey.length < 32) {
      throw new Error('FATAL: CONTACT_SEARCH_KEY must be at least 32 characters when configured');
    }
    cachedEmployeeContactSearchKey = Buffer.from(explicitKey, 'utf8');
    return cachedEmployeeContactSearchKey;
  }

  const encryptionKey = process.env.ENCRYPTION_KEY?.trim();
  const encryptionSalt = process.env.ENCRYPTION_SALT?.trim();
  if (
    !encryptionKey ||
    encryptionKey.length < 32 ||
    !encryptionSalt ||
    encryptionSalt.length < 16
  ) {
    throw new Error(
      'FATAL: CONTACT_SEARCH_KEY must be configured, or ENCRYPTION_KEY/ENCRYPTION_SALT must be available, to build employee contact search indexes'
    );
  }

  cachedEmployeeContactSearchKey = Buffer.from(
    crypto.hkdfSync(
      'sha256',
      Buffer.from(encryptionKey, 'utf8'),
      Buffer.from(encryptionSalt, 'utf8'),
      Buffer.from(CONTACT_SEARCH_INFO, 'utf8'),
      32
    )
  );
  return cachedEmployeeContactSearchKey;
}
