import { copyFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const templatePath = path.join(repoRoot, '.env.example');
const outputPath = path.join(repoRoot, '.env');

copyFileSync(templatePath, outputPath);
console.log(`Reset ${path.relative(repoRoot, outputPath)} to the sanitized template from ${path.relative(repoRoot, templatePath)}`);
