import { describe, it, expect } from 'vitest';
// `src/tsconfig.json` deliberately excludes node ambient types — the app runs
// in a WebView, and pulling `@types/node` globally makes `setTimeout` return
// `NodeJS.Timeout` inside browser code. This one test needs `process` and a
// handful of node modules at runtime, so declare only what it reads.
// @ts-ignore -- see above
import { readFileSync } from 'node:fs';
// @ts-ignore -- see above
import { fileURLToPath } from 'node:url';
// @ts-ignore -- see above
import { dirname, resolve } from 'node:path';

declare const process: { versions: { node: string } };

/**
 * `@types/node` major must equal the Node major running the tests.
 *
 * When they drift, no compile error catches it: `@types/node@26` compiles
 * cleanly under Node 22, and a type asserting a Node-22 API's shape can
 * silently disagree with what the runtime returns.
 *
 * Reads the tree's own `package.json` rather than resolving `require`, so the
 * failure names the manifest a developer would edit.
 */
describe('@types/node major matches process.versions.node major', () => {
  it('agrees on the runtime that just ran the test', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const pkgPath = resolve(here, '../../package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
      devDependencies?: Record<string, string>;
      dependencies?: Record<string, string>;
    };
    const declared = pkg.devDependencies?.['@types/node'] ?? pkg.dependencies?.['@types/node'];
    expect(declared, '`@types/node` is not declared in package.json').toBeTruthy();

    // `^26.3.0` → 26. The leading `^`/`~`/`>=` is dropped; a bare exact
    // version works too.
    const declaredMajor = Number((declared as string).replace(/^[\^~>=<\s]*/, '').split('.')[0]);
    const runtimeMajor = Number(process.versions.node.split('.')[0]);

    expect(declaredMajor, `parse ${declared!}`).toBeGreaterThan(0);
    expect(runtimeMajor).toBeGreaterThan(0);
    expect(declaredMajor).toBe(runtimeMajor);
  });
});
