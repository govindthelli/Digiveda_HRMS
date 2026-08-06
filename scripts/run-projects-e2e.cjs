const { spawnSync } = require('node:child_process');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');
const command = process.execPath;
const args = [
  require.resolve('jest/bin/jest'),
  '--config',
  './test/jest-e2e.json',
  'projects.e2e-spec.ts',
  '--runInBand',
];

const result = spawnSync(command, args, {
  cwd: projectRoot,
  stdio: 'inherit',
  env: {
    ...process.env,
    RUN_LIVE_DB_E2E: 'true',
  },
});

if (result.error) {
  throw result.error;
}

process.exit(result.status ?? 1);
