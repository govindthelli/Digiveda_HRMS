import {
  buildEmployeeContactContainsClauses,
  buildEmployeeContactExactClauses,
  buildEmployeeContactSearchIndex,
  buildEmployeeContactSearchQueryTokens,
  matchesAnyEmployeeContactSearch,
  normalizeContactSearchValue,
} from './employee-contact-search.util';

describe('employee-contact-search.util', () => {
  const originalEncryptionKey = process.env.ENCRYPTION_KEY;
  const originalEncryptionSalt = process.env.ENCRYPTION_SALT;
  const originalContactSearchKey = process.env.CONTACT_SEARCH_KEY;

  beforeEach(() => {
    process.env.CONTACT_SEARCH_KEY = 'contact-search-key-32-characters-minimum';
    process.env.ENCRYPTION_KEY = 'encryption-key-32-characters-minimum';
    process.env.ENCRYPTION_SALT = 'search-salt-min16';
  });

  afterEach(() => {
    process.env.ENCRYPTION_KEY = originalEncryptionKey;
    process.env.ENCRYPTION_SALT = originalEncryptionSalt;
    process.env.CONTACT_SEARCH_KEY = originalContactSearchKey;
  });

  it('normalizes email and phone values consistently', () => {
    expect(normalizeContactSearchValue(' User@Example.com ', 'email')).toBe('user@example.com');
    expect(normalizeContactSearchValue(' +91 99887-76655 ', 'phone')).toBe('919988776655');
  });

  it('builds employee contact search index fields', () => {
    const index = buildEmployeeContactSearchIndex({
      workEmail: 'user@example.com',
      mobileWork: '+91 9988776655',
      personalEmail: null,
    });

    expect(index.workEmailSearchHash).toEqual(expect.any(String));
    expect(index.workEmailSearchTokens).toEqual(expect.any(Array));
    expect(index.mobileWorkSearchHash).toEqual(expect.any(String));
    expect(index.mobileWorkSearchTokens).toEqual(expect.any(Array));
    expect(index.personalEmailSearchHash).toBeNull();
    expect(index.personalEmailSearchTokens).toEqual([]);
  });

  it('builds contains and exact clauses for employee contact queries', () => {
    expect(buildEmployeeContactContainsClauses('example.com', ['workEmail'])).toEqual([
      expect.objectContaining({
        workEmailSearchTokens: {
          hasEvery: buildEmployeeContactSearchQueryTokens('example.com', 'email'),
        },
      }),
    ]);

    expect(buildEmployeeContactExactClauses('user@example.com', ['workEmail'])).toEqual([
      expect.objectContaining({
        workEmailSearchHash: expect.any(String),
      }),
    ]);
  });

  it('matches contact searches against normalized decrypted values', () => {
    expect(
      matchesAnyEmployeeContactSearch(
        {
          workEmail: 'user@example.com',
          personalEmail: null,
          mobileWork: '+91 9988776655',
          mobilePersonal: null,
        },
        '998877',
        ['mobileWork']
      )
    ).toBe(true);

    expect(
      matchesAnyEmployeeContactSearch(
        {
          workEmail: 'user@example.com',
          personalEmail: null,
          mobileWork: '+91 9988776655',
          mobilePersonal: null,
        },
        'admin@example.com',
        ['workEmail']
      )
    ).toBe(false);
  });
});
