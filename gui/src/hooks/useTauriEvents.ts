import { usePtyDeliveryEvents } from './usePtyDeliveryEvents';
import { useSessionStateEvents } from './useSessionStateEvents';
import { usePromptQueueEvents } from './usePromptQueueEvents';
import { useNotificationEvents } from './useNotificationEvents';
import { useMonitorHeartbeat } from './useMonitorHeartbeat';

// Re-exported so the existing import path (`../hooks/useTauriEvents`) keeps
// working for every consumer outside this hook — `TerminalTab`, `Overview`,
// and their tests — none of which need to know these moved to `./ptyDelivery`.
export {
  deliverPtyChunkSafely,
  registerTerminal,
  terminalRegistry,
  terminalSnapshotRegistry,
  terminalFocusRegistry,
  type TerminalWrite,
  type TerminalHandles,
} from './ptyDelivery';

/**
 * Subscribe this window to every backend event stream, once, for its life.
 *
 * One hook per event family — PTY delivery, session/terminal state, the
 * prompt queue, in-app notifications, and monitor heartbeat — each owning
 * its own `listen()` calls and cleanup via `useTauriListenerEffect`. This
 * function is composition only: a single 350+ line effect body used to wire
 * all of it at once, which is what made the PTY-credit, config-adoption and
 * unchanged-title fixes hard to review in isolation from everything else
 * this subscribes to.
 */
export function useTauriEvents(): void {
  usePtyDeliveryEvents();
  useSessionStateEvents();
  usePromptQueueEvents();
  useNotificationEvents();
  useMonitorHeartbeat();
}
