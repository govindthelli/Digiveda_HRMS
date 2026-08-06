import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..', '..');

function requireFile(relativePath) {
  const fullPath = path.join(repoRoot, relativePath);
  if (!existsSync(fullPath)) {
    throw new Error(`Missing required file: ${relativePath}`);
  }
  return fullPath;
}

function read(relativePath) {
  return readFileSync(requireFile(relativePath), 'utf8');
}

function assertContains(contents, pattern, message) {
  if (!pattern.test(contents)) {
    throw new Error(message);
  }
}

function assertNotContains(contents, pattern, message) {
  if (pattern.test(contents)) {
    throw new Error(message);
  }
}

[
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'backend/package.json',
  'backend/pnpm-lock.yaml',
  'backend/docs/CONTRIBUTING.md',
  'backend/docs/CODE_OF_CONDUCT.md',
  'backend/docs/CHANGELOG.md',
  'frontend/package.json',
  'frontend/pnpm-lock.yaml',
  'frontend/pnpm-workspace.yaml',
  'frontend/mobile/package-lock.json',
  'scripts/verify-release-artifact.sh',
  'scripts/validate-backward-compatible-migrations.sh',
].forEach(requireFile);

const contributingDoc = read('backend/docs/CONTRIBUTING.md');
assertContains(
  contributingDoc,
  /Conventional Commits|feat:|fix:/i,
  'CONTRIBUTING.md must document the repository commit convention'
);
assertContains(
  contributingDoc,
  /validate:repo-docs|test:contract|test:chaos/i,
  'CONTRIBUTING.md must document the repository validation and advanced test commands'
);

const conductDoc = read('backend/docs/CODE_OF_CONDUCT.md');
assertContains(
  conductDoc,
  /Expected Behavior/i,
  'CODE_OF_CONDUCT.md must define expected contributor behavior'
);
assertContains(
  conductDoc,
  /Unacceptable Behavior/i,
  'CODE_OF_CONDUCT.md must define unacceptable behavior'
);

const changelogDoc = read('backend/docs/CHANGELOG.md');
assertContains(
  changelogDoc,
  /## \[Unreleased\]/,
  'CHANGELOG.md must include an Unreleased section'
);

const deploymentDoc = read('backend/docs/DEPLOYMENT.md');
assertContains(
  deploymentDoc,
  /externally managed PostgreSQL and Redis services/i,
  'docs/DEPLOYMENT.md must state that production compose requires managed PostgreSQL and Redis services'
);
assertNotContains(
  deploymentDoc,
  /postgres-deployment\.yaml/i,
  'docs/DEPLOYMENT.md still references the removed postgres-deployment.yaml manifest'
);
assertContains(
  deploymentDoc,
  /infrastructure\/kubernetes\/non-production\/|must never be applied to production environments/i,
  'docs/DEPLOYMENT.md must isolate self-hosted Postgres/Redis fallback manifests under the non-production path'
);
assertContains(
  deploymentDoc,
  /external-secrets\.yaml|External Secrets/i,
  'docs/DEPLOYMENT.md must document External Secrets Operator-managed runtime secrets'
);

const testingDoc = read('backend/docs/TESTING.md');
assertContains(
  testingDoc,
  /Playwright browser smoke/i,
  'docs/TESTING.md must document the Playwright browser smoke suite'
);
assertNotContains(
  testingDoc,
  /Real browser E2E pending|true browser E2E still required|must be added before production sign-off/i,
  'docs/TESTING.md still claims browser E2E is missing'
);

const composeProd = read('docker-compose.prod.yml');
assertNotContains(
  composeProd,
  /^\s{2}(postgres|redis):\s*$/m,
  'docker-compose.prod.yml must not define self-hosted postgres/redis services'
);
assertContains(
  composeProd,
  /REDIS_HOST:\s*\$\{REDIS_HOST\}/,
  'docker-compose.prod.yml must source Redis host from runtime configuration'
);

const apiEntrypoint = read('backend/docker-entrypoint.sh');
assertContains(
  apiEntrypoint,
  /\bfreshclam\b/,
  'backend/docker-entrypoint.sh must refresh ClamAV signatures during container startup'
);
assertNotContains(
  apiEntrypoint,
  /continuing with the bundled database|ALLOW_STALE_CLAMAV/i,
  'backend/docker-entrypoint.sh must not silently allow stale ClamAV signatures'
);
assertContains(
  apiEntrypoint,
  /FILE_UPLOAD_CLAMAV_SIGNATURE_MAX_AGE_HOURS/,
  'backend/docker-entrypoint.sh must enforce a maximum ClamAV signature age when scanning is enabled'
);

if (existsSync(path.join(repoRoot, 'backend/infrastructure/kubernetes/postgres-statefulset.yaml'))) {
  throw new Error(
    'backend/infrastructure/kubernetes/postgres-statefulset.yaml must not exist at the top level; move self-hosted fallbacks under backend/infrastructure/kubernetes/non-production/'
  );
}

if (existsSync(path.join(repoRoot, 'backend/infrastructure/kubernetes/redis-deployment.yaml'))) {
  throw new Error(
    'backend/infrastructure/kubernetes/redis-deployment.yaml must not exist at the top level; move self-hosted fallbacks under backend/infrastructure/kubernetes/non-production/'
  );
}

const postgresManifest = read('backend/infrastructure/kubernetes/non-production/postgres-statefulset.yaml');
assertContains(
  postgresManifest,
  /Non-production self-hosted PostgreSQL fallback/i,
  'backend/infrastructure/kubernetes/non-production/postgres-statefulset.yaml must be marked as non-production only'
);

const redisManifest = read('backend/infrastructure/kubernetes/non-production/redis-deployment.yaml');
assertContains(
  redisManifest,
  /Non-production self-hosted Redis fallback/i,
  'backend/infrastructure/kubernetes/non-production/redis-deployment.yaml must be marked as non-production only'
);

console.log('Repository/documentation contract validation passed.');
