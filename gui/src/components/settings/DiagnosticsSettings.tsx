import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { WEBGL_CONTEXT_CEILING, MAX_MOUNTED_TERMINALS } from '../../lib/mountedTabs';
import { heapSample, HEAP_FRACTION_LIMIT } from '../../lib/rendererVitals';
import { webglContextStats } from '../../hooks/useWebglRenderer';
import { logRejection } from '../../lib/diagnosticLog';
import { formatError } from '../../lib/errors';
import { formatInteger } from '../../lib/intl';
import type { DiscoveryScanStats } from '../../types';
import { Helper, SectionHeader, SettingRow } from './controls';

/**
 * Live view of the two WKWebView limits this app is bounded by: WebGL
 * contexts evicted past a platform ceiling (blank-black background tabs) and
 * WebContent memory-kills over long uptime.
 *
 * Reads only — `probeWebglCeiling` (which allocates until refused) is not
 * used here; this shows the live count against the assumed ceiling instead.
 * Missing `performance.memory` reports as "not exposed", never as zero.
 */

/** How often the live numbers refresh while the section is on screen. */
const SAMPLE_INTERVAL_MS = 2000;

function formatMiB(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MiB`;
}

export default function DiagnosticsSettings() {
  const [tick, setTick] = useState(0);
  const [logPathError, setLogPathError] = useState<string | null>(null);
  // Read once on mount: the figure only changes after a scan, and a scan only
  // runs at startup or on an explicit rescan.
  const [scanStats, setScanStats] = useState<DiscoveryScanStats | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setTick((t) => t + 1), SAMPLE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    invoke<DiscoveryScanStats | null>('get_discovery_scan_stats')
      .then(setScanStats)
      .catch((err) => {
        logRejection('get_discovery_scan_stats')(err);
      });
  }, []);

  void tick; // dependency-free "re-read the module counters" — not React state, nothing notifies on change
  const contexts = webglContextStats();
  const heap = heapSample();

  return (
    <>
      <SectionHeader title="DIAGNOSTICS" />
      <Helper>
        The two renderer limits this app is bounded by. Both are read-only samples — nothing here
        allocates anything.
      </Helper>

      <SettingRow label="WebGL contexts">
        <span>
          {contexts.live} / {WEBGL_CONTEXT_CEILING}
          {contexts.heldInGrace > 0 ? ` (${contexts.heldInGrace} held)` : ''}
        </span>
      </SettingRow>
      <Helper tight>
        Past the ceiling WKWebView evicts the oldest context and that pane renders blank-black. At
        most {MAX_MOUNTED_TERMINALS} terminals stay mounted, and only visible panes hold a context.
      </Helper>

      <SettingRow label="JS heap">
        <span>
          {heap === null
            ? 'not exposed'
            : `${formatMiB(heap.usedBytes)} / ${formatMiB(heap.limitBytes)} (${Math.round(
                heap.fraction * 100,
              )}%)`}
        </span>
      </SettingRow>
      <Helper tight>
        {heap === null
          ? 'This engine does not expose `performance.memory`. Absent rather than zero — an unmeasured number must not look like a measurement.'
          : `A soak run fails past ${Math.round(HEAP_FRACTION_LIMIT * 100)}%. This counts the JS heap only; xterm's canvas and WebGL allocations are not in it, so the process is always closer to its real limit than this says.`}
      </Helper>

      <SettingRow label="Session log">
        <button
          type="button"
          onClick={() => {
            setLogPathError(null);
            invoke('reveal_app_file', { which: 'log_dir' }).catch((err) => {
              setLogPathError(formatError(err));
              logRejection('reveal_app_file')(err);
            });
          }}
        >
          Reveal…
        </button>
      </SettingRow>
      <Helper tight>
        {logPathError ??
          'One file per launch. A release WKWebView build has no console, so this is where renderer diagnostics go.'}
      </Helper>

      <SettingRow label="Last session scan">
        <span>
          {scanStats === null
            ? 'no scan yet'
            : `${formatInteger(scanStats.duration_ms)} ms · ${formatInteger(
                scanStats.skipped,
              )} unchanged file${scanStats.skipped === 1 ? '' : 's'} skipped`}
        </span>
      </SettingRow>
      <Helper tight>
        {scanStats === null
          ? 'Discovery has not completed a scan yet.'
          : `${formatInteger(scanStats.imported)} imported, ${formatInteger(
              scanStats.failed,
            )} failed. ${formatInteger(
              scanStats.tracked_files,
            )} files tracked — the per-file cursor skips an unchanged file without re-reading it.`}
      </Helper>
    </>
  );
}
