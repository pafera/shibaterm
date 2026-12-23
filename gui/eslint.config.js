import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import tseslint from 'typescript-eslint';
import globals from 'globals';

// Focused lint config: enforce the React Hooks rules so that every deliberate
// dependency-array choice is signed off explicitly. We intentionally do NOT
// enable the full typescript-eslint or eslint:recommended rule sets here —
// `tsc --noEmit` (with noUnusedLocals / noUnusedParameters / strict) already
// covers that ground, and layering the stylistic rules on top would bury the
// hooks signal in unrelated noise.
//
// The exceptions are rules that catch a failure `tsc` provably cannot see: an
// unawaited promise, and an interactive element reachable only by mouse. Both
// are enabled below with the reason stated at the rule.
export default tseslint.config(
  { ignores: ['dist', 'coverage', 'target', 'node_modules'] },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parser: tseslint.parser,
      ecmaVersion: 2021,
      sourceType: 'module',
      globals: { ...globals.browser },
      // Type information, needed only by `no-floating-promises` below. The
      // project service resolves each file's tsconfig on demand, so files
      // outside `tsconfig.json`'s `include` (vite.config.ts) still lint.
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
      'jsx-a11y': jsxA11y,
      '@typescript-eslint': tseslint.plugin,
    },
    rules: {
      // rules-of-hooks: error, exhaustive-deps: warn
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],

      // Every backend call is an `invoke()` promise. A release WKWebView build
      // has no console, so an unawaited rejection is not "an error in the log"
      // — it is a button that silently does nothing, which is the failure mode
      // the in-app banners exist to make visible. `tsc` cannot see it: an
      // ignored promise is a well-typed expression statement. Voiding a promise
      // deliberately (`void invoke(...)`) still satisfies the rule, so the
      // escape hatch is one keyword and reads as intent.
      '@typescript-eslint/no-floating-promises': 'error',

      // A release build runs inside WKWebView with no reachable devtools, so a
      // `console.*` call in shipped code is not "logged somewhere" — it is
      // discarded. Diagnostics that have to survive shipping go through
      // `lib/diagnosticLog`, which tees into the same per-launch session log the
      // backend writes; `logRejection` is the `.catch(console.error)`
      // replacement. Two `eslint-disable` sites remain and each states why:
      // diagnosticLog's own IPC-failed fallback, and the top-level error
      // boundary. `warn` is deliberately not used — a warning here reads as
      // acceptable, and the failure it guards against is a user reporting
      // "links stopped opening" with no artefact to show for it.
      'no-console': 'error',

      // The one channel by which bytes from inside a PTY reach the DOM is an
      // OSC title: `onTitleChange` → `set_terminal_label` → sidebar text and
      // `title=` attributes. Everything else xterm renders becomes canvas
      // pixels, not elements. Those labels are safe today only because every
      // render site is JSX text interpolation, which React escapes — and
      // `style-src 'unsafe-inline'` in the CSP means a CSS-injection sink
      // would not be contained if one appeared.
      //
      // That safety was a convention with nothing enforcing it, in a codebase whose own rule
      // is to prefer a lint or a test to a rule stated in prose. There are no current uses, so
      // the rule costs nothing today and is exactly the kind that has to predate the change it
      // guards against. Rendering a label as markup is a security decision that needs
      // sanitisation first.
      'no-restricted-syntax': [
        'error',
        {
          selector: 'JSXAttribute[name.name="dangerouslySetInnerHTML"]',
          message:
            'Terminal-sourced text (OSC titles) reaches the DOM through ordinary JSX text nodes, ' +
            'which React escapes. Rendering any of it as markup is a security decision that needs ' +
            'sanitisation first — see "Terminal text is never markup" in docs/architecture.md.',
        },
        {
          // The whole sink family, not just the one that gets written about.
          // `src/lib/htmlSinks.test.ts` is the structural gate over the same
          // set — this entry is what puts the message in the editor before
          // the test run.
          selector:
            'MemberExpression[property.name=/^(innerHTML|outerHTML|insertAdjacentHTML|createContextualFragment)$/]',
          message:
            'Assigning innerHTML bypasses React escaping. Use textContent, or a JSX text node — ' +
            'see "Terminal text is never markup" in docs/architecture.md.',
        },
      ],

      // The app drives interactive elements from non-`<button>` nodes in
      // places (tab strips, list rows), and `src/lib/aria.ts::activateOnKey`
      // exists to give those the keyboard contract a real button gets for free.
      // These rules are what checks the helper was actually applied — the
      // helper alone cannot enforce its own use.
      'jsx-a11y/click-events-have-key-events': 'error',
      'jsx-a11y/no-static-element-interactions': 'error',
      'jsx-a11y/role-supports-aria-props': 'error',
      'jsx-a11y/aria-props': 'error',
      'jsx-a11y/aria-role': 'error',
      // `no-static-element-interactions` only sees `<div>`/`<span>`. Its
      // sibling covers the nodes that already carry a non-interactive role
      // (`listitem`, `article`, the sidebar's rows), which is where the same
      // "clickable but not keyboard-activatable" defect actually lands here.
      //
      // Scoped to the pointer handlers. The default set includes `onKeyDown`,
      // which fires on every `role="dialog"` that binds Escape — the correct
      // thing for a dialog to do, and a diagnostic that would have to be
      // suppressed at five call sites to keep the rule that catches the real
      // defect: a node you can click but cannot activate from the keyboard.
      'jsx-a11y/no-noninteractive-element-interactions': [
        'error',
        { handlers: ['onClick', 'onMouseDown', 'onMouseUp'] },
      ],
      // A settings panel of unassociated labels reads to a screen reader as a
      // column of prose next to a column of unnamed controls. `depth` is raised
      // because the accessible name of a `<label>` comes from its whole
      // subtree, while the rule stops looking at 2 levels by default.
      'jsx-a11y/label-has-associated-control': ['error', { depth: 4 }],
    },
  },
  {
    // Test files don't ship in the HMR bundle, so the fast-refresh rule is noise.
    files: ['**/*.test.{ts,tsx}'],
    rules: { 'react-refresh/only-export-components': 'off' },
  },
  {
    // `.mjs` files run under node, so the browser globals above are wrong for
    // them and `console` is the correct output channel.
    //
    // No type-aware rules here: these files are outside every tsconfig, so
    // `projectService` has no program for them and `no-floating-promises` cannot
    // run. What is left is the syntax and correctness layer, which is what
    // catches the defect this block exists for — a typo'd identifier in a script
    // whose failure path nobody exercises.
    files: ['**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.node },
      parserOptions: { projectService: false },
    },
    rules: {
      'no-undef': 'error',
      'no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
);
