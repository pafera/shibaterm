import { useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useUiStore } from '../stores/ui';
import { logDiagnostic } from '../lib/diagnosticLog';
import { formatError } from '../lib/errors';
import {
  HeartbeatPayload,
  MonitorDeadPayload,
  degradedBannerBody,
  isDegraded,
  monitorDeadBannerBody,
  staleThresholdMs,
} from '../lib/heartbeat';
import {
  HEARTBEAT_STALE_CADENCE_MULTIPLE,
  HEARTBEAT_STALE_FALLBACK_MS,
  RENDERER_HEARTBEAT_MS,
} from '../lib/runtimeConstants';
import { useTauriListenerEffect } from './useTauriListenerEffect';

const HEARTBEAT_CHECK_INTERVAL_MS = 2_000;

// Consecutive failing ticks before we tell the user tracking is degraded. The
// monitor keeps beating through transient errors (a DB-busy tick isn't
// death), so a monitor failing *every* tick (deleted DB, full disk,
// permissions) beats perfectly regularly — only the error count catches it.
// 5 ticks is ~10s of sustained failure at the active cadence.
const HEARTBEAT_DEGRADED_ERRORS = 5;

/**
 * Monitor-loop liveness, both directions: this window pings the backend
 * (`renderer_heartbeat`, watched by the native watchdog) and listens for the
 * backend's own beat (`monitor_heartbeat`, `monitor_dead`), raising a
 * stale/degraded/dead banner from silence or a sustained error run.
 */
export function useMonitorHeartbeat(): void {
  const { removeInAppNotification } = useUiStore.getState();

  // Last heartbeat timestamp and the id of any displayed stale-monitor
  // banner, so it can be dismissed the moment beats resume.
  const lastHeartbeatRef = useRef<number>(Date.now());
  const staleBannerIdRef = useRef<number | null>(null);
  const appStartedAtRef = useRef<number>(Date.now());
  // Threshold for "no beats at all", re-derived from the cadence each beat
  // reports. Starts at the fallback before the first beat lands.
  const staleThresholdRef = useRef<number>(HEARTBEAT_STALE_FALLBACK_MS);
  // Id of the degraded banner ("beats fine, every tick failing"); tracked
  // separately from the stale one since they're raised/cleared by different signals.
  const degradedBannerIdRef = useRef<number | null>(null);
  // Set once the backend reports the monitor loop exited for good. Silence
  // alone can't distinguish "wedged" from "gone", and the two want opposite
  // remedies: until this is set, the stale banner offers Retry (wakes an
  // idle-sleeping monitor); once set, that action is withdrawn since
  // `wake_monitor` provably cannot help a dead loop.
  const monitorDeadRef = useRef<boolean>(false);

  useTauriListenerEffect((register) => {
    // Monitor heartbeat: a beat proves the loop is alive, not that it's
    // working. `cadence_ms` re-arms the staleness threshold (so a
    // backgrounded app's 10s idle cadence isn't judged against a 2s one);
    // `error_count` raises the degraded banner once failures are sustained —
    // the only signal that catches a monitor failing every tick, since that
    // still beats perfectly regularly.
    register<HeartbeatPayload>('monitor_heartbeat', (event) => {
      const { error_count, last_error, cadence_ms } = event.payload;
      lastHeartbeatRef.current = Date.now();
      staleThresholdRef.current = staleThresholdMs(
        cadence_ms,
        HEARTBEAT_STALE_CADENCE_MULTIPLE,
        HEARTBEAT_STALE_FALLBACK_MS,
      );

      // Beats are flowing, so whatever raised the stale banner is over.
      const staleId = staleBannerIdRef.current;
      if (staleId !== null) {
        staleBannerIdRef.current = null;
        removeInAppNotification(staleId);
      }

      const degradedId = degradedBannerIdRef.current;
      if (isDegraded(error_count, HEARTBEAT_DEGRADED_ERRORS)) {
        // Once per episode, not once per beat: `kind: 'error'` banners never
        // auto-dismiss, so re-pushing every two seconds would make a
        // dismissed banner impossible to get rid of.
        if (degradedId !== null) return;
        // pushInAppNotification returns the newly-assigned id; use it
        // directly rather than reading `list[list.length - 1]`, which the
        // cap can splice from the head and hand back the wrong banner.
        degradedBannerIdRef.current = useUiStore.getState().pushInAppNotification({
          kind: 'error',
          title: 'Session tracking degraded',
          body: degradedBannerBody(error_count, last_error),
          session_id: 0,
          pane_id: null,
        });
      } else if (degradedId !== null) {
        // Fires the moment the monitor recovers; clearing the ref re-arms
        // the banner for a future episode. No-op if already dismissed.
        degradedBannerIdRef.current = null;
        removeInAppNotification(degradedId);
      }
    });

    // The monitor supervisor exhausted its restart budget — the one state
    // the staleness timer can't diagnose alone (silence looks identical
    // whether sleeping, wedged, or gone), so the backend says so explicitly, once.
    register<MonitorDeadPayload>('monitor_dead', (event) => {
      monitorDeadRef.current = true;
      const { restarts, last_error } = event.payload;
      const ui = useUiStore.getState();
      // Any existing monitor banner now describes a condition we're past.
      for (const id of [staleBannerIdRef.current, degradedBannerIdRef.current]) {
        if (id !== null) ui.removeInAppNotification(id);
      }
      staleBannerIdRef.current = null;
      degradedBannerIdRef.current = null;
      ui.pushInAppNotification({
        kind: 'error',
        title: 'Session tracking stopped',
        body: monitorDeadBannerBody(restarts, last_error),
        session_id: 0,
        pane_id: null,
      });
      // Not tracked in a ref: no recovery signal would ever dismiss it, so it stays until the user does.
    });

    // Poll for staleness. Two safeguards: only complain once the app itself
    // has been up longer than the threshold (skip the boot window before the
    // first beat), and only push once per episode (dedup via staleBannerIdRef).
    // The App-level 6s auto-dismiss can remove our banner before heartbeats
    // resume; if the tracked id is gone from the list, clear the ref so the
    // next tick re-pushes.
    const checkTimer = window.setInterval(() => {
      const now = Date.now();
      const threshold = staleThresholdRef.current;
      const trackedId = staleBannerIdRef.current;
      if (trackedId !== null) {
        const stillShown = useUiStore.getState().inAppNotifications.some((n) => n.id === trackedId);
        if (!stillShown) staleBannerIdRef.current = null;
      }
      if (now - appStartedAtRef.current < threshold) return;
      if (now - lastHeartbeatRef.current < threshold) return;
      if (staleBannerIdRef.current !== null) return;
      const dead = monitorDeadRef.current;
      // pushInAppNotification returns the newly-assigned id — dismiss the
      // *exact* banner later without relying on list position, which the
      // banner cap can shift by splicing from the head.
      staleBannerIdRef.current = useUiStore.getState().pushInAppNotification({
        kind: 'error',
        title: dead ? 'Session tracking stopped' : 'Session tracking paused',
        // Two states produce silence with opposite remedies, so the cheap one
        // comes first: an idle-sleeping monitor beats within a tick of being
        // woken. Restart costs every live session/shell tab, so it's second —
        // and dropped entirely once `monitor_dead` confirms waking can't help.
        body: dead
          ? 'The session monitor stopped after repeated failures and will not recover on its own. Restart the app to resume tracking; your sessions keep running until then.'
          : 'No heartbeat from the session monitor. Retry to wake it — if it stays quiet, restart the app.',
        session_id: 0,
        pane_id: null,
        ...(dead ? {} : { action: 'wake-monitor' as const }),
      });
    }, HEARTBEAT_CHECK_INTERVAL_MS);

    // Renderer liveness ping. Fire once immediately so a freshly (re)loaded renderer checks in
    // without waiting a full interval, then on a fixed cadence.
    const sendHeartbeat = () => {
      // Logged, not notified: this fires every few seconds, and the condition it reports
      // already has a consumer.
      invoke('renderer_heartbeat').catch((err) =>
        logDiagnostic('renderer_heartbeat_failed', { detail: formatError(err) }),
      );
    };
    sendHeartbeat();
    const heartbeatTimer = window.setInterval(sendHeartbeat, RENDERER_HEARTBEAT_MS);

    return () => {
      window.clearInterval(checkTimer);
      window.clearInterval(heartbeatTimer);
    };
  });
}
