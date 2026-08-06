# Domain module composition

The application entrypoint no longer imports every business module directly.
`backend/src/app.module.ts` now imports four domain aggregation modules:

- `FoundationDomainModule`
- `WorkforceOperationsDomainModule`
- `TalentLifecycleDomainModule`
- `IntelligenceEnterpriseDomainModule`

This reduces top-level coupling in the bootstrap module and makes ownership boundaries clearer when adding or retiring feature areas.

## Tenant hierarchy optimization

Tenant hierarchy resolution now uses `CompanyHierarchyCacheService`, which caches:

- resolved root company ids
- breadth-first descendant company id sets

This removes repeated recursive traversal on every request for the same hierarchy branch and reduces database chatter under load.
