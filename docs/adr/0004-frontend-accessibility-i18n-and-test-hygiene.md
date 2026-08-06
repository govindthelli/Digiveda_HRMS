# 0004: Frontend Accessibility, I18n, and Test Hygiene

- Status: Accepted
- Date: 2026-03-19

## Context

The web application now supports multiple application languages, uses shared UI primitives for empty and loading states, and depends on generated accessibility descriptions for form controls. Those behaviors affect user experience and operational quality across the monorepo, but they were not explicitly documented as a durable engineering decision.

At the same time, TypeScript test files had accumulated ad hoc CommonJS `require()` usage even though the monorepo otherwise uses ES module syntax in frontend and backend source. That inconsistency makes test code harder to audit and weakens static analysis.

## Decision

We standardize on the following:

1. Frontend language support must remain explicitly declared in the web i18n bootstrap, with RTL languages mapped in `use-app-language`.
2. Form accessibility enhancements must derive generated descriptions from translation functions so language changes reapply localized screen-reader text.
3. Shared `EmptyState` and skeleton primitives should be used for audited zero-data and loading states instead of bespoke inline placeholders.
4. TypeScript test files across the monorepo must avoid direct CommonJS `require()` calls; use static imports or dynamic `import()` instead.

## Consequences

- Language-direction and accessibility behavior stay enforceable as code contracts instead of tribal knowledge.
- Profile and payroll zero-data/loading states remain visually consistent.
- Test code becomes easier to lint, statically analyze, and migrate.
- Future frontend changes that break these expectations should update this ADR or supersede it with a new one.
