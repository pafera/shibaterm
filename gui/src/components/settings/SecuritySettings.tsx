import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useShallow } from 'zustand/shallow';
import { useDomainStore } from '../../stores/domain';
import { formatError } from '../../lib/errors';
import { logRejection } from '../../lib/diagnosticLog';
import { Helper, SectionHeader, SettingRow } from './controls';
import styles from '../SettingsPanel.module.css';
import { describeDeclaredTool } from '../../lib/tool';
import type { Project, RemoteHostProfile, ToolSpec } from '../../types';

/**
 * Settings → Security: everything that widens a shipped default, with a
 * one-click way back to it.
 *
 * The same list `shibaterm doctor` prints from a terminal — a restored backup
 * can loosen any of these silently, and the page is where the user notices and
 * undoes it. Writes through immediately, like Privacy: the gap before panel
 * close is a gap in which a loosened permission is still loosened.
 */
export default function SecuritySettings() {
  const { terminalPermissions, setTerminalPermissions } = useDomainStore(
    useShallow((s) => ({
      terminalPermissions: s.terminalPermissions,
      setTerminalPermissions: s.setTerminalPermissions,
    })),
  );
  const [tools, setTools] = useState<ToolSpec[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [hosts, setHosts] = useState<RemoteHostProfile[]>([]);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    invoke<ToolSpec[]>('list_declared_tools')
      .then((t) => setTools(t ?? []))
      .catch(logRejection('list_declared_tools'));
    invoke<Project[]>('list_projects')
      .then((p) => setProjects(p ?? []))
      .catch(logRejection('list_projects'));
    invoke<RemoteHostProfile[]>('list_remote_host_profiles')
      .then((h) => setHosts(h ?? []))
      .catch(logRejection('list_remote_host_profiles'));
  }, []);
  useEffect(() => reload(), [reload]);

  const autoAccept = projects.filter((p) => p.auto_accept);

  const revertOsc52 = async () => {
    const next = { ...terminalPermissions, osc52_clipboard: 'ask' as const };
    setTerminalPermissions(next);
    setError(null);
    try {
      await invoke('save_terminal_permissions', { terminalPermissions: next });
    } catch (e) {
      setError(formatError(e));
      setTerminalPermissions(terminalPermissions);
    }
  };

  const revertFileLinks = async () => {
    const next = { ...terminalPermissions, allow_file_links: false };
    setTerminalPermissions(next);
    setError(null);
    try {
      await invoke('save_terminal_permissions', { terminalPermissions: next });
    } catch (e) {
      setError(formatError(e));
      setTerminalPermissions(terminalPermissions);
    }
  };

  const removeTool = async (id: string) => {
    setError(null);
    try {
      await invoke('remove_declared_tool', { id });
      reload();
    } catch (e) {
      setError(formatError(e));
    }
  };

  const disarmProject = async (projectId: number) => {
    setError(null);
    try {
      await invoke('set_project_auto_accept', { projectId, enabled: false });
      reload();
    } catch (e) {
      setError(formatError(e));
    }
  };

  const removeHost = async (nickname: string) => {
    setError(null);
    try {
      await invoke('remove_remote_host_profile', { nickname });
      reload();
    } catch (e) {
      setError(formatError(e));
    }
  };

  const nothingLoosened =
    terminalPermissions.osc52_clipboard !== 'allow' &&
    !terminalPermissions.allow_file_links &&
    tools.length === 0 &&
    autoAccept.length === 0 &&
    hosts.length === 0;

  return (
    <>
      <SectionHeader title="SECURITY" />
      <Helper tight>
        Everything here widens what ShibaTerm does by default — what a program in a pane may reach
        outside it, which programs the app will launch, and where a session may run. Each row can be
        turned back off in one click. The <code>shibaterm doctor</code> command prints the same list
        from a terminal.
      </Helper>
      {nothingLoosened && <Helper tight>Nothing here has been loosened from its default.</Helper>}
      {terminalPermissions.osc52_clipboard === 'allow' && (
        <SettingRow label="OSC 52 clipboard writes are allowed without a prompt">
          <button type="button" className={styles.segButton} onClick={() => void revertOsc52()}>
            Require a prompt
          </button>
        </SettingRow>
      )}
      {terminalPermissions.allow_file_links && (
        <SettingRow label="file:// links open on click">
          <button type="button" className={styles.segButton} onClick={() => void revertFileLinks()}>
            Disable
          </button>
        </SettingRow>
      )}
      {tools.map((spec) => (
        <SettingRow key={spec.id} label={`Declared launch command: ${spec.id}`}>
          <span className={styles.rowNote}>
            <code>{describeDeclaredTool(spec)}</code>
          </span>
          <button
            type="button"
            className={styles.segButton}
            onClick={() => void removeTool(spec.id)}
          >
            Remove
          </button>
        </SettingRow>
      ))}
      {autoAccept.map((project) => (
        <SettingRow key={project.id} label={`Auto-accept armed: ${project.name}`}>
          <span className={styles.rowNote}>
            <code>{project.path}</code>
          </span>
          <button
            type="button"
            className={styles.segButton}
            onClick={() => void disarmProject(project.id)}
          >
            Disarm
          </button>
        </SettingRow>
      ))}
      {hosts.map((host) => (
        <SettingRow key={host.nickname} label={`Remote host: ${host.nickname}`}>
          <span className={styles.rowNote}>
            <code>{host.host}</code>
          </span>
          <button
            type="button"
            className={styles.segButton}
            onClick={() => void removeHost(host.nickname)}
          >
            Remove
          </button>
        </SettingRow>
      ))}
      {error && (
        <div className={styles.backupStatus} data-kind="err" role="status">
          {error}
        </div>
      )}
    </>
  );
}
