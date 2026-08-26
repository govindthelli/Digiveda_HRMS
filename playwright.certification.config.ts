/**
 * Legacy certification suite, moved here with the rest of the full-stack e2e:
 * these specs assert on database rows, so they belong with the schema and seed.
 * The web and admin apps are reached purely as URLs.
 */
import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:5174';
const headless = process.env.PLAYWRIGHT_HEADLESS === 'true';

export default defineConfig({
  testDir: './test/rbac-certification/legacy/certification',
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  timeout: 120_000,
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-certification-report', open: 'never' }],
    ['json', { outputFile: 'test-results/certification-results.json' }],
  ],
  use: {
    baseURL,
    headless,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    {
      name: 'desktop-chromium',
      testIgnore: [/.*\.responsive\.spec\.ts/, /.*\.admin\.spec\.ts/],
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: 'responsive-chromium',
      testMatch: /.*\.responsive\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: 'admin-chromium',
      testMatch: /.*\.admin\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        baseURL: process.env.PLAYWRIGHT_ADMIN_BASE_URL || 'http://127.0.0.1:5175',
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
  outputDir: 'test-results/certification-artifacts',
});

