import { useState, useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { RemoteProcess, Session, ToolCapabilities } from '../types';
import ErrorText from './ErrorText';
import { useRestoreFocus } from '../hooks/useRestoreFocus';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useModalDismiss } from '../hooks/useModalDismiss';
import { useDefaultDirectory } from '../hooks/useDefaultDirectory';
import { useRemoteHosts } from '../hooks/useRemoteHosts';
import { explainToolSpawnError } from '../lib/toolErrors';
import { formatError } from '../lib/errors';
import { capabilityBadge, capabilitySummary, missingCapabilities } from '../lib/toolCapabilities';
import { presetTools, recordPreset } from '../lib/sessionPresets';
import { onSubmitKey } from '../lib/imeSubmit';
import { describeAutoAccept } from '../lib/autoAccept';
import { notifyError } from '../lib/notifications';
import AutoAcceptConfirmModal from './AutoAcceptConfirmModal';
import PresetPicker from './PresetPicker';
import styles from './Modal.module.css';

// Tools come from the backend, not a literal, so `[[ai_tools]]` declarations
// show up without a second place to keep in step with `tool_registry`. This
// is the fallback until the first `list_tool_capabilities` response lands.
const FALLBACK_TOOL_IDS = [
  'claude-code',
  'codex',
  'copilot',
  'opencode',
  'pi',
  'shibacode',
  'shell',
] as const;

function placeholderCapabilities(id: string): ToolCapabilities {
  return {
    id,
    display_name: id,
    // Optimistic: an unanswered probe must never grey out a tool the user
    // can actually start. Same rule the per-tool check uses on IPC failure.
    available: true,
    builtin: true,
    can_resume: true,
    can_fork: false,
    has_auto_accept: false,
    authoritative_state: true,
    tracks_usage: true,
    auto_titles: true,
    discoverable: true,
  };
}

interface NewSessionModalProps {
  initialPath?: string;
  onClose: () => void;
  onStart: (session: Session) => Promise<string | null>;
}

export default function NewSessionModal({ initialPath, onClose, onStart }: NewSessionModalProps) {
  const [path, setPath] = useState('');
  const [tool, setTool] = useState<string>('claude-code');
  // Off unless asked for: a branch that appears by default is a branch
  // nobody meant to create.
  const [useWorktree, setUseWorktree] = useState(false);
  const [branch, setBranch] = useState('');
  // Empty means "this machine". A separate "is remote" boolean would be a
  // second thing to keep in step with a field that already says so.
  const [remoteHost, setRemoteHost] = useState('');
  // Enable-only: unchecked leaves an existing project's setting alone.
  const [autoAccept, setAutoAccept] = useState(false);
  const [confirmAutoAccept, setConfirmAutoAccept] = useState(false);
  /// `null` means the question was not asked — the setting is off, or the host
  /// could not be reached. An empty array means it was asked and nobody is
  /// there. Merging the two would turn silence into an all-clear.
  const [occupants, setOccupants] = useState<RemoteProcess[] | null>(null);
  const { knownHosts, profiles: remoteProfiles } = useRemoteHosts();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One call, not one per tool: answers the whole matrix at once, and since
  // the list comes from the registry it includes anything in `[[ai_tools]]`.
  //
  // `null` means the response hasn't landed — rendered from
  // `placeholderCapabilities`, optimistic so a slow PATH walk never greys
  // out a working tool.
  const [tools, setTools] = useState<ToolCapabilities[] | null>(null);
  // Set the moment the user picks a tool themselves (chip or preset), so the
  // availability effect below never overrides a deliberate choice — only the
  // untouched 'claude-code' default it opened with.
  const userPickedToolRef = useRef(false);
  // Guards re-entry: the Start button's `disabled` lags a render behind, and
  // Enter from three fields (plus key-repeat) can fire again before it applies.
  const startInFlightRef = useRef(false);
  const shownTools: ToolCapabilities[] =
    tools ?? FALLBACK_TOOL_IDS.map((id) => placeholderCapabilities(id));
  const selected = shownTools.find((c) => c.id === tool) ?? null;
  const dialogRef = useRef<HTMLDivElement>(null);
  useRestoreFocus();
  useFocusTrap(dialogRef);
  // One binding for the dialog, not one per input — Escape used to be bound
  // on three separate fields and missed the tool grid.
  useModalDismiss(onClose);

  useDefaultDirectory(initialPath, setPath);

  // Pre-flight: which tool-picker entries are on PATH, so unavailable ones
  // grey out before Start. Not blocking — tools render as "checking…" until
  // resolved; an IPC failure leaves the entry available so the user is never
  // falsely blocked.
  // Ask the host who is already working there, debounced while the field is
  // still being typed. The backend answers `null` when the setting is off or
  // the host cannot be reached, so an unreachable box is silent rather than
  // reassuring.
  useEffect(() => {
    const host = remoteHost.trim();
    const dir = path.trim();
    if (host === '' || dir === '') {
      setOccupants(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      invoke<RemoteProcess[] | null>('check_remote_occupancy', { host, cwd: dir })
        .then((found) => {
          if (!cancelled) setOccupants(found);
        })
        .catch(() => {
          // Could not ask. Not the same as nobody being there, so the warning
          // stays hidden rather than showing an all-clear.
          if (!cancelled) setOccupants(null);
        });
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [remoteHost, path]);

  useEffect(() => {
    let cancelled = false;
    invoke<ToolCapabilities[]>('list_tool_capabilities')
      .then((list) => {
        // Shape-checked, not just null-checked: an unexpected shape should
        // leave the working placeholder UI in place.
        if (cancelled || !Array.isArray(list) || list.length === 0) return;
        setTools(list);
        // 'claude-code' is the opening default before this resolves — real
        // data showing it's not on this machine's PATH should not leave the
        // Start button armed for a spawn that's certain to fail. Only swaps
        // the untouched default; a tool the user picked themselves stands.
        if (!userPickedToolRef.current && !list.find((c) => c.id === tool)?.available) {
          const firstAvailable = list.find((c) => c.available);
          if (firstAvailable) setTool(firstAvailable.id);
        }
      })
      .catch(() => {
        // Leave the optimistic placeholders — describing tools failing is
        // not a reason to block starting one.
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once; `tool` is read at resolution time via the closure over its initial value, which is what "the untouched default" means.
  }, []);

  const handleBrowse = async () => {
    try {
      const selected = await open({ directory: true, multiple: false });
      if (typeof selected === 'string') setPath(selected);
    } catch (e) {
      setError(formatError(e));
    }
  };

  const handleStart = async () => {
    if (!path.trim()) {
      setError('Please enter a directory path.');
      return;
    }
    if (useWorktree && !branch.trim()) {
      setError('Please enter a branch name for the worktree.');
      return;
    }
    if (startInFlightRef.current) return;
    startInFlightRef.current = true;
    setLoading(true);
    setError(null);
    try {
      // Same return shape either way, so the caller's spawn follow-up needs
      // no branch — see `handleNewSession` in App.tsx.
      const session = useWorktree
        ? await invoke<Session>('start_worktree_session', {
            path: path.trim(),
            tool,
            branch: branch.trim(),
            remoteHost: remoteHost.trim() || null,
          })
        : await invoke<Session>('start_new_session', {
            path: path.trim(),
            tool,
            remoteHost: remoteHost.trim() || null,
          });
      // Recorded only now: a configuration that failed to start is not one
      // to offer back. Fire-and-forget — see `recordPreset`.
      recordPreset({
        scope: 'new',
        path: path.trim(),
        tools: tool,
        branch: useWorktree ? branch.trim() : null,
        remote_host: remoteHost.trim() || null,
      });
      // Before `onStart`: its resume reads the project flag from the DB.
      if (autoAccept) {
        try {
          await invoke('set_project_auto_accept', { projectId: session.project_id, enabled: true });
        } catch (err) {
          // Safe direction: start anyway, without auto-accept.
          notifyError('Failed to enable Auto Accept', err);
        }
      }
      const spawnError = await onStart(session);
      if (spawnError !== null) setError(spawnError);
    } catch (e) {
      // start_new_session only writes a DB row; the real spawn happens in
      // the caller's `resume_session` follow-up. Both error paths can surface
      // as ENOENT-shaped strings, so route both through the explainer.
      setError(explainToolSpawnError(tool, e));
    } finally {
      startInFlightRef.current = false;
      setLoading(false);
    }
  };

  return (
    // Click-outside-to-dismiss, restricted to the scrim by
    // `target === currentTarget`. `role="presentation"`: a click-catcher
    // with no semantics; Escape is the keyboard equivalent.
    <div
      className={styles.scrim}
      role="presentation"
      onClick={(e) => {
        if (!loading && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="New session"
        className={styles.panel}
      >
        <div className={styles.title}>New Session</div>

        {/* Above the fields it fills, so picking one reads as "start here"
            rather than as an override of what was just typed. */}
        <PresetPicker
          scope="new"
          onApply={(preset) => {
            setPath(preset.path);
            // First tool only: this modal starts one session. A fan-out
            // preset reaching this list would otherwise silently lose the rest.
            const [first] = presetTools(preset);
            if (first) {
              setTool(first);
              userPickedToolRef.current = true;
            }
            setUseWorktree(preset.branch !== null);
            setBranch(preset.branch ?? '');
            setRemoteHost(preset.remote_host ?? '');
            setError(null);
          }}
        />

        <div className={styles.field}>
          <div className={styles.fieldLabel}>Directory</div>
          <div className={styles.inputRow}>
            <input
              value={path}
              onChange={(e) => setPath(e.target.value)}
              placeholder="~/projects/myapp"
              autoFocus
              aria-label="Directory"
              onKeyDown={(e) => onSubmitKey(e, () => void handleStart())}
              className={styles.input}
            />
            <button type="button" onClick={handleBrowse} className={styles.secondaryButton}>
              Browse…
            </button>
          </div>
        </div>

        <div className={styles.fieldWide}>
          <div className={styles.fieldLabelWide}>Tool</div>
          <div className={styles.chips} role="group" aria-label="Tool">
            {shownTools.map((caps) => {
              const unavailable = !caps.available;
              const badge = capabilityBadge(caps);
              return (
                <button
                  key={caps.id}
                  type="button"
                  // Never blocked outright: dimmed styling is the signal, but
                  // clicking still works so a stale check can be overridden.
                  onClick={() => {
                    setTool(caps.id);
                    userPickedToolRef.current = true;
                  }}
                  aria-pressed={tool === caps.id}
                  data-unavailable={unavailable || undefined}
                  title={capabilitySummary(caps) ?? undefined}
                  className={styles.chip}
                >
                  {caps.display_name}
                  {badge && <span className={styles.chipNote}>({badge})</span>}
                </button>
              );
            })}
          </div>
          {/*
            Gaps for the selected tool: the chip badge names only the
            most-noticed one, this is where the rest goes. Rendered only
            when there's something to say.
          */}
          {selected && missingCapabilities(selected).length > 0 && (
            <p className={styles.chipCaveat}>
              {selected.display_name}: {missingCapabilities(selected).join('; ')}.
            </p>
          )}
        </div>

        <div className={styles.fieldWide}>
          <div className={styles.fieldLabelWide}>Worktree</div>
          <div>
            <label className={styles.checkboxRow}>
              <input
                type="checkbox"
                checked={useWorktree}
                onChange={(e) => setUseWorktree(e.target.checked)}
              />
              Start on a new branch, in its own worktree
            </label>
            {useWorktree && (
              <input
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="fix/auth"
                aria-label="Branch name"
                onKeyDown={(e) => onSubmitKey(e, () => void handleStart())}
                className={styles.input}
              />
            )}
          </div>
        </div>

        <div className={styles.fieldWide}>
          <div className={styles.fieldLabelWide}>Remote</div>
          <div>
            {remoteProfiles.length > 0 && (
              <select
                aria-label="Saved remote host"
                value=""
                className={styles.input}
                onChange={(e) => {
                  const p = remoteProfiles.find((p) => p.nickname === e.target.value);
                  if (!p) return;
                  setRemoteHost(p.host);
                  if (p.default_cwd) setPath(p.default_cwd);
                }}
              >
                <option value="">Choose a saved host…</option>
                {remoteProfiles.map((p) => (
                  <option key={p.nickname} value={p.nickname}>
                    {p.nickname} ({p.host})
                  </option>
                ))}
              </select>
            )}
            {/* Datalist, not a select: the field stays free text — a
                first-time host must be typeable. */}
            <input
              value={remoteHost}
              onChange={(e) => setRemoteHost(e.target.value)}
              placeholder="me@build-box (leave empty to run here)"
              aria-label="Remote host"
              list="remote-host-suggestions"
              onKeyDown={(e) => onSubmitKey(e, () => void handleStart())}
              className={styles.input}
            />
            <datalist id="remote-host-suggestions">
              {knownHosts.map((host) => (
                <option key={host} value={host} />
              ))}
            </datalist>
            {remoteHost.trim() !== '' && (
              <p className={styles.chipCaveat}>
                The directory above is a path on {remoteHost.trim()}, reached over ssh. Status comes
                from reading the screen rather than the tool&rsquo;s own log, and there is no git
                context or diff — both live on the far side.
              </p>
            )}
            {occupants !== null && occupants.length > 0 && (
              <p className={styles.chipCaveat} role="status">
                Someone may already be working in this directory on {remoteHost.trim()}:{' '}
                {occupants.map((p) => `${p.command} (pid ${p.pid})`).join(', ')}. Starting a second
                session here is allowed — this is a heads-up, not a block.
              </p>
            )}
          </div>
        </div>

        <div className={styles.fieldWide}>
          <div className={styles.fieldLabelWide}>Auto Accept</div>
          <div>
            <label className={styles.checkboxRow}>
              <input
                type="checkbox"
                checked={autoAccept}
                // Enabling goes through the same confirmation as the project setting.
                onChange={(e) =>
                  e.target.checked ? setConfirmAutoAccept(true) : setAutoAccept(false)
                }
              />
              ⚡ Enable Auto Accept for this project
            </label>
            <p className={styles.chipCaveat}>{describeAutoAccept(tool)}</p>
          </div>
        </div>

        {/* No pre-flight "is this a git repo?" probe: the backend refuses
            with a reason, and a probe would race the directory field on
            every keystroke. */}
        {error && <ErrorText className={styles.error}>{error}</ErrorText>}

        <div className={styles.actions}>
          <button type="button" onClick={onClose} className={styles.cancelButton}>
            Cancel
          </button>
          <button
            type="button"
            onClick={handleStart}
            disabled={loading}
            className={styles.primaryButton}
          >
            {loading ? 'Starting…' : 'Start'}
          </button>
        </div>
      </div>
      {confirmAutoAccept && (
        <AutoAcceptConfirmModal
          projectName={path.trim() || 'this project'}
          tool={tool}
          onCancel={() => setConfirmAutoAccept(false)}
          onConfirm={() => {
            setConfirmAutoAccept(false);
            setAutoAccept(true);
          }}
        />
      )}
    </div>
  );
}
