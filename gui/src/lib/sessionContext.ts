import type { SessionContext } from '../types';
import { formatTokens } from './tokens';

/** `142k`, or `142k · 71%` when the window is known. */
export function contextLabel({ tokens, context_window }: SessionContext): string {
  const count = formatTokens(tokens);
  return context_window ? `${count} · ${Math.round((tokens / context_window) * 100)}%` : count;
}
