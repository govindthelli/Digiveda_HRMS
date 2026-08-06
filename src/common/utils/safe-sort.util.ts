/**
 * Build a safe Prisma `orderBy` object from untrusted pagination input.
 *
 * Audit 2026-06-08: `sortBy`/`sortOrder` arrived from the client as free strings and
 * were interpolated directly into Prisma `orderBy` across many services. While Prisma
 * rejects unknown scalar fields at runtime, callers could still order by unintended
 * fields and (because `sortOrder` was only `@IsString`) pass non-`asc`/`desc` values.
 *
 * Use this helper to constrain ordering to an explicit allowlist of sortable columns.
 *
 * @param sortBy        Requested sort field (untrusted).
 * @param allowedFields Allowlist of column names that may be sorted on.
 * @param fallback      Field to use when `sortBy` is missing/not allowed (default 'createdAt').
 * @param sortOrder     Requested direction (untrusted); anything other than 'asc' → 'desc'.
 */
export function safeSortBy(
  sortBy: string | undefined,
  allowedFields: readonly string[],
  fallback = 'createdAt',
  sortOrder: string | undefined = 'desc'
): Record<string, 'asc' | 'desc'> {
  const direction: 'asc' | 'desc' =
    String(sortOrder || '').toLowerCase() === 'asc' ? 'asc' : 'desc';
  const allowed = new Set(allowedFields);
  const field = sortBy && allowed.has(sortBy) ? sortBy : fallback;
  return { [field]: direction };
}
