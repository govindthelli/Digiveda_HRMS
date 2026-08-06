import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const releaseRoot = path.join(repoRoot, 'release');
const outputFile = path.join(releaseRoot, 'sbom.cdx.json');
mkdirSync(releaseRoot, { recursive: true });

const command = [
  'npx',
  '@cyclonedx/cyclonedx-npm',
  '--ignore-npm-errors',
  '--output-reproducible',
  '--omit',
  'dev',
  '--spec-version',
  '1.6',
  '--output-format',
  'JSON',
  '--output-file',
  `"${outputFile}"`,
].join(' ');

const result = spawnSync(command, {
  cwd: repoRoot,
  encoding: 'utf8',
  shell: true,
});

if (result.status !== 0) {
  if (result.stdout) {
    process.stdout.write(result.stdout);
  }
  if (result.stderr) {
    process.stderr.write(result.stderr);
  }
  process.exit(result.status ?? 1);
}

if (result.stderr?.trim()) {
  console.warn(
    'CycloneDX completed with npm workspace warnings; the SBOM artifact was still generated successfully.'
  );
}

console.log(`SBOM written to ${outputFile}`);
