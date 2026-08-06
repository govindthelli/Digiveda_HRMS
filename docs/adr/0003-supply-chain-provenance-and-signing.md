# ADR 0003: Supply-Chain Provenance And Signing

- Status: Accepted
- Date: 2026-03-18

## Context

The deployment workflow built and pushed container images, but it did not attach verifiable provenance or signatures. That left downstream environments without a strong way to prove which workflow produced a given image digest.

## Decision

- Generate BuildKit provenance and SBOM data for production images during the push workflow.
- Publish GitHub build provenance attestations for each pushed image digest.
- Sign pushed images with keyless Cosign using GitHub Actions OIDC.

## Consequences

- Cluster operators can verify that a pushed digest came from the expected GitHub workflow identity.
- Artifact verification becomes part of the production deployment control set rather than an external convention.
- Production deploy jobs require `id-token: write` and `attestations: write` permissions.
