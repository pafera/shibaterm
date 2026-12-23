import { defineConfig } from '@playwright/test';

/**
 * Drives the built front end in plain Chromium against the real binary's
 * loopback server. run.sh owns the binary: it exports E2E_GUI_URL (origin) and
 * E2E_GUI_PAGE_URL (origin + token fragment). The first navigation must use the
 * fragment URL; the shim keeps the token in sessionStorage.
 */
const baseURL = process.env.E2E_GUI_URL;
if (!baseURL) {
  throw new Error(
    'E2E_GUI_URL is not set: run via e2e/browser/run.sh, which boots the binary and exports it',
  );
}

export default defineConfig({
  testDir: import.meta.dirname,
  outputDir: `${import.meta.dirname}/test-results`,
  timeout: 60_000,
  // One shared seeded DB behind one binary: parallel workers would race
  // the same sessions.db. Sequential until the fixture is per-worker.
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        // Chromium's sandbox is not available to root on Linux.
        launchOptions: {
          args: process.platform === 'linux' ? ['--no-sandbox'] : [],
        },
      },
    },
  ],
});
