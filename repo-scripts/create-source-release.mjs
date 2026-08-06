import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..', '..');
const releaseRoot = path.join(repoRoot, 'release');
const outputDir = path.join(releaseRoot, 'source');
const stagingDir = mkdtempSync(path.join(os.tmpdir(), 'hrms-source-release-'));

const excludedSegments = new Set([
  '.git',
  '.pnpm-store',
  '.turbo',
  'coverage',
  'dist',
  'logs',
  'models',
  'node_modules',
  'playwright-report',
  'release',
  'test-results',
  'uploads',
]);

const allowedDotEnvRelativePaths = new Set([
  'backend/.env.example',
  'backend/.env.production.example',
  'frontend/web/.env.example',
  'frontend/mobile/.env.example',
]);

const excludedBasenames = new Set([
  '.env',
  '.env.local',
  'k6-summary.json',
  'tmp-api-test-results.json',
  'vite.config.d.ts',
  'vite.config.js',
]);

const excludedSuffixes = ['.local', '.tsbuildinfo'];

function normalizeRelative(targetPath) {
  return path.relative(repoRoot, targetPath).split(path.sep).join('/');
}

function shouldInclude(sourcePath) {
  const relativePath = normalizeRelative(sourcePath);
  if (relativePath === '') {
    return true;
  }

  const segments = relativePath.split('/');
  if (segments.some(segment => excludedSegments.has(segment))) {
    return false;
  }

  const basename = path.basename(sourcePath);
  if (basename.startsWith('.env')) {
    return allowedDotEnvRelativePaths.has(relativePath);
  }

  if (excludedBasenames.has(basename)) {
    return false;
  }

  if (excludedSuffixes.some(suffix => basename.endsWith(suffix))) {
    return false;
  }

  return true;
}

function countFiles(targetDir) {
  let total = 0;
  for (const entry of readdirSync(targetDir, { withFileTypes: true })) {
    const fullPath = path.join(targetDir, entry.name);
    if (entry.isDirectory()) {
      total += countFiles(fullPath);
      continue;
    }

    if (entry.isFile()) {
      total += 1;
    }
  }
  return total;
}

function removeDirectory(targetDir) {
  if (!existsSync(targetDir)) {
    return;
  }

  try {
    rmSync(targetDir, { recursive: true, force: true });
  } catch (error) {
    if (process.platform !== 'win32') {
      throw error;
    }

    const escapedPath = targetDir.replace(/'/g, "''");
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `if (Test-Path -LiteralPath '${escapedPath}') { Remove-Item -LiteralPath '${escapedPath}' -Recurse -Force }`,
      ],
      { stdio: 'ignore' }
    );

    if (existsSync(targetDir)) {
      throw error;
    }
  }
}

try {
  cpSync(repoRoot, stagingDir, {
    recursive: true,
    filter: sourcePath => shouldInclude(sourcePath),
  });

  removeDirectory(outputDir);
  mkdirSync(releaseRoot, { recursive: true });
  cpSync(stagingDir, outputDir, { recursive: true });

  const manifest = {
    generatedAt: new Date().toISOString(),
    sourceRoot: 'release/source',
    fileCount: countFiles(outputDir),
    excluded: {
      pathSegments: [...excludedSegments].sort(),
      basenames: [...excludedBasenames].sort(),
      suffixes: excludedSuffixes,
    },
  };

  writeFileSync(path.join(outputDir, 'RELEASE_MANIFEST.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Source release prepared at ${outputDir}`);
} finally {
  if (existsSync(stagingDir) && statSync(stagingDir).isDirectory()) {
    removeDirectory(stagingDir);
  }
}
