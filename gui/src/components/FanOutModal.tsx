import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { Session, ToolCapabilities } from '../types';
import ErrorText from './ErrorText';
import { useRestoreFocus } from '../hooks/useRestoreFocus';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useModalDismiss } from '../hooks/useModalDismiss';
import { useDefaultDirectory } from '../hooks/useDefaultDirectory';
import { useRemoteHosts } from '../hooks/useRemoteHosts';
import { explainToolSpawnError } from '../lib/toolErrors';
import { formatError } from '../lib/errors';
import {
  MAX_FANOUT_TARGETS,
  describePlan,
  newFanOutGroup,
  planFanOut,
  type FanOutTarget,
} from '../lib/fanOut';
import { presetTools, recordPreset } from '../lib/sessionPresets';
import PresetPicker from './PresetPicker';
import styles from './Modal.module.css';

interface FanOutModalProps {
  initialPath?: string;
  onClose: () => void;
  /**
   * Called once per created session, in plan order, as each is ready — not
   * with the finished list, so a fan-out failing on its fourth target leaves
   * the first three open and usable rather than rolled back.
   */
  onStarted: (session: Session, prompt: string) => Promise<void>;
}

/**
 * Start the same task several times over, each attempt isolated.
 *
 * No new backend command: each target is an ordinary session created by the
 * ordinary path (`start_worktree_session` for its own branch/checkout), which
 * keeps a fan-out session indistinguishable from a hand-started one
 * afterwards — resume, fork, transcript, diff, reap all go through the same
 * code. The prompt is queued, not written immediately — see
 * `lib/pendingPrompt.ts` for why.
 */
export default function FanOutModal({ initialPath, onClose, onStarted }: FanOutModalProps) {
  const [path, setPath] = useState('');
  const [prompt, setPrompt] = useState('');
  const [branchPrefix, setBranchPrefix] = useState('');
  // Empty means "this machine" — same idiom as NewSessionModal's field.
  const [remoteHost, setRemoteHost] = useState('');
  const { knownHosts, profiles: remoteProfiles } = useRemoteHosts();
  const [selectedTools, setSelectedTools] = useState<string[]>(['claude-code']);
  const [tools, setTools] = useState<ToolCapabilities[]>([]);
  const [error, setError] = useState<string | null>(null);
  // The target currently being created, so a fan-out that takes a few seconds
  // says which of the N it is on rather than freezing on "Starting…".
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  // Kept across a failed attempt: a retry must not re-create the sessions
  // already open, and must keep them in one compare group.
  const startedRef = useRef<{ group: string; keys: Set<string> } | null>(null);
  // Set when a run stops partway: how many targets started and how many were
  // planned, so the modal can say "2 of 4 started" and offer to resume the rest
  // instead of showing a bare error beside a button labelled "Start".
  const [partial, setPartial] = useState<{ started: number; total: number } | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useRestoreFocus();
  useFocusTrap(dialogRef);

  useDefaultDirectory(initialPath, setPath);

  useEffect(() => {
    let cancelled = false;
    invoke<ToolCapabilities[]>('list_tool_capabilities')
      .then((list) => {
        if (cancelled || !Array.isArray(list)) return;
        // Shells excluded: a bare shell has no prompt to receive.
        setTools(list.filter((c) => c.id !== 'shell'));
      })
      .catch(() => {
        // Leave the list empty; the existing selection still works.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggleTool = useCallback((id: string) => {
    setSelectedTools((current) =>
      current.includes(id) ? current.filter((t) => t !== id) : [...current, id],
    );
  }, []);

  // Recomputed on render, not memoised: cheap array walks over a handful of
  // ids, and a stale preview beside "Start" is worse than the extra work.
  const planned = planFanOut({
    tools: selectedTools,
    branches: branchPrefix.trim() === '' ? [] : [branchPrefix],
  });
  const plan = typeof planned === 'string' ? null : planned;

  const start = useCallback(async () => {
    if (!path.trim()) {
      setError('Please enter a directory path.');
      return;
    }
    if (typeof planned === 'string') {
      setError(planned);
      return;
    }
    setError(null);
    // Resumed across a retry: the group and the targets already created are
    // kept, so a failure on target k leaves 0..k-1 alone when Start is pressed
    // again, and every session stays in one compare group. The group is
    // decided before the first session, since each is stamped as it's made.
    const prior = startedRef.current;
    const fanOutGroup = prior?.group ?? newFanOutGroup();
    const startedKeys = prior?.keys ?? new Set<string>();
    startedRef.current = { group: fanOutGroup, keys: startedKeys };
    setProgress({ done: startedKeys.size, total: planned.targets.length });
    try {
      for (const target of planned.targets) {
        if (startedKeys.has(targetKey(target))) continue;
        // Serial, not concurrent: every worktree target runs `git worktree
        // add` against the same repo, and git locks the index for that.
        const session = await createTarget(path.trim(), target, fanOutGroup, remoteHost.trim());
        await onStarted(session, prompt);
        startedKeys.add(targetKey(target));
        setProgress({ done: startedKeys.size, total: planned.targets.length });
      }
      // After every target, not per target: the configuration is the whole
      // fan-out, and recording it mid-loop would remember a partial one if a
      // later target failed.
      recordPreset({
        scope: 'fanout',
        path: path.trim(),
        tools: selectedTools.join(','),
        branch: branchPrefix.trim() || null,
        remote_host: remoteHost.trim() || null,
        prompt: prompt.trim() || null,
      });
      onClose();
    } catch (e) {
      // Whatever succeeded stays open. Rolling back would delete worktrees
      // the user can see and may already be reading.
      setError(
        typeof e === 'object' && e !== null && 'tool' in e
          ? explainToolSpawnError(String((e as { tool: unknown }).tool), e)
          : formatError(e),
      );
      setProgress(null);
      // Only a run that started at least one target has anything to resume; a
      // first-target failure leaves nothing open, so the plain Start is right.
      setPartial(
        startedKeys.size > 0 ? { started: startedKeys.size, total: planned.targets.length } : null,
      );
    }
  }, [path, planned, prompt, branchPrefix, remoteHost, selectedTools, onStarted, onClose]);

  const busy = progress !== null;
  // Disabled while spawning, same reason the scrim refuses a click then.
  useModalDismiss(onClose, !busy);

  return (
    <div
      className={styles.scrim}
      role="presentation"
      onClick={(e) => {
        if (!busy && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Fan out"
        className={styles.panel}
      >
        <div className={styles.title}>Fan Out</div>

        {/* The prompt is part of the remembered tuple here, unlike the
            new-session scope: for a fan-out it is most of the configuration. */}
        <PresetPicker
          scope="fanout"
          onApply={(preset) => {
            setPath(preset.path);
            const tools = presetTools(preset);
            // An empty list would leave Start disabled with no visible cause,
            // so a preset that names no tool leaves the current pick alone.
            if (tools.length > 0) setSelectedTools(tools);
            setBranchPrefix(preset.branch ?? '');
            setRemoteHost(preset.remote_host ?? '');
            setPrompt(preset.prompt ?? '');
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
              className={styles.input}
            />
            <button
              type="button"
              onClick={() => {
                open({ directory: true, multiple: false })
                  .then((picked) => {
                    if (typeof picked === 'string') setPath(picked);
                  })
                  .catch((e) => setError(formatError(e)));
              }}
              className={styles.secondaryButton}
            >
              Browse…
            </button>
          </div>
        </div>

        <div className={styles.fieldWide}>
          <div className={styles.fieldLabelWide}>Prompt</div>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Refactor the auth middleware to use the new token store."
            aria-label="Prompt"
            rows={3}
            className={styles.input}
          />
          <p className={styles.chipCaveat}>
            Typed into each session once its tool has finished starting up. Nothing is submitted —
            press Enter in whichever pane you want to run first.
          </p>
        </div>

        <div className={styles.fieldWide}>
          <div className={styles.fieldLabelWide}>Tools</div>
          <div className={styles.chips} role="group" aria-label="Tools">
            {tools.map((caps) => (
              <button
                key={caps.id}
                type="button"
                onClick={() => toggleTool(caps.id)}
                aria-pressed={selectedTools.includes(caps.id)}
                data-unavailable={!caps.available || undefined}
                className={styles.chip}
              >
                {caps.display_name}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.fieldWide}>
          <div className={styles.fieldLabelWide}>Branch</div>
          <input
            value={branchPrefix}
            onChange={(e) => setBranchPrefix(e.target.value)}
            placeholder="attempt"
            aria-label="Branch name"
            className={styles.input}
          />
          <p className={styles.chipCaveat}>
            Each session gets its own worktree on a branch from this name, so the attempts never
            touch each other&rsquo;s files and each has a diff of its own. Up to{' '}
            {MAX_FANOUT_TARGETS} at once.
          </p>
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
            {/* Datalist, not a select: same idiom as NewSessionModal's field. */}
            <input
              value={remoteHost}
              onChange={(e) => setRemoteHost(e.target.value)}
              placeholder="me@build-box (leave empty to run here)"
              aria-label="Remote host"
              list="fanout-remote-host-suggestions"
              className={styles.input}
            />
            <datalist id="fanout-remote-host-suggestions">
              {knownHosts.map((host) => (
                <option key={host} value={host} />
              ))}
            </datalist>
            {remoteHost.trim() !== '' && (
              <p className={styles.chipCaveat}>
                Every worktree above is created on {remoteHost.trim()} over ssh, not here.
              </p>
            )}
          </div>
        </div>

        {/* Last thing shown before N worktrees are created on disk, so it
            states the count rather than leaving it to be counted off the
            chip row. */}
        <div className={styles.chipCaveat} role="status">
          {busy
            ? ''
            : partial
              ? `Started ${partial.started} of ${partial.total}. Retry to start the rest.`
              : plan
                ? describePlan(plan)
                : typeof planned === 'string'
                  ? planned
                  : ''}
        </div>

        {error && <ErrorText className={styles.error}>{error}</ErrorText>}

        <div className={styles.actions}>
          <button type="button" onClick={onClose} className={styles.cancelButton} disabled={busy}>
            {partial ? 'Close' : 'Cancel'}
          </button>
          <button
            type="button"
            onClick={() => void start()}
            disabled={busy || plan === null}
            className={styles.primaryButton}
          >
            {progress
              ? `Starting ${progress.done + 1} of ${progress.total}…`
              : partial
                ? `Retry remaining (${partial.total - partial.started})`
                : 'Start'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Identity of a plan target, so a retry can skip what already started. */
function targetKey(target: FanOutTarget): string {
  return `${target.tool}\u0000${target.branch ?? ''}`;
}

/**
 * Create one target's session through the ordinary path. The branch decides
 * the command: reusing `start_worktree_session` gives a fan-out worktree the
 * same `.git/info/exclude` handling and refusal messages a hand-made one gets.
 * `remoteHost` (already trimmed) threads into both the same way: a remote
 * fan-out is `git worktree add` over ssh, the same worktree with a host
 * attached.
 */
async function createTarget(
  path: string,
  target: FanOutTarget,
  fanOutGroup: string,
  remoteHost: string,
): Promise<Session> {
  const host = remoteHost || null;
  if (target.branch === null) {
    return invoke<Session>('start_new_session', {
      path,
      tool: target.tool,
      remoteHost: host,
      fanOutGroup,
    });
  }
  return invoke<Session>('start_worktree_session', {
    path,
    tool: target.tool,
    branch: target.branch,
    remoteHost: host,
    fanOutGroup,
  });
}
