import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests. Run through `npm run test:e2e`, which builds the functions and the web app (emulator mode)
 * and starts the Auth, Firestore, and Functions emulators around this. The built app is served with
 * `vite preview`, not the Hosting emulator: the production CSP in firebase.json blocks the emulator endpoints.
 */
export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'off',
    video: 'off',
    screenshot: 'off',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    serviceWorkers: 'block',
    timezoneId: 'America/Chicago',
    locale: 'en-US',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1100, height: 800 } } }],
  webServer: {
    command: 'npx vite preview --port 4173 --strictPort',
    cwd: 'apps/web',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
