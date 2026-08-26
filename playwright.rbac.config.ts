import { defineConfig, devices } from '@playwright/test';

/**
 * Live RBAC certification suite.
 *
 * It drives a real browser against the running web app but verifies persisted rows
 * through Prisma, so it lives with the backend: this repo owns the database, the
 * migrations and the seed the assertions depend on. The web app is treated purely as
 * a deployed URL (PLAYWRIGHT_BASE_URL), which is what lets the two repositories ship
 * independently.
 *
 * See test/rbac-certification/README.md for how to run it.
 */
const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173';
const headless = process.env.PLAYWRIGHT_HEADLESS !== 'false';

export default defineConfig({
  testDir: './test/rbac-certification',
  testMatch: /live-.*\.spec\.ts/,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  // One worker by default: several browsers against a single dev API cause transient
  // connection failures, and these specs mutate shared seed data.
  workers: Number(process.env.PLAYWRIGHT_WORKERS || 1),
  // Seeding and the whole-matrix sweep both exceed Playwright's 30s hook default.
  timeout: 180000,
  reporter: 'list',
  use: {
    baseURL,
    headless,
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    trace: 'retain-on-failure',
    viewport: { width: 1440, height: 1024 },
    // Attendance check-in refuses to proceed without GPS ("Location and GPS
    // coordinates are required for check-in; geofencing cannot be skipped"), and a
    // headless browser grants no geolocation by default. Without this the employee
    // attendance flow fails on a permission problem rather than testing anything.
    // Coordinates are the seeded Bengaluru HQ location, so check-ins land inside its
    // geofence.
    permissions: ['geolocation'],
    geolocation: { latitude: 12.9716, longitude: 77.5946 },
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'mobile-chromium',
      testMatch: /.*\.mobile\.spec\.ts/,
      use: { ...devices['Pixel 5'] },
    },
  ],
  outputDir: 'test-results/rbac-artifacts',
});
