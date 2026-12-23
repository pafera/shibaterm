import { useCallback, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useShallow } from 'zustand/shallow';
import { useDomainStore } from '../../stores/domain';
import { formatError } from '../../lib/errors';
import { Helper, SectionHeader, Segmented, SettingRow, Toggle } from './controls';
import styles from '../SettingsPanel.module.css';
import type {
  MultilinePastePolicy,
  Osc52ClipboardPolicy,
  TerminalPermissionsConfig,
} from '../../types';

import { UPDATE_MANIFEST_URL, isPlaceholderOrigin } from '../../lib/updateCheck';

const OSC52_OPTIONS: { label: string; value: Osc52ClipboardPolicy }[] = [
  { label: 'Off', value: 'off' },
  { label: 'Ask', value: 'ask' },
  { label: 'Allow', value: 'allow' },
];

const MULTILINE_PASTE_OPTIONS: { label: string; value: MultilinePastePolicy }[] = [
  { label: 'Always', value: 'always' },
  { label: 'Without bracketed paste', value: 'unbracketed' },
  { label: 'Never', value: 'never' },
];

/**
 * Settings → Privacy: whether terminal output is written to disk, and whether
 * the app may talk to a non-user machine. Recording is on by default and
 * nothing else in the app disclosed that.
 *
 * Writes through immediately, unlike appearance/notification sections: the gap
 * before panel close is a gap in which recording continues.
 */
export default function PrivacySettings() {
  const {
    transcripts,
    setTranscripts,
    updates,
    setUpdates,
    terminalPermissions,
    setTerminalPermissions,
  } = useDomainStore(
    useShallow((s) => ({
      transcripts: s.transcripts,
      setTranscripts: s.setTranscripts,
      updates: s.updates,
      setUpdates: s.setUpdates,
      terminalPermissions: s.terminalPermissions,
      setTerminalPermissions: s.setTerminalPermissions,
    })),
  );
  const [error, setError] = useState<string | null>(null);

  const saveTerminalPermissions = useCallback(
    async (next: TerminalPermissionsConfig) => {
      setTerminalPermissions(next);
      setError(null);
      try {
        await invoke('save_terminal_permissions', { terminalPermissions: next });
      } catch (e) {
        setError(formatError(e));
        setTerminalPermissions(terminalPermissions);
      }
    },
    [terminalPermissions, setTerminalPermissions],
  );
  // Separate from the switch: "off" and "nothing to ask" are different facts.
  const channelConfigured = !isPlaceholderOrigin(UPDATE_MANIFEST_URL);

  const toggle = useCallback(async () => {
    const next = { ...transcripts, enabled: !transcripts.enabled };
    setTranscripts(next);
    setError(null);
    try {
      await invoke('save_transcripts', { transcripts: next });
    } catch (e) {
      setError(formatError(e));
      setTranscripts(transcripts);
    }
  }, [transcripts, setTranscripts]);

  const toggleUpdates = useCallback(async () => {
    const next = { ...updates, check_enabled: !updates.check_enabled };
    setUpdates(next);
    setError(null);
    try {
      await invoke('save_updates', { updates: next });
    } catch (e) {
      setError(formatError(e));
      setUpdates(updates);
    }
  }, [updates, setUpdates]);

  return (
    <>
      <SectionHeader title="PRIVACY" />
      <SettingRow label="Record session transcripts">
        <Toggle
          on={transcripts.enabled}
          onToggle={() => void toggle()}
          label="Record session transcripts"
        />
      </SettingRow>
      <Helper tight>
        Transcripts are the raw terminal output of each AI-tool session, kept owner-only on this
        machine. They are what the transcript viewer, cross-session search, and export read. Because
        they are raw output, anything typed or pasted into a terminal — an API key, a{' '}
        <code>.env</code> you printed — is in them. Exports and log files blank values matching
        common secret shapes; the stored transcript is verbatim.
      </Helper>
      <Helper tight>
        Turning this off stops new recording; transcripts already on disk are kept, and Storage
        below removes them. Individual projects can override this from the project panel.
      </Helper>
      <SettingRow
        label={
          channelConfigured ? (
            'Check for new versions'
          ) : (
            <>
              Check for new versions <span className={styles.rowNote}>· unavailable</span>
            </>
          )
        }
      >
        {/* Disabled while origin is the placeholder — an enabled switch here
            would claim a check runs that never does. Stored value still
            shown, not forced off: it's the preference for when a channel exists. See `isPlaceholderOrigin`. */}
        <Toggle
          on={updates.check_enabled}
          onToggle={() => void toggleUpdates()}
          disabled={!channelConfigured}
          label="Check for new versions"
        />
      </SettingRow>
      <Helper tight>
        Once a day, ShibaTerm asks one address whether a newer version exists and shows a line in
        the status bar if so. It downloads nothing, installs nothing, and sends nothing about you or
        your sessions — the request is a plain GET of a small file, with no cookies and no
        identifier. This is the only address the app is permitted to contact at all; the permission
        is compiled in and names exactly one host.
      </Helper>
      <Helper tight>
        {channelConfigured ? (
          <>
            Address: <code>{UPDATE_MANIFEST_URL}</code>
          </>
        ) : (
          <>
            No release channel is configured in this build, so no check is made whatever this switch
            says. The address is a placeholder on a reserved documentation domain.
          </>
        )}
      </Helper>
      <SectionHeader title="TERMINAL PERMISSIONS" />
      <Helper tight>
        What a program running inside a terminal pane — an AI CLI, an SSH session, anything it
        spawns — is allowed to reach outside the pane. All of it is terminal output, which is not
        the same as something you typed: any of it can be attacker- or bug-influenced.
      </Helper>
      <SettingRow label="Multi-line paste">
        <Segmented
          options={MULTILINE_PASTE_OPTIONS}
          value={terminalPermissions.confirm_multiline_paste}
          groupLabel="Multi-line paste"
          onChange={(value) =>
            void saveTerminalPermissions({ ...terminalPermissions, confirm_multiline_paste: value })
          }
        />
      </SettingRow>
      <Helper tight>
        In a shell or REPL without bracketed paste, every line of a pasted snippet runs the moment
        it arrives — a copied block of text becomes a batch of commands.{' '}
        <b>Without bracketed paste</b> asks first only where that is true; <b>Always</b> asks in
        every pane; <b>Never</b> pastes as-is.
      </Helper>
      <SettingRow label="OSC 52 clipboard writes">
        <Segmented
          options={OSC52_OPTIONS}
          value={terminalPermissions.osc52_clipboard}
          groupLabel="OSC 52 clipboard writes"
          onChange={(value) =>
            void saveTerminalPermissions({ ...terminalPermissions, osc52_clipboard: value })
          }
        />
      </SettingRow>
      <Helper tight>
        OSC 52 is the escape sequence a CLI (Claude Code&apos;s copy chord, tmux, vim&apos;s{' '}
        <code>+</code> register over SSH) uses to ask the terminal to write the system clipboard.{' '}
        <b>Off</b> drops every request. <b>Ask</b> prompts in-app the first time a pane asks, with
        an option to allow the rest of that pane&apos;s session. <b>Allow</b> writes without asking.
        Reads are always refused — nothing in a pane may read the clipboard back. A single write is
        capped at 100&nbsp;KB.
      </Helper>
      <SettingRow label="Open terminal links">
        <Toggle
          on={terminalPermissions.osc8_links_enabled}
          onToggle={() =>
            void saveTerminalPermissions({
              ...terminalPermissions,
              osc8_links_enabled: !terminalPermissions.osc8_links_enabled,
            })
          }
          label="Open terminal links"
        />
      </SettingRow>
      <Helper tight>
        Clicking a link in terminal output — an OSC 8 hyperlink or an auto-detected URL — opens it
        with the OS. Off refuses every click, whatever the scheme.
      </Helper>
      {error && (
        <div className={styles.backupStatus} data-kind="err" role="status">
          {error}
        </div>
      )}
    </>
  );
}
