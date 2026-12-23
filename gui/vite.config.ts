// `vitest/config`, not `vite`: the `test` block below is Vitest's, and only
// this entry point's `defineConfig` types it. Under the plain `vite` import the
// whole config object failed to match `UserConfig` and every error in this file
// — including the missing node types — went unreported, because `tsc --noEmit`
// does not follow project references and nothing else type-checked it. See the
// `typecheck` script in package.json.
import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// The host's IPC is a loopback HTTP+WebSocket server inside the shibaterm process, so a build
// aliases every `@tauri-apps/*` import to a shim under `src/host/`. The dev server and vitest
// keep the real packages: the dev server answers calls from `src/lib/devMocks.ts`, and the tests
// use `vi.mock`. `tsc` also resolves the real packages, so shim signatures must stay compatible
// with them.
const hostAliases = [
  { find: '@tauri-apps/api/core', replacement: '/src/host/core.ts' },
  { find: '@tauri-apps/api/event', replacement: '/src/host/event.ts' },
  { find: '@tauri-apps/api/webview', replacement: '/src/host/webview.ts' },
  { find: '@tauri-apps/api/window', replacement: '/src/host/window.ts' },
  { find: '@tauri-apps/api/app', replacement: '/src/host/app.ts' },
  { find: '@tauri-apps/api/path', replacement: '/src/host/path.ts' },
  { find: '@tauri-apps/api/dpi', replacement: '/src/host/dpi.ts' },
  { find: '@tauri-apps/api/mocks', replacement: '/src/host/mocks.ts' },
  { find: '@tauri-apps/plugin-dialog', replacement: '/src/host/dialog.ts' },
  { find: '@tauri-apps/plugin-clipboard-manager', replacement: '/src/host/clipboard.ts' },
  { find: '@tauri-apps/plugin-notification', replacement: '/src/host/notification.ts' },
  { find: '@tauri-apps/plugin-opener', replacement: '/src/host/opener.ts' },
];

// Not `async`: nothing here awaits, and the promise-returning overload is the
// one whose type error hid every other error in this file.
export default defineConfig(({ command }) => ({
  plugins: [react()],
  ...(command === 'build' ? { resolve: { alias: hostAliases } } : {}),
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
  },
  // Anything matching a prefix here is inlined verbatim into the shipped
  // bundle, so a prefix is a standing promise to ship every variable that
  // happens to carry it — a stray `VITE_ANTHROPIC_API_KEY` in a build shell
  // would end up in every user's copy. `TAURI_ENV_*` is build metadata Tauri
  // sets itself and holds no secrets. `VITE_` is absent because nothing under
  // `src/` reads `import.meta.env`; keep it that way, and expose a specific
  // value by naming it exactly in `define` rather than by reopening a
  // namespace anyone's environment can populate.
  envPrefix: ['TAURI_ENV_*'],
  // The one specific value, named exactly, as the comment above prescribes.
  //
  // `__SHIBATERM_SOAK__` is the soak-run flag read by `hooks/useSoakVitals.ts`.
  // It goes through `define` rather than through a new env prefix precisely
  // because of the rule above: a prefix is a standing promise to ship every
  // variable that happens to carry it, and this needs exactly one. Absent from
  // the environment it compiles to the literal `false`, so the sampler and the
  // WebGL ceiling probe are dead code that esbuild drops from a shipped bundle
  // — which matters, because that probe deliberately allocates contexts until
  // the platform refuses and must never run on a path a user is on.
  define: {
    __SHIBATERM_SOAK__: JSON.stringify(
      process.env.SHIBATERM_SOAK === '1' || process.env.SHIBATERM_SOAK === 'true',
    ),
  },
  build: {
    target: 'chrome105',
    minify: !process.env.TAURI_ENV_DEBUG ? 'esbuild' : false,
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
    rollupOptions: {
      output: {
        // Split the terminal emulator out of the app chunk.
        //
        // There is no download here — the bundle is read off local disk — so
        // this is not about transfer. It is about the two costs that remain:
        // the whole bundle is parsed on the WebView's main thread at every
        // launch *and* at every watchdog reload, and a single chunk gives no
        // way to see which half is growing. `@xterm/*` is ~half the bytes and
        // changes only when the dependency is upgraded, so separating it makes
        // the app's own size a number `../scripts/check-bundle-size.mjs` can hold
        // a line on.
        //
        // The search addon is excluded by name, and that exclusion is the
        // point rather than a detail: it is loaded on first Cmd+F (see
        // `TerminalInstance.loadSearchAddon`), Rollup gives a dynamic import
        // its own chunk, and folding it into `xterm` here would pull it
        // straight back into the launch parse this defers it out of.
        manualChunks(id: string) {
          if (id.includes('node_modules/@xterm/addon-search')) return undefined;
          if (id.includes('node_modules/@xterm/')) return 'xterm';
          return undefined;
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/setupTests.ts'],
    exclude: configDefaults.exclude,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov', 'json-summary'],
      // Instrument every file the `include` glob names, not only the ones a
      // test imports: an unimported module otherwise has no weight at all.
      all: true,
      include: ['src/**/*.{ts,tsx}'],
      // Entry points and type-only modules: `main.tsx` mounts React and would
      // need a DOM harness to execute, and `types.ts` compiles to nothing, so
      // both only distort the denominator.
      exclude: ['src/main.tsx', 'src/types.ts', 'src/vite-env.d.ts', 'src/setupTests.ts'],
      // Floors, not targets: each sits a point or two under what the tree
      // measures. Raise one when a run clears it comfortably. They are per
      // directory, so a directory that regresses fails on its own line. A glob
      // also counts subdirectories, unlike the text reporter's directory row.
      thresholds: {
        statements: 80,
        branches: 74,
        functions: 76,
        lines: 81,
        'src/lib/**': { statements: 92, branches: 90, functions: 93, lines: 93 },
        'src/stores/**': { statements: 92, branches: 87, functions: 89, lines: 93 },
        'src/hooks/**': { statements: 82, branches: 73, functions: 84, lines: 83 },
        'src/components/**': { statements: 71, branches: 64, functions: 65, lines: 72 },
        // Tighter floors for the components that own destructive actions, spawn
        // arguments and lifecycle branches.
        'src/components/{TerminalTab,NewSessionModal,ImportConfirmModal,FanOutModal,Trends,Overview,DetailPanel}.tsx':
          { statements: 89, branches: 82, functions: 86, lines: 92 },
        'src/components/detail/{ProjectDetail,PromptQueue,SessionTimeline}.tsx': {
          statements: 94,
          branches: 85,
          functions: 97,
          lines: 97,
        },
        'src/components/settings/BackupSettings.tsx': {
          statements: 99,
          branches: 86,
          functions: 99,
          lines: 99,
        },
        'src/components/detail/SessionGitPanel.tsx': {
          statements: 70,
          branches: 50,
          functions: 55,
          lines: 70,
        },
        'src/components/UndoBanner.tsx': {
          statements: 96,
          branches: 88,
          functions: 90,
          lines: 96,
        },
        'src/components/detail/SessionDetail.tsx': {
          statements: 96,
          branches: 83,
          functions: 92,
          lines: 96,
        },
        'src/hooks/{useSplitPane,useStartShellTab}.ts': {
          statements: 96,
          branches: 88,
          functions: 90,
          lines: 96,
        },
        'src/components/CommandPalette/useCommandPaletteItems.ts': {
          statements: 96,
          branches: 84,
          functions: 90,
          lines: 96,
        },
      },
    },
  },
}));
