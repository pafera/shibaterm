import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { DEFAULT_APPEARANCE } from './types';
import { applyAppearanceTheme } from './uiTheme';
import { describeError, logDiagnostic } from './lib/diagnosticLog';
import './styles/global.css';
import styles from './main.module.css';

// Minimal error boundary so a render-time exception shows an actionable
// fallback, not a blank window. Recorded in the session log — the only
// channel a shipped WKWebView build has.
interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

class AppErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: unknown, info: unknown): void {
    logDiagnostic('app_crashed', {
      error: describeError(error),
      componentStack: String((info as { componentStack?: string })?.componentStack ?? info),
    });
    // Worth a clickable component stack in DevTools; fires at most once per launch.
    // eslint-disable-next-line no-console
    console.error('App crashed:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" className={styles.crash}>
          <div className={styles.crashTitle}>Something went wrong — please reload.</div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className={styles.crashButton}
          >
            Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// React.StrictMode intentionally omitted because xterm.js is imperative and
// stateful — a terminal's cursor, scrollback and PTY sink are the outside
// world, not derived UI, so StrictMode's mount-then-unmount-then-mount is
// wrong for it.
applyAppearanceTheme(DEFAULT_APPEARANCE);

// `npm run dev` opened in a plain browser has no `__TAURI_INTERNALS__`, so the
// first `invoke()` throws before anything paints. Dynamic import behind both
// checks, not a static one: `import.meta.env.DEV` folds to `false` in a
// production build and Rollup drops the whole branch — including this
// module's fixture strings — rather than just skipping it at runtime.
async function bootstrap() {
  if (import.meta.env.DEV && !('__TAURI_INTERNALS__' in window)) {
    const { setupDevMocks } = await import('./lib/devMocks');
    setupDevMocks();
  }
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>,
  );
}
void bootstrap();
