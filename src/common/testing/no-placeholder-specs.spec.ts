import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const MODULES_ROOT = join(__dirname, '..', '..', 'modules');
const PLACEHOLDER_ASSERTION = /expect\((controller|service)\)\.toBeDefined\(\);/;
const PLACEHOLDER_TITLES = [
  'should be defined',
  'should expose at least one public handler',
  'should expose at least one public method',
];
const MEANINGFUL_SIGNALS =
  /toHaveBeenCalled|toThrow|toBeInstanceOf|rejects|resolves|Reflect\.getMetadata|ROLES_KEY|toEqual|toMatchObject|toMatch|toContain|toHaveLength|toBeTruthy/;

function collectSpecFiles(directory: string): string[] {
  const entries = readdirSync(directory, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectSpecFiles(fullPath));
      continue;
    }

    if (entry.isFile() && entry.name.endsWith('.spec.ts')) {
      files.push(fullPath);
    }
  }

  return files;
}

function isPlaceholderOnlySpec(content: string) {
  if (!PLACEHOLDER_ASSERTION.test(content)) {
    return false;
  }

  const hasPlaceholderTitle = PLACEHOLDER_TITLES.some(title => content.includes(title));
  return hasPlaceholderTitle && !MEANINGFUL_SIGNALS.test(content);
}

describe('Placeholder Spec Regression', () => {
  it('does not allow stub-only module specs', () => {
    const offenders = collectSpecFiles(MODULES_ROOT)
      .filter(filePath => isPlaceholderOnlySpec(readFileSync(filePath, 'utf8')))
      .map(filePath => filePath.replace(/\\/g, '/'))
      .sort();

    expect(offenders).toEqual([]);
  });
});
