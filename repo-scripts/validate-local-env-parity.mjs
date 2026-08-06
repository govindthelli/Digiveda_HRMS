#!/usr/bin/env node

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = process.cwd();

function readText(relativePath) {
  return readFileSync(resolve(ROOT, relativePath), 'utf8');
}

function collectDotEnvKeys(relativePath) {
  const keys = new Set();
  const content = readText(relativePath);

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }

    const match = line.match(/^([A-Z0-9_]+)=/);
    if (match) {
      keys.add(match[1]);
    }
  }

  return keys;
}

function diff(left, right) {
  return [...left].filter(key => !right.has(key)).sort();
}

const localEnvPath = existsSync(resolve(ROOT, '.env.local')) ? '.env.local' : '.env';

const envKeys = collectDotEnvKeys(localEnvPath);
const envExampleKeys = collectDotEnvKeys('.env.example');

const missingInEnv = diff(envExampleKeys, envKeys);
const missingInExample = diff(envKeys, envExampleKeys);

if (missingInEnv.length > 0 || missingInExample.length > 0) {
  if (missingInEnv.length > 0) {
    console.error(`Missing keys in ${localEnvPath}: ${missingInEnv.join(', ')}`);
  }
  if (missingInExample.length > 0) {
    console.error(`Missing keys in .env.example: ${missingInExample.join(', ')}`);
  }
  process.exit(1);
}

console.log(`${localEnvPath} and .env.example are in sync.`);
