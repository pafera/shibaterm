import '@testing-library/jest-dom';

// Node 25+ ships its own Web Storage globals, and without `--localstorage-file`
// its `localStorage` is an inert object with no `setItem`. Vitest's jsdom
// environment lets that global shadow jsdom's working Storage, so every
// persisted preference (recent actions, the update-check clock) is undefined
// under test. Put jsdom's own Storage back.
const storageHost = globalThis as unknown as {
  jsdom?: { window: Window };
  localStorage?: Partial<Storage>;
  sessionStorage?: Partial<Storage>;
};
const jsdomWindow = storageHost.jsdom?.window;
for (const name of ['localStorage', 'sessionStorage'] as const) {
  if (jsdomWindow && typeof storageHost[name]?.setItem !== 'function') {
    Object.defineProperty(globalThis, name, {
      value: jsdomWindow[name],
      configurable: true,
      writable: true,
    });
  }
}

// jsdom has no canvas backend: HTMLCanvasElement.prototype.getContext is
// unimplemented and logs an error to the console on every call. Under
// parallel test load that noise (and whatever it costs per call) was enough
// to push coverageDenominator.test.ts's several-hundred-module import past
// its timeout — both it and this stub's target pass in isolation. A minimal
// stub removes the unimplemented-call path entirely; individual tests that
// need real 2D/WebGL drawing behaviour still install their own mock.
if (typeof HTMLCanvasElement !== 'undefined') {
  HTMLCanvasElement.prototype.getContext = (() =>
    null) as typeof HTMLCanvasElement.prototype.getContext;
}
