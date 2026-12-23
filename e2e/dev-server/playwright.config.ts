import { defineConfig } from '@playwright/test';

/**
 * Drives the vite dev server in a plain Chromium tab without the app, to test the
 * fixtures in `gui/src/lib/devMocks.ts` that `main.tsx` loads in that case.
 */
export default defineConfig({
  testDir: import.meta.dirname,
  timeout: 30_000,
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: 'http://127.0.0.1:14173',
  },
  webServer: {
    command: 'npx vite --port 14173 --strictPort --host 127.0.0.1',
    cwd: `${import.meta.dirname}/../../gui`,
    url: 'http://127.0.0.1:14173',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
