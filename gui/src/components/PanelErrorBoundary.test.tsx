import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import PanelErrorBoundary from './PanelErrorBoundary';

function Bomb(): never {
  throw new Error('boom');
}

describe('PanelErrorBoundary', () => {
  // jsdom reports the error boundary's caught exception as an uncaught
  // window error on top of React's own console.error — expected noise for
  // a test that deliberately throws during render.
  const onWindowError = (e: ErrorEvent) => e.preventDefault();
  beforeEach(() => window.addEventListener('error', onWindowError));
  afterEach(() => window.removeEventListener('error', onWindowError));

  it('catches a render crash and announces the fallback', () => {
    // Expected — React logs the caught error to console.error too.
    vi.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <PanelErrorBoundary label="Settings">
        <Bomb />
      </PanelErrorBoundary>,
    );

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Settings');
  });

  it('does not take the rest of the app down with it', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <div>
        <div data-testid="terminal">a live terminal</div>
        <PanelErrorBoundary label="Settings">
          <Bomb />
        </PanelErrorBoundary>
      </div>,
    );

    expect(screen.getByTestId('terminal')).toBeInTheDocument();
  });

  it('calls onDismiss when the fallback is closed', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onDismiss = vi.fn();

    render(
      <PanelErrorBoundary label="Settings" onDismiss={onDismiss}>
        <Bomb />
      </PanelErrorBoundary>,
    );

    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
