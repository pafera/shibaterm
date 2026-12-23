/**
 * Imports every source module, so none of them can sit outside the coverage
 * denominator.
 *
 * The v8 provider gives a module no test ever imported `statements.total = 0`,
 * which is not "0% covered" — it is *no weight at all* in any average. Fifteen
 * live modules were in that state, all fourteen components `App.tsx` reaches
 * through `React.lazy` among them: the whole Settings panel, CloseSessionConfirm,
 * ColorPicker, TutorialOverlay, roughly 2,100 lines including the transcript
 * toggle, budgets and dormancy. `coverage.all` does not rescue them under this
 * provider — measured, identical totals with and without it — so the only thing
 * that puts a module in the denominator is importing it.
 *
 * That inverted the gate the floors exist to be: the first honest test for
 * `SettingsPanel` *lowered* every number and failed CI, while leaving it
 * untested kept them green. The floors in `vite.config.ts` were re-baselined
 * against the denominator this file creates, in the commit that added it.
 *
 * It asserts something real besides: a module that throws while evaluating its
 * top level fails here, which no other test would catch for a lazily-loaded one
 * until a user opened the panel.
 */
import { describe, expect, it } from 'vitest';

// Eager: false so each module is its own dynamic import and one failure names
// the file that failed. Test files themselves are excluded — importing a suite
// from a suite would re-register its cases.
const modules = import.meta.glob(['./**/*.{ts,tsx}'], { eager: false }) as Record<
  string,
  () => Promise<unknown>
>;

/** Files coverage excludes, plus the tests and their fixtures. */
const SKIP = /(\.test\.tsx?$|\/setupTests\.ts$|\/main\.tsx$|\/types\.ts$|vite-env\.d\.ts$)/;

const paths = Object.keys(modules)
  .filter((p) => !SKIP.test(p))
  .sort();

describe('every source module is in the coverage denominator', () => {
  it('finds modules to import', () => {
    // A glob that silently matched nothing would make this file a no-op and
    // let the denominator quietly shrink back.
    expect(paths.length).toBeGreaterThan(100);
  });

  // Several hundred dynamic imports in one run; under parallel test load this
  // can outrun the default 5s per-test timeout even with nothing actually
  // wrong (see the canvas stub in setupTests.ts for the other half of that).
  it.each(paths)(
    '%s evaluates',
    async (path) => {
      const mod = await modules[path]();
      expect(mod).toBeTruthy();
    },
    20_000,
  );
});
