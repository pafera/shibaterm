import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { resolveClickTarget } from '../lib/notifications';
import { useTauriListenerEffect } from './useTauriListenerEffect';
import type { AppNotificationPayload, NotificationClickedPayload } from '../types';

/** In-app banners: a backend-raised notification, and a desktop-notification click. */
export function useNotificationEvents(): void {
  const { pushInAppNotification } = useUiStore.getState();

  useTauriListenerEffect((register) => {
    register<AppNotificationPayload>('app_notification', (event) => {
      // A budget alert names a dollar figure with no breakdown behind it. That's a frontend
      // destination, and the backend has no opinion about overlays.
      const action = event.payload.kind === 'budget' ? ('open-digest' as const) : undefined;
      pushInAppNotification({ ...event.payload, action });
    });

    // Desktop notification clicked: route to the originating session — reopen its tab when
    // live, land on its DetailPanel when ended. Stale banners for the session are dismissed
    // too.
    register<NotificationClickedPayload>('notification_clicked', (event) => {
      const { session_id } = event.payload;
      const domain = useDomainStore.getState();
      const target = resolveClickTarget(session_id, domain.sessions);
      if (!target) return;
      const ui = useUiStore.getState();
      // setSelection first: computeVisibleTabs re-filters by project on
      // selection change, so the project view must switch before openTab runs.
      ui.setSelection({ kind: 'session', id: target.sessionId });
      if (target.action === 'open-tab') {
        domain.openTab(target.sessionId);
      }
      for (const n of ui.inAppNotifications) {
        if (n.session_id === target.sessionId) ui.removeInAppNotification(n.id);
      }
    });
  });
}
