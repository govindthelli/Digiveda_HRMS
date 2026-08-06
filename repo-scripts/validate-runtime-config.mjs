#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(scriptDir, '..', '..');
const REQUIRED_ENV_PATTERNS = [
  /getRequiredEnv\('([A-Z0-9_]+)'\)/g,
  /getRequiredIntegerEnv\('([A-Z0-9_]+)'\)/g,
  /getRequiredNumberEnv\('([A-Z0-9_]+)'\)/g,
  /getRequiredBooleanEnv\('([A-Z0-9_]+)'\)/g,
  /getDefinedEnv\('([A-Z0-9_]+)'\)/g,
];

const CONFIG_FILES = [
  'backend/src/main.ts',
  'backend/src/common/observability/open-telemetry.ts',
  'backend/src/config/app.config.ts',
  'backend/src/config/database.config.ts',
  'backend/src/config/email.config.ts',
  'backend/src/config/file-upload.config.ts',
  'backend/src/config/jwt.config.ts',
];

function readText(relativePath) {
  return readFileSync(resolve(ROOT, relativePath), 'utf8');
}

function collectRequiredEnv() {
  const keys = new Set();
  for (const relativePath of CONFIG_FILES) {
    const content = readText(relativePath);
    for (const pattern of REQUIRED_ENV_PATTERNS) {
      pattern.lastIndex = 0;
      for (const match of content.matchAll(pattern)) {
        keys.add(match[1]);
      }
    }
  }
  return keys;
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

function collectComposeEnvKeys(relativePath, serviceNames) {
  const keys = new Set();
  const content = readText(relativePath);
  let currentService = null;
  let inEnvironment = false;

  for (const rawLine of content.split(/\r?\n/)) {
    const serviceMatch = rawLine.match(/^  ([a-z0-9-]+):\s*$/i);
    if (serviceMatch) {
      currentService = serviceNames.has(serviceMatch[1]) ? serviceMatch[1] : null;
      inEnvironment = false;
      continue;
    }

    if (!currentService) {
      continue;
    }

    if (/^    environment:\s*$/.test(rawLine)) {
      inEnvironment = true;
      continue;
    }

    if (inEnvironment && /^    [a-z0-9-]+:\s*$/i.test(rawLine)) {
      inEnvironment = false;
    }

    if (!inEnvironment) {
      continue;
    }

    const envMatch = rawLine.match(/^      ([A-Z0-9_]+):/);
    if (envMatch) {
      keys.add(envMatch[1]);
    }
  }

  return keys;
}

function collectYamlDataKeys(relativePath, resourceName, dataSectionName) {
  const keys = new Set();
  const content = readText(relativePath);
  const lines = content.split(/\r?\n/);
  let currentName = null;
  let inTarget = false;
  let inData = false;

  for (const rawLine of lines) {
    const nameMatch = rawLine.match(/^  name:\s+(.+)\s*$/);
    if (nameMatch) {
      currentName = nameMatch[1].trim().replace(/^['"]|['"]$/g, '');
      inTarget = currentName === resourceName;
      inData = false;
      continue;
    }

    if (inTarget && new RegExp(`^${dataSectionName}:\\s*$`).test(rawLine)) {
      inData = true;
      continue;
    }

    if (inData && /^[A-Za-z]/.test(rawLine)) {
      inData = false;
      inTarget = false;
    }

    if (!inTarget || !inData) {
      continue;
    }

    const dataMatch = rawLine.match(/^  ([A-Z0-9_]+):/);
    const secretMatch = rawLine.match(/^  ([A-Z0-9_]+):/);
    const nestedDataMatch = rawLine.match(/^    ([A-Z0-9_]+):/);
    const candidate = dataMatch?.[1] || secretMatch?.[1] || nestedDataMatch?.[1];
    if (candidate) {
      keys.add(candidate);
    }
  }

  return keys;
}

function collectExternalSecretKeys(relativePath) {
  const keys = new Set();
  const content = readText(relativePath);
  for (const rawLine of content.split(/\r?\n/)) {
    const match = rawLine.match(/^\s*-?\s*secretKey:\s*([A-Za-z0-9_-]+)\s*$/);
    if (match) {
      keys.add(match[1]);
    }
  }
  return keys;
}

function diff(required, actual) {
  return [...required].filter(key => !actual.has(key)).sort();
}

const requiredEnv = collectRequiredEnv();
const envExampleKeys = collectDotEnvKeys('backend/.env.production.example');
const composeKeys = collectComposeEnvKeys(
  'docker-compose.prod.yml',
  new Set(['api', 'webhook-worker'])
);
const k8sKeys = new Set([
  ...collectYamlDataKeys(
    'backend/infrastructure/kubernetes/api-deployment.yaml',
    'hrms-api-config',
    'data'
  ),
  ...collectYamlDataKeys(
    'backend/infrastructure/kubernetes/secrets.example.yaml',
    'hrms-api-secrets',
    'stringData'
  ),
  ...collectExternalSecretKeys('backend/infrastructure/kubernetes/external-secrets.yaml'),
]);

const targets = [
  ['backend/.env.production.example', diff(requiredEnv, envExampleKeys)],
  ['docker-compose.prod.yml', diff(requiredEnv, composeKeys)],
  [
    'backend/infrastructure/kubernetes/{api-deployment,secrets.example,external-secrets}.yaml',
    diff(requiredEnv, k8sKeys),
  ],
];

const failures = targets.filter(([, missing]) => missing.length > 0);
if (failures.length > 0) {
  for (const [target, missing] of failures) {
    console.error(`Missing required runtime config keys in ${target}: ${missing.join(', ')}`);
  }
  process.exit(1);
}

const placeholderKeys = [...requiredEnv]
  .filter(
    key =>
      typeof process.env[key] === 'string' && process.env[key].toUpperCase().includes('CHANGE_ME')
  )
  .sort();
if (placeholderKeys.length > 0) {
  console.error(
    `Runtime configuration contains placeholder CHANGE_ME values for: ${placeholderKeys.join(', ')}`
  );
  process.exit(1);
}

console.log('Runtime config contract validation passed.');
