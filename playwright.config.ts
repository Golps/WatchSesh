import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  workers: 1,
  timeout: 45_000,
  outputDir: '.private/browser-results',
  use: {
    baseURL: process.env['TEST_URL'] ?? 'http://127.0.0.1:8788',
    viewport: { width: 1280, height: 800 },
    trace: 'off',
    // Where Playwright's own Chromium isn't installed (docs/development.md).
    launchOptions: process.env['TEST_CHROMIUM']
      ? { executablePath: process.env['TEST_CHROMIUM'] }
      : {},
    screenshot: 'only-on-failure',
  },
});
