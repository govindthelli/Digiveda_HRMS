#!/usr/bin/env bash
set -euo pipefail

required_files=(
  "package.json"
  "pnpm-lock.yaml"
  "pnpm-workspace.yaml"
  "backend/package.json"
  "backend/pnpm-lock.yaml"
  "backend/Dockerfile"
  "backend/prisma/schema.prisma"
  "frontend/package.json"
  "frontend/pnpm-lock.yaml"
  "frontend/pnpm-workspace.yaml"
  "frontend/web/Dockerfile"
  "frontend/web/package.json"
  "frontend/admin/package.json"
  "frontend/mobile/package.json"
  "frontend/mobile/package-lock.json"
  "backend/infrastructure/kubernetes/api-deployment.yaml"
  "backend/infrastructure/kubernetes/external-secrets.yaml"
  "backend/infrastructure/kubernetes/secret-rotation-controller.yaml"
  "backend/infrastructure/kubernetes/web-deployment.yaml"
  "backend/infrastructure/kubernetes/ingress.yaml"
)

for file in "${required_files[@]}"; do
  if [[ ! -f "$file" ]]; then
    echo "ERROR: required artifact missing: $file" >&2
    exit 1
  fi
done

strict_release_validation="${VERIFY_RELEASE_ARTIFACT_STRICT:-${CI:-false}}"
if [[ "$strict_release_validation" == "true" ]]; then
  if find . -maxdepth 4 \
    \( \( -name '.env*' ! -name '.env.example' ! -name '.env.production.example' \) -o -path './logs' -o -path './logs/*' -o -name 'coverage' -o -name 'dist' -o -name '.venv*' -o -name 'node_modules' -o -name 'models' -o -name 'uploads' -o -name 'release' -o -name 'playwright-report' -o -name 'test-results' -o -name '*.tsbuildinfo' -o -name 'tmp-api-test-results.json' -o -name 'k6-summary.json' -o -name 'vite.config.js' -o -name 'vite.config.d.ts' \) \
    | grep -q .; then
    echo "ERROR: release artifact contains forbidden generated, secret-bearing, or bulky runtime files" >&2
    find . -maxdepth 4 \
      \( \( -name '.env*' ! -name '.env.example' ! -name '.env.production.example' \) -o -path './logs' -o -path './logs/*' -o -name 'coverage' -o -name 'dist' -o -name '.venv*' -o -name 'node_modules' -o -name 'models' -o -name 'uploads' -o -name 'release' -o -name 'playwright-report' -o -name 'test-results' -o -name '*.tsbuildinfo' -o -name 'tmp-api-test-results.json' -o -name 'k6-summary.json' -o -name 'vite.config.js' -o -name 'vite.config.d.ts' \)
    exit 1
  fi
fi

echo "Release artifact verification passed"
