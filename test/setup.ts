/**
 * Global test setup utilities for HRMS API tests.
 *
 * This helper keeps test bootstrap deterministic:
 * - Loads .env.test when present
 * - Sets sane defaults for local CI containers
 * - Applies schema migrations using the real package script when available
 * - Exposes helpers for JWT creation and request/response stubs
 */
/* eslint-disable no-console */

import * as crypto from 'crypto';
import * as dotenv from 'dotenv';
import { execSync } from 'child_process';

// Load test environment variables
void dotenv.config({ path: '.env.test' });

process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.DATABASE_URL =
  process.env.DATABASE_URL || 'postgresql://hrms_test:test_password@localhost:5432/hrms_test';
process.env.REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key';
process.env.JWT_EXPIRATION = process.env.JWT_EXPIRATION || '24h';
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';

jest.setTimeout(30000);

function encodeBase64Url(value: Buffer | string): string {
  return Buffer.from(value)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function createSignedJwt(payload: Record<string, unknown>, secret: string): string {
  const header = { alg: 'HS256', typ: 'JWT' };
  const headerSegment = encodeBase64Url(JSON.stringify(header));
  const payloadSegment = encodeBase64Url(JSON.stringify(payload));
  const signingInput = `${headerSegment}.${payloadSegment}`;
  const signature = crypto
    .createHmac('sha256', secret)
    .update(signingInput)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  return `${signingInput}.${signature}`;
}

function runCommand(command: string): void {
  execSync(command, {
    stdio: 'pipe',
    env: process.env,
  });
}

beforeAll(async () => {
  try {
    console.log('Initializing test database...');

    const createDbScript = `
      PGPASSWORD=test_password psql -h localhost -U hrms_test -d postgres -c \
      "CREATE DATABASE hrms_test;" 2>/dev/null || true
    `;

    try {
      runCommand(createDbScript);
    } catch {
      // Database may already exist in CI/local development.
    }

    console.log('Running database migrations...');
    try {
      runCommand('corepack pnpm --filter @hrms/api db:migrate');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`Migration command failed or is unavailable: ${message}`);
    }

    console.log('Test environment initialized');
  } catch (error) {
    console.error('Failed to initialize test environment:', error);
    process.exit(1);
  }
});

afterAll(async () => {
  try {
    console.log('Cleaning up test database...');

    const dropDbScript = `
      PGPASSWORD=test_password psql -h localhost -U hrms_test -d postgres -c \
      "DROP DATABASE IF EXISTS hrms_test;" 2>/dev/null || true
    `;

    try {
      runCommand(dropDbScript);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Failed to drop test database: ${message}`);
      throw error;
    }

    console.log('Test environment cleaned up');
  } catch (error) {
    console.error('Failed to clean up test environment:', error);
    throw error;
  }
});

export const testUtils = {
  createTestUser: async (userData?: Partial<any>) => {
    return {
      id: 'test-user-id',
      email: 'test@example.com',
      password: 'HashedPassword123!',
      firstName: 'Test',
      lastName: 'User',
      role: 'employee',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...userData,
    };
  },

  createTestToken: (userId: string = 'test-user-id', role: string = 'employee') => {
    const payload = {
      sub: userId,
      email: 'test@example.com',
      role,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
    };

    return createSignedJwt(payload, process.env.JWT_SECRET || 'test-jwt-secret-key');
  },

  waitFor: async (
    condition: () => Promise<boolean> | boolean,
    timeout: number = 5000,
    interval: number = 100
  ): Promise<void> => {
    const startTime = Date.now();

    while (Date.now() - startTime < timeout) {
      try {
        if (await condition()) {
          return;
        }
      } catch {
        // Ignore transient failures while polling.
      }

      await new Promise(resolve => setTimeout(resolve, interval));
    }

    throw new Error(`Timeout waiting for condition after ${timeout}ms`);
  },

  createMockRequest: (overrides?: any) => {
    return {
      user: {
        id: 'test-user-id',
        email: 'test@example.com',
        role: 'employee',
      },
      query: {},
      params: {},
      body: {},
      headers: {
        'content-type': 'application/json',
      },
      ...overrides,
    };
  },

  createMockResponse: () => {
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
      send: jest.fn().mockReturnThis(),
      end: jest.fn().mockReturnThis(),
      setHeader: jest.fn().mockReturnThis(),
      getHeader: jest.fn(),
      redirect: jest.fn(),
      statusCode: 200,
    };

    return res;
  },

  generateRandomString: (length: number = 10): string => {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let result = '';

    for (let i = 0; i < length; i++) {
      result += chars.charAt(Math.floor(Math.random() * chars.length));
    }

    return result;
  },

  generateRandomEmail: (): string => {
    return `test-${testUtils.generateRandomString(8)}@example.com`;
  },
};

declare global {
  // eslint-disable-next-line no-var
  var testUtils: typeof testUtils;
}

globalThis.testUtils = testUtils;

const originalError = console.error;
const originalWarn = console.warn;
const originalLog = console.log;

beforeEach(() => {
  console.error = jest.fn();
  console.warn = jest.fn();
  console.log = jest.fn();
});

afterEach(() => {
  console.error = originalError;
  console.warn = originalWarn;
  console.log = originalLog;
});

export {};
