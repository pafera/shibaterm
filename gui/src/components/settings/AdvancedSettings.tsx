import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useShallow } from 'zustand/shallow';
import { useDomainStore } from '../../stores/domain';
import { logRejection } from '../../lib/diagnosticLog';
import { formatError } from '../../lib/errors';
import { notifyError } from '../../lib/notifications';
import {
  DEFAULT_TERMINALS,
  type RemoteHostProfile,
  type SessionDiscoveryConfig,
  type ToolSpec,
} from '../../types';
import { Helper, SectionHeader, SettingRow, Toggle } from './controls';
import styles from '../SettingsPanel.module.css';

/**
 * `[session_discovery]`, `[terminals]` and `[[ai_tools]]`: previously reachable
 * only by hand-editing `config.toml`. Write-through, like every other section
 * for a setting already in effect, except the tool form validates through the
 * loader's own `validate` as the user types and refuses to save a bad
 * declaration, rather than warning at next launch.
 */

/** A blank profile, for the "add a saved host" form. */
const BLANK_PROFILE: RemoteHostProfile = { nickname: '', host: '', default_cwd: null };

/** A blank declaration, for the "add a tool" form. */
const BLANK: ToolSpec = {
  id: '',
  display_name: '',
  exe: '',
  resume_args: [],
  resume_id_inline: false,
  auto_accept_flag: null,
  new_session_args: [],
  fork_args: [],
  name_args: [],
  extra_args: [],
  source: '',
};

/** Space-separated flags in, array out. The form's one text-to-list rule. */
function parseArgs(text: string): string[] {
  return text.split(/\s+/).filter((a) => a !== '');
}

/**
 * Text input for a space-separated flag list.
 *
 * The array is the stored form, but the text is what the user is typing:
 * re-rendering `args.join(' ')` after each keystroke drops the space between
 * flags, since the parsed array rejoins without it — so a second flag could
 * never be typed. The raw text is held here instead, and only a genuinely
 * different external list (opening another tool to edit) resets it.
 */
function FlagsInput({
  label,
  placeholder,
  value,
  onChange,
}: {
  label: string;
  placeholder?: string;
  value: string[];
  onChange: (flags: string[]) => void;
}) {
  const [text, setText] = useState(() => value.join(' '));
  useEffect(() => {
    const joined = value.join(' ');
    setText((prev) => (parseArgs(prev).join(' ') === joined ? prev : joined));
  }, [value]);
  return (
    <input
      value={text}
      aria-label={label}
      placeholder={placeholder}
      className={styles.textInput}
      onChange={(e) => {
        setText(e.target.value);
        onChange(parseArgs(e.target.value));
      }}
    />
  );
}

export default function AdvancedSettings() {
  const { discovery, setDiscovery, terminals, setTerminals } = useDomainStore(
    useShallow((s) => ({
      discovery: s.sessionDiscovery,
      setDiscovery: s.setSessionDiscovery,
      terminals: s.terminals,
      setTerminals: s.setTerminals,
    })),
  );
  const [declared, setDeclared] = useState<ToolSpec[] | null>(null);
  const [draft, setDraft] = useState<ToolSpec | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // `null` until the first response lands, so the toggle never flashes "off"
  // for a user who already turned it on.
  const [excludeDynamicPrompt, setExcludeDynamicPrompt] = useState<boolean | null>(null);
  const [profiles, setProfiles] = useState<RemoteHostProfile[] | null>(null);
  const [profileDraft, setProfileDraft] = useState<RemoteHostProfile | null>(null);
  const [profileProblem, setProfileProblem] = useState<string | null>(null);

  const reload = useCallback(() => {
    invoke<ToolSpec[]>('list_declared_tools')
      .then(setDeclared)
      .catch(logRejection('list_declared_tools'));
  }, []);

  useEffect(reload, [reload]);

  const reloadProfiles = useCallback(() => {
    invoke<RemoteHostProfile[]>('list_remote_host_profiles')
      .then((list) => setProfiles(Array.isArray(list) ? list : []))
      .catch(logRejection('list_remote_host_profiles'));
  }, []);

  useEffect(reloadProfiles, [reloadProfiles]);

  const saveProfile = async () => {
    if (profileDraft === null) return;
    try {
      await invoke('save_remote_host_profile', { profile: profileDraft });
      setProfileDraft(null);
      setProfileProblem(null);
      reloadProfiles();
    } catch (err) {
      // Same shape as the tool form: leave it open with the reason on it.
      setProfileProblem(formatError(err));
    }
  };

  useEffect(() => {
    invoke<boolean>('get_exclude_dynamic_system_prompt_sections')
      .then((v) => setExcludeDynamicPrompt(typeof v === 'boolean' ? v : false))
      .catch(logRejection('get_exclude_dynamic_system_prompt_sections'));
  }, []);

  const patchDiscovery = (patch: Partial<SessionDiscoveryConfig>) => {
    const next = { ...discovery, ...patch };
    setDiscovery(next);
    invoke('save_session_discovery', { discovery: next }).catch((err) =>
      notifyError('Could not save session discovery', err),
    );
  };

  const patchDraft = (patch: Partial<ToolSpec>) => {
    const next = { ...(draft ?? BLANK), ...patch };
    setDraft(next);
    // Same `validate` the loader runs, checked as the user types.
    invoke<string | null>('validate_declared_tool', { spec: next })
      .then(setProblem)
      .catch(logRejection('validate_declared_tool'));
  };

  const save = async () => {
    if (draft === null) return;
    try {
      await invoke('save_declared_tool', { spec: draft });
      setDraft(null);
      setProblem(null);
      reload();
    } catch (err) {
      // Keep the form open with the reason on it — closing would drop what the user typed.
      setProblem(formatError(err));
    }
  };

  return (
    <>
      <SectionHeader title="ADVANCED" />

      <SettingRow label="Import externally-launched sessions">
        <Toggle
          on={discovery.enabled}
          onToggle={() => patchDiscovery({ enabled: !discovery.enabled })}
          label="Import externally-launched sessions"
        />
      </SettingRow>
      <Helper tight>
        Scans each AI tool&rsquo;s own session storage at startup, so a session you started in a
        plain terminal appears here too.
      </Helper>

      <SettingRow label="Ignored path components">
        <FlagsInput
          label="Ignored path components"
          placeholder="bench"
          value={discovery.ignore_path_components}
          onChange={(ignore_path_components) => patchDiscovery({ ignore_path_components })}
        />
      </SettingRow>
      <Helper tight>
        A discovered project under a directory named one of these is skipped as throwaway rather
        than imported. &ldquo;bench&rdquo; is an ordinary directory name too, so clear this if your
        real work lives under one.
      </Helper>

      <SettingRow label="Purge bench/ projects at next launch">
        <Toggle
          on={discovery.purge_bench_projects}
          onToggle={() => patchDiscovery({ purge_bench_projects: !discovery.purge_bench_projects })}
          label="Purge bench/ projects at next launch"
        />
      </SettingRow>
      <Helper tight>
        Deletes already-imported projects (and their session history) living under a directory named
        one of the ignored path components above. Runs once, at the next launch — the database
        remembers it ran, so leaving this on afterward does nothing more. &ldquo;bench&rdquo; is an
        ordinary directory name — make sure nothing real lives under one before turning this on.
      </Helper>

      <SettingRow label="Most terminals at once">
        <input
          type="number"
          min={1}
          max={512}
          value={terminals.max_live}
          aria-label="Most terminals at once"
          className={styles.numberInput}
          onChange={(e) => {
            const parsed = Number.parseInt(e.target.value, 10);
            // Left alone rather than saved as a ceiling of zero, which would refuse every spawn.
            if (!Number.isSafeInteger(parsed) || parsed < 1) return;
            const next = { max_live: parsed };
            setTerminals(next);
            invoke('save_terminals', { terminals: next }).catch((err) =>
              notifyError('Could not save the terminal ceiling', err),
            );
          }}
        />
      </SettingRow>
      <Helper tight>
        Every live PTY is three threads and a ring buffer. Default {DEFAULT_TERMINALS.max_live}.
      </Helper>

      <SettingRow label="Exclude dynamic system-prompt sections (Claude Code)">
        <Toggle
          on={excludeDynamicPrompt ?? false}
          disabled={excludeDynamicPrompt === null}
          onToggle={() => {
            const next = !(excludeDynamicPrompt ?? false);
            setExcludeDynamicPrompt(next);
            invoke('save_exclude_dynamic_system_prompt_sections', { enabled: next }).catch(
              (err) => {
                setExcludeDynamicPrompt(!next);
                notifyError('Could not save the prompt-cache setting', err);
              },
            );
          }}
          label="Exclude dynamic system-prompt sections"
        />
      </SettingRow>
      <Helper tight>
        Appends <code>--exclude-dynamic-system-prompt-sections</code> to every Claude Code launch,
        moving cwd/environment/git-status out of the system prompt and into the first message — per
        Claude Code&rsquo;s own <code>--help</code>, this improves cross-user prompt-cache reuse.
        Off by default: the size of that win couldn&rsquo;t be verified from this install&rsquo;s
        history, so it&rsquo;s an opt-in rather than something the app turns on for you.
      </Helper>

      <div className={styles.rowLabel}>Custom AI tools</div>
      <Helper tight>
        Run a CLI this build does not know about. <code>exe</code> is a bare program name found on
        your PATH, never a path.
      </Helper>

      {declared === null ? (
        <Helper tight>Reading the config…</Helper>
      ) : declared.length === 0 ? (
        <Helper tight>None declared.</Helper>
      ) : (
        declared.map((tool) => (
          <div key={tool.id} className={styles.settingRow}>
            <span className={styles.rowLabel}>
              {tool.display_name || tool.id} — <code>{tool.exe}</code>
            </span>
            <span>
              <button
                type="button"
                className={styles.compactButton}
                onClick={() => {
                  setDraft(tool);
                  setProblem(null);
                }}
              >
                Edit
              </button>{' '}
              <button
                type="button"
                className={styles.compactButton}
                onClick={() =>
                  void invoke('remove_declared_tool', { id: tool.id })
                    .then(reload)
                    .catch((err) => notifyError('Could not remove the tool', err))
                }
              >
                Remove
              </button>
            </span>
          </div>
        ))
      )}

      {draft === null ? (
        <button
          type="button"
          className={styles.compactButton}
          onClick={() => {
            setDraft(BLANK);
            setProblem(null);
          }}
        >
          Add a tool…
        </button>
      ) : (
        <div className={styles.toolForm}>
          <SettingRow label="Id">
            <input
              value={draft.id}
              aria-label="Tool id"
              className={styles.textInput}
              onChange={(e) => patchDraft({ id: e.target.value })}
            />
          </SettingRow>
          <SettingRow label="Name">
            <input
              value={draft.display_name}
              aria-label="Tool display name"
              className={styles.textInput}
              onChange={(e) => patchDraft({ display_name: e.target.value })}
            />
          </SettingRow>
          <SettingRow label="Program">
            <input
              value={draft.exe}
              aria-label="Tool program"
              placeholder="mytool"
              className={styles.textInput}
              onChange={(e) => patchDraft({ exe: e.target.value })}
            />
          </SettingRow>
          <SettingRow label="Resume flags">
            <FlagsInput
              label="Resume flags"
              placeholder="--resume"
              value={draft.resume_args}
              onChange={(resume_args) => patchDraft({ resume_args })}
            />
          </SettingRow>
          <Helper tight>Leave empty if every launch starts fresh.</Helper>
          <SettingRow label="New-session flags">
            <FlagsInput
              label="New-session flags"
              placeholder="--session-id"
              value={draft.new_session_args}
              onChange={(new_session_args) => patchDraft({ new_session_args })}
            />
          </SettingRow>
          <Helper tight>
            Empty means the tool names its own sessions, which is what stops this app from resuming
            them.
          </Helper>
          <SettingRow label="Auto-accept flag">
            <input
              value={draft.auto_accept_flag ?? ''}
              aria-label="Auto-accept flag"
              className={styles.textInput}
              // Empty is `null`, not `""`: no concept at all vs. off, and the spawn path reads the difference.
              onChange={(e) => patchDraft({ auto_accept_flag: e.target.value || null })}
            />
          </SettingRow>

          {problem && (
            <div className={styles.contrastWarning} role="alert">
              {problem}
            </div>
          )}
          <div className={styles.settingRow}>
            <span />
            <span>
              <button
                type="button"
                className={styles.compactButton}
                onClick={() => {
                  setDraft(null);
                  setProblem(null);
                }}
              >
                Cancel
              </button>{' '}
              <button
                type="button"
                className={styles.compactButton}
                disabled={problem !== null || draft.id === '' || draft.exe === ''}
                onClick={() => void save()}
              >
                Save tool
              </button>
            </span>
          </div>
        </div>
      )}

      <div className={styles.rowLabel}>Saved remote hosts</div>
      <Helper tight>
        Appear in the Remote picker in New Session and Fan Out. <code>host</code> still goes through
        the same check a hand-typed host does — a saved nickname is not a way around it.
      </Helper>

      {profiles === null ? (
        <Helper tight>Reading the config…</Helper>
      ) : profiles.length === 0 ? (
        <Helper tight>None saved.</Helper>
      ) : (
        profiles.map((p) => (
          <div key={p.nickname} className={styles.settingRow}>
            <span className={styles.rowLabel}>
              {p.nickname} — <code>{p.host}</code>
              {p.default_cwd ? ` (${p.default_cwd})` : ''}
            </span>
            <span>
              <button
                type="button"
                className={styles.compactButton}
                onClick={() => {
                  setProfileDraft(p);
                  setProfileProblem(null);
                }}
              >
                Edit
              </button>{' '}
              <button
                type="button"
                className={styles.compactButton}
                onClick={() =>
                  void invoke('remove_remote_host_profile', { nickname: p.nickname })
                    .then(reloadProfiles)
                    .catch((err) => notifyError('Could not remove the saved host', err))
                }
              >
                Remove
              </button>
            </span>
          </div>
        ))
      )}

      {profileDraft === null ? (
        <button
          type="button"
          className={styles.compactButton}
          onClick={() => {
            setProfileDraft(BLANK_PROFILE);
            setProfileProblem(null);
          }}
        >
          Add a saved host…
        </button>
      ) : (
        <div className={styles.toolForm}>
          <SettingRow label="Nickname">
            <input
              value={profileDraft.nickname}
              aria-label="Host nickname"
              className={styles.textInput}
              onChange={(e) => setProfileDraft({ ...profileDraft, nickname: e.target.value })}
            />
          </SettingRow>
          <SettingRow label="Host">
            <input
              value={profileDraft.host}
              aria-label="Host"
              placeholder="me@build-box"
              className={styles.textInput}
              onChange={(e) => setProfileDraft({ ...profileDraft, host: e.target.value })}
            />
          </SettingRow>
          <SettingRow label="Default directory">
            <input
              value={profileDraft.default_cwd ?? ''}
              aria-label="Default directory"
              placeholder="/home/me/code"
              className={styles.textInput}
              onChange={(e) =>
                setProfileDraft({ ...profileDraft, default_cwd: e.target.value || null })
              }
            />
          </SettingRow>

          {profileProblem && (
            <div className={styles.contrastWarning} role="alert">
              {profileProblem}
            </div>
          )}
          <div className={styles.settingRow}>
            <span />
            <span>
              <button
                type="button"
                className={styles.compactButton}
                onClick={() => {
                  setProfileDraft(null);
                  setProfileProblem(null);
                }}
              >
                Cancel
              </button>{' '}
              <button
                type="button"
                className={styles.compactButton}
                disabled={profileDraft.nickname === '' || profileDraft.host === ''}
                onClick={() => void saveProfile()}
              >
                Save host
              </button>
            </span>
          </div>
        </div>
      )}
    </>
  );
}
