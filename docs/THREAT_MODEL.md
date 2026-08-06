# Threat Model

## Trust boundaries

- Browser/mobile clients to API boundary
- API to Postgres/Redis boundary
- API to S3/object storage boundary
- API to third-party integrations and webhook targets
- CI/CD pipeline to production cluster boundary

## Highest-risk assets

- Employee PII and HR documents
- Auth tokens, refresh tokens, SSO sessions
- Audit logs and compliance records
- Payroll and recruitment workflows
- Uploaded files and exported reports

## Primary abuse cases

- Cross-tenant access through manipulated tenant context
- Privilege escalation through missing RBAC checks
- SSO phishing through unsafe post-login redirects
- Malware upload and malicious file retrieval
- SSRF through unsafe outbound integration/webhook URLs
- Audit tampering or silent audit loss
- Mobile device compromise exposing cached HR data

## Mandatory controls

- Deny-by-default authorization on every privileged route
- Append-only audit logs with failover persistence
- HTTPS-only allowlisted SSO redirect targets
- Safe outbound URL validation for integrations and webhooks
- S3-backed uploads with malware scanning enabled in production
- Backward-compatible migrations and pre-migration database backups
- External ingress blocks for metrics endpoints
- No sensitive API cache or offline mutation persistence on mobile devices

## Residual risks

- Audit-log archival still requires an external immutable archive destination
- Database rollback depends on backup restore success in the deployment workflow
- Production sign-off is gated on the live-environment validation, penetration/security testing, and DR-drill items tracked in the Production Readiness section of `README.md`
