import { StorageProvider } from '../interfaces/file-upload.interface';

const LOCATOR_HOST = 'asset';

export function serializeStorageProviderLocator(
  provider: StorageProvider,
  values: Record<string, string | number | boolean | null | undefined>
): string {
  const url = new URL(`${provider}://${LOCATOR_HOST}`);

  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null) {
      continue;
    }

    const normalized = String(value).trim();
    if (!normalized) {
      continue;
    }

    url.searchParams.set(key, normalized);
  }

  return url.toString();
}

export function parseStorageProviderLocator(
  value?: string | null
): { provider: StorageProvider; searchParams: URLSearchParams } | null {
  const raw = String(value || '').trim();
  if (!raw || !raw.includes('://')) {
    return null;
  }

  try {
    const parsed = new URL(raw);
    const protocol = parsed.protocol.replace(/:$/, '').toLowerCase();
    if (!Object.values(StorageProvider).includes(protocol as StorageProvider)) {
      return null;
    }

    return {
      provider: protocol as StorageProvider,
      searchParams: parsed.searchParams,
    };
  } catch {
    return null;
  }
}

export function getStorageProviderFromLocator(value?: string | null): StorageProvider | undefined {
  return parseStorageProviderLocator(value)?.provider;
}
