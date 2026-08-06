import module25Defaults from '../../modules/admin-config/module25-defaults.json';

/**
 * Company master data (option lists behind every picker: country, state, city, language,
 * blood group, nationality, …), resolved from `company.settings.module25
 * .configurationManagement.masterData` with the shipped defaults filled in.
 *
 * Shared so that every reader resolves the SAME lists. The public branding endpoint used to
 * return the raw stored blob instead — which is `{}` for any company that never opened Admin
 * Config — so the pickers the web app feeds from it (blood group, nationality) silently
 * rendered as free-text boxes with no options.
 */
export type MasterData = {
  countries: string[];
  states: string[];
  cities: string[];
  currencies: string[];
  languages: string[];
  timezones: string[];
  bloodGroups: string[];
  religions: string[];
  nationalities: string[];
  customDropdowns: Record<string, string[]>;
};

export const MASTER_DATA_DEFAULTS = module25Defaults.masterData as Omit<
  MasterData,
  'customDropdowns'
> & { customDropdowns: Record<string, string[]> };

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/**
 * Trim/dedupe a stored list. A non-array (never configured) falls back to the shipped default;
 * an explicitly emptied array stays empty, so an operator can genuinely clear a list.
 */
export const sanitizeMasterDataList = (value: unknown, fallback: string[] = []): string[] => {
  if (!Array.isArray(value)) {
    return [...fallback];
  }
  return Array.from(
    new Set(
      value.map(entry => (typeof entry === 'string' ? entry.trim() : '')).filter(entry => entry)
    )
  );
};

export const normalizeCustomDropdowns = (rawValue: unknown): Record<string, string[]> =>
  Object.entries(asRecord(rawValue)).reduce<Record<string, string[]>>((acc, [key, value]) => {
    const normalizedKey = key.trim().toLowerCase();
    if (normalizedKey) {
      acc[normalizedKey] = sanitizeMasterDataList(value);
    }
    return acc;
  }, {});

/** Resolve stored master data (may be `{}`/undefined) against the shipped defaults. */
export const resolveMasterData = (rawMasterData: unknown): MasterData => {
  const raw = asRecord(rawMasterData);
  return {
    countries: sanitizeMasterDataList(raw.countries, MASTER_DATA_DEFAULTS.countries),
    states: sanitizeMasterDataList(raw.states, MASTER_DATA_DEFAULTS.states),
    cities: sanitizeMasterDataList(raw.cities, MASTER_DATA_DEFAULTS.cities),
    currencies: sanitizeMasterDataList(raw.currencies, MASTER_DATA_DEFAULTS.currencies),
    languages: sanitizeMasterDataList(raw.languages, MASTER_DATA_DEFAULTS.languages),
    timezones: sanitizeMasterDataList(raw.timezones, MASTER_DATA_DEFAULTS.timezones),
    bloodGroups: sanitizeMasterDataList(raw.bloodGroups, MASTER_DATA_DEFAULTS.bloodGroups),
    religions: sanitizeMasterDataList(raw.religions, MASTER_DATA_DEFAULTS.religions),
    nationalities: sanitizeMasterDataList(raw.nationalities, MASTER_DATA_DEFAULTS.nationalities),
    customDropdowns: normalizeCustomDropdowns(raw.customDropdowns),
  };
};
