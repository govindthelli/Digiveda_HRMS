# Changelog

All notable repository-level changes should be documented in this file.

The format is based on Keep a Changelog principles and uses repository versions where applicable.

## [Unreleased]

### Changed

- Repository restructured from the dissolved `apps/*` + `packages/*` monorepo into
  self-contained `backend/` and `frontend/` projects (see
  [ADR 0005](./adr/0005-backend-frontend-split-layout.md)).
- Operational documentation (runbook, disaster recovery, deployment, troubleshooting,
  database, contributing) updated to the `backend/` + `frontend/` layout and to the
  committed OpenAPI contract at `contracts/openapi.json`.

### Security

- Security-sensitive changes should be reflected here whenever they materially alter
  authentication, authorization, encryption, tenant isolation, secrets handling, or
  incident response expectations.

## [1.0.0] - 2026-06-09

Production-readiness hardening release. Consolidates the remediation tracked across
the M1–M25 audit cycle (`AUDIT_REPORT_M1-M25_2026-06-08.md`) and the independent
production-readiness re-audit (`AUDIT_REPORT_PRODUCTION_READINESS_2026-06-09.md`).

### Added

- Initial HRMS Ultimate Enterprise baseline across the API, web, admin, and mobile
  surfaces, with multi-tenant company scoping, RBAC, SSO/MFA, and audit logging.
- Committed OpenAPI contract (`contracts/openapi.json`) with a CI drift gate, and
  source-controlled Prometheus alert rules and Grafana dashboards
  (see [ADR 0002](./adr/0002-committed-api-contract-and-monitoring-artifacts.md)).
- Supply-chain provenance and image signing controls
  (see [ADR 0003](./adr/0003-supply-chain-provenance-and-signing.md)).

### Changed

- Centralized tenant-scoping pattern applied across relation-scoped endpoints, with
  JWT-derived `companyId` reconciliation.
- Frontend accessibility, internationalization, and test hygiene standardized
  (see [ADR 0004](./adr/0004-frontend-accessibility-i18n-and-test-hygiene.md)).

### Fixed

- Concurrency races in payroll loan recovery, off-cycle pay, compensation-planning
  budgets, and multi-entity transfers (row locks + idempotency records).
- Authentication issues including per-user TOTP MFA enforcement and login DTO
  validation of valid 6-digit TOTP and recovery codes.

### Security

- Closed cross-tenant Broken Access Control (IDOR) defects on relation-scoped models.
- Removed privilege-escalation paths that allowed a tenant administrator to assign
  system-level roles or mint roles with arbitrary permissions.
- Hardened file handling (path-traversal/local-file-disclosure) and outbound URL
  validation (SSRF allow-list, including IPv4-mapped IPv6 to cloud metadata).
- Updated vulnerable dependencies on the SAML and observability boundaries and
  enforced the dependency-scan CI gate.
- Added environment-protection approval gating before production migrations and
  restricted scheduler cron fan-out to prevent cross-tenant PII emails.
