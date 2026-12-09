import { Prisma } from '@prisma/client';
import { MULTI_TENANT_MODELS } from './prisma-schema-metadata';

/**
 * Deny-by-default guardrail for multi-tenant isolation (OWASP A01 / CWE-639).
 *
 * Every Prisma model that physically carries a `companyId` scalar column MUST be
 * registered in MULTI_TENANT_MODELS so the tenant-isolation middleware auto-scopes
 * it. If a future model adds a companyId column but is forgotten here, it would be
 * fully cross-tenant readable/writable with no compile-time guard — this test makes
 * that a CI failure instead of a silent vulnerability.
 *
 * The only allowed exceptions are tenant *config* tables whose companyId is NULLable
 * (NULL = a global/shared default row that every tenant is meant to see). Those are
 * deliberately scoped OWN-OR-GLOBAL at the service layer and have a dedicated RLS
 * policy migration, so the blanket `where: { companyId }` injection would be wrong.
 */
const NULLABLE_GLOBAL_CONFIG_MODELS = new Set<string>([
  'OnboardingTemplate',
  'RewardCatalogItem',
  'WellnessProgram',
  'NotificationTemplate',
]);

describe('multi-tenant model coverage', () => {
  const modelsWithCompanyId = Prisma.dmmf.datamodel.models
    .filter(model => model.fields.some(field => field.name === 'companyId'))
    .map(model => model.name);

  it('registers every companyId-bearing model in MULTI_TENANT_MODELS', () => {
    const unscoped = modelsWithCompanyId.filter(
      name => !MULTI_TENANT_MODELS.has(name) && !NULLABLE_GLOBAL_CONFIG_MODELS.has(name)
    );

    expect(unscoped).toEqual([]);
  });

  it('does not list non-existent models in MULTI_TENANT_MODELS (catches renames/drops)', () => {
    const realModelNames = new Set(Prisma.dmmf.datamodel.models.map(model => model.name));
    const ghosts = Array.from(MULTI_TENANT_MODELS).filter(name => !realModelNames.has(name));

    expect(ghosts).toEqual([]);
  });
});
