import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { copyToClipboard } from '../../lib/clipboard';
import { logRejection } from '../../lib/diagnosticLog';
import type { Integrations } from '../../types';
import { Helper, SectionHeader } from './controls';
import ClaudeHooksSettings from './ClaudeHooksSettings';
import styles from '../SettingsPanel.module.css';

/**
 * Front door for `shibaterm-mcp` (exposes indexed history to any MCP agent)
 * and `shibaterm-cli` (same database from a shell) — previously documented
 * only in the README.
 *
 * Registration line renders from the resolved path; shows the build command
 * instead when the binary is missing, since `claude mcp add` naming a
 * nonexistent file fails opaquely inside Claude Code's config.
 */

/** How to build a companion binary, shown when it has not been. */
const BUILD_HINT = 'shibac build --release --bin';

function CopyRow({ label, command }: { label: string; command: string }) {
  return (
    <div className={styles.settingRow}>
      <code className={styles.commandLine}>{command}</code>
      <button
        type="button"
        className={styles.segButton}
        onClick={() => copyToClipboard(command)}
        aria-label={`Copy ${label}`}
      >
        Copy
      </button>
    </div>
  );
}

export default function IntegrationsSettings() {
  const [integrations, setIntegrations] = useState<Integrations | null>(null);

  useEffect(() => {
    let cancelled = false;
    invoke<Integrations>('get_integrations')
      .then((result) => {
        if (!cancelled) setIntegrations(result);
      })
      .catch(logRejection('get_integrations'));
    return () => {
      cancelled = true;
    };
  }, []);

  const mcpPath = integrations?.mcp.path ?? null;
  const cliPath = integrations?.cli.path ?? null;

  return (
    <>
      <SectionHeader title="INTEGRATIONS" />
      <Helper>
        Two companion binaries read the same history this app indexes. Neither one can start, stop,
        or change a session; the CLI's <code>hook</code> command only reports what Claude Code says.
      </Helper>

      <div className={styles.rowLabel}>MCP server</div>
      <Helper tight>
        Lets an agent search its own history: what it has already tried, which sessions touched a
        file, what the last N days cost. Everything it returns is redacted and fenced as untrusted
        content.
      </Helper>
      {integrations === null ? (
        <Helper tight>Looking for it…</Helper>
      ) : mcpPath === null ? (
        <>
          <Helper tight>Not built yet.</Helper>
          <CopyRow label="the build command" command={`${BUILD_HINT} shibaterm-mcp`} />
        </>
      ) : (
        <>
          <CopyRow
            label="the Claude Code registration command"
            command={`claude mcp add shibaterm -- ${mcpPath}`}
          />
          <Helper tight>
            For another agent, use the equivalent stdio-server entry in its config, pointing at that
            same path.
          </Helper>
        </>
      )}

      <div className={styles.rowLabel}>Claude Code hooks</div>
      <ClaudeHooksSettings />

      <div className={styles.rowLabel}>Command line</div>
      <Helper tight>
        Recent sessions, the command that resumes one, a transcript, spend by project, and a search
        across every session — from a shell.
      </Helper>
      {integrations === null ? (
        <Helper tight>Looking for it…</Helper>
      ) : cliPath === null ? (
        <>
          <Helper tight>Not built yet.</Helper>
          <CopyRow label="the build command" command={`${BUILD_HINT} shibaterm-cli`} />
        </>
      ) : (
        <>
          <CopyRow
            label="the install command"
            command={`ln -sf ${cliPath} ~/.local/bin/shibaterm`}
          />
          <Helper tight>
            Then <code>shibaterm ls</code>, <code>shibaterm search "…"</code>,{' '}
            <code>shibaterm cost --since 30d</code>.
          </Helper>
        </>
      )}
    </>
  );
}
