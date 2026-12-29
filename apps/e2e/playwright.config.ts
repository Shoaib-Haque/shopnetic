import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

const dir = path.dirname(fileURLToPath(import.meta.url));
const artifactsRoot = path.resolve(dir, '../../tmp/e2e');

const chromeExecutablePath = process.env['E2E_CHROME_PATH'] ?? '/usr/bin/google-chrome';
const storefrontBaseUrl = process.env['E2E_STOREFRONT_URL'] ?? 'http://localhost:3000';
const isCi = Boolean(process.env['CI']);

/**
 * Playwright configuration using the system-installed Chrome binary
 * (`/usr/bin/google-chrome`) so no browser download is performed.
 * Always invoke with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`.
 */
export default defineConfig({
  testDir: './tests',
  outputDir: path.join(artifactsRoot, 'test-results'),
  fullyParallel: false,
  workers: 1,
  forbidOnly: isCi,
  retries: isCi ? 1 : 0,
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: path.join(artifactsRoot, 'report') }],
  ],
  use: {
    baseURL: storefrontBaseUrl,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    launchOptions: {
      executablePath: chromeExecutablePath,
    },
  },
  projects: [
    {
      name: 'desktop',
      testIgnore: ['**/06-mobile-viewport.spec.ts', '**/99-signin-lockout.spec.ts'],
      use: {
        viewport: { width: 1280, height: 800 },
        hasTouch: false,
        isMobile: false,
      },
    },
    {
      name: 'mobile',
      testMatch: ['**/06-mobile-viewport.spec.ts'],
      use: {
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      },
    },
    {
      name: 'lockout',
      // Runs last because wrong sign-in attempts trigger per-email and per-IP 15-minute limits.
      dependencies: ['desktop', 'mobile'],
      testMatch: ['**/99-signin-lockout.spec.ts'],
      use: {
        viewport: { width: 1280, height: 800 },
        hasTouch: false,
        isMobile: false,
      },
    },
  ],
});
