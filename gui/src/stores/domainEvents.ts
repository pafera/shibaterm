import { Session, TabId } from '../types';
import { describeError, logDiagnostic } from '../lib/diagnosticLog';

/**
 * One-way notification channel from the domain store to whoever cares about
 * domain lifecycle events — in practice, the UI store.
 *
 * Domain actions announce *what happened to the domain*; the UI store decides
 * what that means for selection and focus. Dependencies run one way —
 * `ui → domain`, never back — because UI state is derived from domain facts
 * (resolving a tab's project needs `sessions`), while domain state is
 * derivable from the backend alone.
 *
 * **This module must not import either store.** It is the seam; importing
 * one would recreate the cycle it exists to break.
 *
 * Handlers run synchronously, in registration order, *after* the domain
 * mutation has been applied — so a handler may read the post-mutation
 * snapshot via `useDomainStore.getState()`.
 */
export type DomainEvent =
  /** A tab was added to `activeTabs` and should take focus. */
  | { type: 'tab-opened'; tabId: TabId }
  /**
   * Tabs were removed from `activeTabs`. `focus` states what should happen to
   * the focused tab, and the two policies are deliberately not the same:
   *
   * - `'keep-unless-closed'` — leave focus alone unless the focused tab was one
   *   of `removed`, in which case fall back to the last remaining tab. Used by
   *   `closeTab`, `removeProject`, `removeSession`.
   * - `{ prefer }` — move focus to `prefer` regardless of where it was, falling
   *   back to the last remaining tab if `prefer` is null or was itself removed.
   *   Used by `removeSessionTabs`, whose caller (`closeSessionImpl`) has
   *   already picked the most-recently-opened *live* tab to land on.
   */
  | {
      type: 'tabs-closed';
      removed: TabId[];
      focus: 'keep-unless-closed' | { prefer: TabId | null };
    }
  /** A project and all of its sessions were dropped from the domain store. */
  | { type: 'project-removed'; projectId: number; sessionIds: number[] }
  /** A single session was dropped from the domain store. */
  | { type: 'session-removed'; sessionId: number }
  /**
   * A session's status changed (from a backend event or a local action).
   *
   * `previous` is the exception to "no event payload carries derived data":
   * handlers read the post-mutation snapshot, in which the status being left no
   * longer exists anywhere. `undefined` when the store did not hold the session
   * — the mutation was a no-op and nothing transitioned.
   */
  | {
      type: 'session-status-changed';
      sessionId: number;
      status: Session['status'];
      previous: Session['status'] | undefined;
    };

type DomainEventHandler = (event: DomainEvent) => void;

const handlers = new Set<DomainEventHandler>();

/**
 * Register a handler. Returns an unsubscribe function.
 *
 * Subscription happens at module scope in `stores/ui.ts`, so importing the UI
 * store wires the two together. A consumer that imports only the domain
 * store gets no UI reaction — the intended decoupling, not a bug.
 */
export function subscribeToDomainEvents(handler: DomainEventHandler): () => void {
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}

/**
 * Announce a domain event. A throwing handler is logged and skipped, not
 * allowed to abort the emit: the mutation already applied, so unwinding here
 * would leave the store updated and remaining handlers un-run.
 */
export function emitDomainEvent(event: DomainEvent): void {
  for (const handler of handlers) {
    try {
      handler(event);
    } catch (err) {
      logDiagnostic('domain_event_handler_failed', {
        domainEvent: event.type,
        error: describeError(err),
      });
    }
  }
}
