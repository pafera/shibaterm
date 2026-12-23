import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { logRejection } from '../lib/diagnosticLog';
import { RemoteHostProfile } from '../types';

/**
 * Remote-host suggestions for a "New session"-style modal's Remote field:
 * hosts this install has actually run a session on (free-text history), and
 * `[[remote_hosts]]` profiles the user saved by nickname (config, with an
 * optional default directory). Failure on either is silent — the field
 * stays free text either way. Shared by `NewSessionModal` and
 * `FanOutModal`, which fetched this identically.
 */
export function useRemoteHosts(): { knownHosts: string[]; profiles: RemoteHostProfile[] } {
  const [knownHosts, setKnownHosts] = useState<string[]>([]);
  const [profiles, setProfiles] = useState<RemoteHostProfile[]>([]);
  useEffect(() => {
    let cancelled = false;
    invoke<string[]>('list_remote_hosts')
      .then((hosts) => {
        // A build without the command resolves `undefined`.
        if (!cancelled && Array.isArray(hosts)) setKnownHosts(hosts);
      })
      .catch(logRejection('list_remote_hosts'));
    invoke<RemoteHostProfile[]>('list_remote_host_profiles')
      .then((saved) => {
        if (!cancelled && Array.isArray(saved)) setProfiles(saved);
      })
      .catch(logRejection('list_remote_host_profiles'));
    return () => {
      cancelled = true;
    };
  }, []);
  return { knownHosts, profiles };
}
