import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const repoRoot = path.resolve(process.argv[2] || process.cwd());

const requiredFiles = [
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'backend/package.json',
  'backend/pnpm-lock.yaml',
  'backend/Dockerfile',
  'backend/prisma/schema.prisma',
  'frontend/package.json',
  'frontend/pnpm-lock.yaml',
  'frontend/pnpm-workspace.yaml',
  'frontend/web/Dockerfile',
  'frontend/web/package.json',
  'frontend/admin/package.json',
  'frontend/mobile/package.json',
  'frontend/mobile/package-lock.json',
  'backend/infrastructure/kubernetes/api-deployment.yaml',
  'backend/infrastructure/kubernetes/external-secrets.yaml',
  'backend/infrastructure/kubernetes/secret-rotation-controller.yaml',
  'backend/infrastructure/kubernetes/web-deployment.yaml',
  'backend/infrastructure/kubernetes/ingress.yaml',
];

const allowedDotEnvPaths = new Set([
  'backend/.env.example',
  'backend/.env.production.example',
  'frontend/web/.env.example',
  'frontend/mobile/.env.example',
]);

const forbiddenNames = new Set([
  'coverage',
  'dist',
  'models',
  'node_modules',
  'playwright-report',
  'release',
  'test-results',
  'uploads',
  'vite.config.d.ts',
  'vite.config.js',
  'tmp-api-test-results.json',
  'k6-summary.json',
]);

function normalize(relativePath) {
  return relativePath.split(path.sep).join('/');
}

function validateRequiredFiles() {
  for (const relativePath of requiredFiles) {
    const absolutePath = path.join(repoRoot, relativePath);
    if (!existsSync(absolutePath) || !statSync(absolutePath).isFile()) {
      throw new Error(`Required artifact missing: ${relativePath}`);
    }
  }
}

function scanForForbiddenEntries(currentDir, findings = []) {
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    const absolutePath = path.join(currentDir, entry.name);
    const relativePath = normalize(path.relative(repoRoot, absolutePath));

    if (entry.name === 'logs') {
      findings.push(relativePath);
      continue;
    }

    if (entry.name.startsWith('.env') && !allowedDotEnvPaths.has(relativePath)) {
      findings.push(relativePath);
      continue;
    }

    if (forbiddenNames.has(entry.name) || entry.name.endsWith('.tsbuildinfo') || entry.name.endsWith('.local')) {
      findings.push(relativePath);
      continue;
    }

    if (entry.isDirectory()) {
      scanForForbiddenEntries(absolutePath, findings);
    }
  }

  return findings;
}

try {
  validateRequiredFiles();
  const forbiddenEntries = scanForForbiddenEntries(repoRoot);
  if (forbiddenEntries.length > 0) {
    throw new Error(`Release artifact contains forbidden entries:\n${forbiddenEntries.map(item => `- ${item}`).join('\n')}`);
  }

  console.log(`Release artifact verification passed for ${repoRoot}`);
} catch (error) {
  console.error(String(error.message || error));
  process.exit(1);
}
