import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

if (process.env.HUSKY === '0') {
  process.exit(0);
}

if (!existsSync('.git')) {
  process.exit(0);
}

const result = spawnSync('corepack', ['pnpm', 'exec', 'husky'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

process.exit(result.status ?? 1);
