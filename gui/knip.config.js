/**
 * Dead-code check: finds files and exports that nothing imports, which
 * `tsc --noUnusedLocals` cannot see. Anything unreachable from an entry is
 * reported, so a file that is only run directly has to be named here.
 */
export default {
  // Only the entries knip's Vite plugin does not already infer: it finds
  // `src/main.tsx`, `vite.config.ts`, `eslint.config.js` and `src/setupTests.ts`
  // on its own, and reports a redundant pattern as a configuration hint.
  entry: [
    // The suite. Test files import production modules, so they are entries
    // rather than project files; a helper used only by tests is still used.
    'src/**/*.test.{ts,tsx}',
  ],
  // Used by the Playwright suites in `../e2e`.
  ignoreDependencies: ['@playwright/test', '@axe-core/playwright'],
  project: ['src/**/*.{ts,tsx}'],
};
