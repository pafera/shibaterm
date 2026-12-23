// `@tauri-apps/api/mocks` reduced to inert stubs. Only the dev harness
// imports this (`lib/devMocks.ts`, behind `import.meta.env.DEV` and the
// absence of `window.__TAURI_INTERNALS__`); under the shipped bundle the
// real `mockIPC` would install `window.__TAURI_INTERNALS__` and re-enable
// the real packages' invoke path, which this shim replaces. These stubs
// record nothing and touch nothing: `setupDevMocks` is dormant whenever
// the host shim is live, because the guard that calls it checks
// `__TAURI_INTERNALS__`, which the shim never sets.

export interface MockIPCOptions {
  shouldMockEvents?: boolean;
}

type MockIPCBody = (cmd: string, payload?: unknown) => unknown;

export function mockIPC(_cb: MockIPCBody, _options?: MockIPCOptions): void {}

export function mockWindows(..._labels: string[]): void {}

export function mockAndroid(..._args: unknown[]): void {}

export function mockConvertFileSrc(_osName: string): void {}

export function clearMocks(): void {}
