#!/usr/bin/env node
// Test helper: load backend/.env.local into process.env, then exec the given command.
// Usage: node run-with-env-local.cjs <command> [args...]
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const envPath = path.resolve(__dirname, '.env.local');
const raw = fs.readFileSync(envPath, 'utf8');
for (const line of raw.split(/\r?\n/)) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) continue;
  const eq = trimmed.indexOf('=');
  if (eq <= 0) continue;
  const key = trimmed.slice(0, eq).trim();
  let val = trimmed.slice(eq + 1).trim();
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    val = val.slice(1, -1);
  }
  process.env[key] = val;
}

const [cmd, ...args] = process.argv.slice(2);
if (!cmd) {
  console.error('Usage: node run-with-env-local.cjs <command> [args...]');
  process.exit(1);
}
const res = spawnSync(cmd, args, { env: process.env, shell: true, stdio: 'inherit' });
process.exit(res.status === null ? 1 : res.status);
