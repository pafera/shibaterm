import { Component, type ReactNode } from 'react';
import { describeError, logDiagnostic } from '../lib/diagnosticLog';
import styles from './PanelErrorBoundary.module.css';

interface Props {
  children: ReactNode;
  /** Named in the crash log and the fallback's message — e.g. "Settings". */
  label: string;
  /** Closes the panel. Without one, "Close" just clears the boundary in place. */
  onDismiss?: () => void;
}

interface State {
  hasError: boolean;
}

/**
 * Scopes a render crash to one overlay/settings/digest panel instead of
 * `main.tsx`'s app-wide boundary, whose fallback replaces every mounted
 * `TerminalTab` — including live PTYs unrelated to the panel that broke.
 */
export default class PanelErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: unknown, info: unknown): void {
    logDiagnostic('panel_crashed', {
      panel: this.props.label,
      error: describeError(error),
      componentStack: String((info as { componentStack?: string })?.componentStack ?? info),
    });
    // eslint-disable-next-line no-console
    console.error(`${this.props.label} crashed:`, error, info);
  }

  private close = (): void => {
    this.setState({ hasError: false });
    this.props.onDismiss?.();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" className={styles.crash}>
          <div className={styles.crashTitle}>{this.props.label} hit a problem.</div>
          <button type="button" onClick={this.close} className={styles.crashButton}>
            Close
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
