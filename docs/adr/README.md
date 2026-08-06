# Architecture Decision Records

This directory captures durable architectural decisions that affect how the HRMS platform is built, operated, and audited.

## Conventions

- File names use a zero-padded sequence and a short slug.
- Status values are `Accepted`, `Superseded`, or `Proposed`.
- ADRs document the decision, the context, and the consequences that operators and maintainers need to understand later.

## Index

1. [0001-monorepo-and-modular-api.md](./0001-monorepo-and-modular-api.md)
2. [0002-committed-api-contract-and-monitoring-artifacts.md](./0002-committed-api-contract-and-monitoring-artifacts.md)
3. [0003-supply-chain-provenance-and-signing.md](./0003-supply-chain-provenance-and-signing.md)
4. [0004-frontend-accessibility-i18n-and-test-hygiene.md](./0004-frontend-accessibility-i18n-and-test-hygiene.md)
5. [0005-backend-frontend-split-layout.md](./0005-backend-frontend-split-layout.md) (supersedes 0001)

## Workflow

1. Write a new ADR before making a durable platform decision that affects deployment, security posture, contracts, or data handling.
2. Reference the ADR in the related PR or change request.
3. If a decision changes, create a new ADR that supersedes the old one instead of rewriting history.
