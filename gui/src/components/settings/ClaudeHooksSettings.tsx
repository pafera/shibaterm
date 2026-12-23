import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { formatError } from '../../lib/errors';
import { logRejection } from '../../lib/diagnosticLog';
import type { ClaudeHooksStatus } from '../../types';
import { Helper } from './controls';
import styles from '../SettingsPanel.module.css';

/**
 * Opt-in Claude Code `Notification`/`Stop` hooks. Nothing touches
 * `~/.claude/settings.json` until the user has seen the exact change and
 * pressed Install; Remove takes out only ShibaTerm's entries.
 */

const STATUS_TEXT: Record<NonNullable<ClaudeHooksStatus['status']>, string> = {
  installed: 'Installed',
  outdated: 'Installed for a different shibaterm-cli — reinstall to update',
  not_installed: 'Not installed',
};

export default function ClaudeHooksSettings() {
  const [hooks, setHooks] = useState<ClaudeHooksStatus | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    invoke<ClaudeHooksStatus>('get_claude_hooks_status')
      .then((result) => {
        if (!cancelled) setHooks(result);
      })
      .catch(logRejection('get_claude_hooks_status'));
    return () => {
      cancelled = true;
    };
  }, []);

  const change = async (install: boolean) => {
    setError(null);
    try {
      setHooks(
        await (install
          ? invoke<ClaudeHooksStatus>('install_claude_hooks')
          : invoke<ClaudeHooksStatus>('uninstall_claude_hooks')),
      );
      setConfirming(false);
    } catch (err) {
      setError(formatError(err));
    }
  };

  if (hooks === null) return <Helper tight>Looking for Claude Code settings…</Helper>;
  const installed = hooks.status === 'installed' || hooks.status === 'outdated';

  return (
    <>
      <Helper tight>
        Lets Claude Code tell ShibaTerm the moment a session needs approval or finishes its turn,
        instead of ShibaTerm reading it off the screen. Does nothing for a <code>claude</code>{' '}
        started outside ShibaTerm.
      </Helper>
      <Helper tight>
        {hooks.status ? STATUS_TEXT[hooks.status] : `Cannot read settings: ${hooks.error ?? ''}`}
      </Helper>
      {confirming && hooks.command !== null ? (
        <div role="group" aria-label="Confirm installing Claude Code hooks">
          <Helper tight>
            This adds a <code>Notification</code> and a <code>Stop</code> hook to{' '}
            <code>{hooks.settings_path}</code>, beside any hooks already there, each running:
          </Helper>
          <code className={styles.commandLine}>{hooks.command}</code>
          <Helper tight>
            The previous file is kept as <code>settings.json.shibaterm-backup</code>. Remove takes
            out exactly these entries.
          </Helper>
          <button type="button" className={styles.segButton} onClick={() => void change(true)}>
            Install
          </button>{' '}
          <button type="button" className={styles.segButton} onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </div>
      ) : (
        <div className={styles.settingRow}>
          {hooks.command === null ? (
            <Helper tight>Build shibaterm-cli first (see below) to install hooks.</Helper>
          ) : (
            hooks.status !== null &&
            hooks.status !== 'installed' && (
              <button
                type="button"
                className={styles.segButton}
                onClick={() => setConfirming(true)}
              >
                {hooks.status === 'outdated' ? 'Reinstall hooks…' : 'Install hooks…'}
              </button>
            )
          )}
          {installed && (
            <button type="button" className={styles.segButton} onClick={() => void change(false)}>
              Remove hooks
            </button>
          )}
        </div>
      )}
      {error && <Helper tight>{error}</Helper>}
    </>
  );
}
