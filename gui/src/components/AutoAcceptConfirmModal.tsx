import { useRef } from 'react';
import { useRestoreFocus } from '../hooks/useRestoreFocus';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useModalDismiss } from '../hooks/useModalDismiss';
import { autoAcceptGrant } from '../lib/autoAccept';
import styles from './Modal.module.css';

interface Props {
  /**
   * Which launch the confirmation guards: the durable per-project setting
   * (default) or a one-off resume that disables approvals for a single
   * session. The copy differs because the blast radius does.
   */
  scope?: 'project' | 'session';
  /** Project the durable setting would apply to; shown in `project` scope only. */
  projectName?: string;
  /**
   * Tool whose flag to name, usually the project's most recent auto-accept
   * capable session. `null` when there is no such session — the setting still
   * applies to whatever is started later, so the dialog falls back to
   * describing the effect rather than the flag.
   */
  tool: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Confirmation for a launch that skips the tool's approval prompts. Two
 * scopes share it: the durable per-project setting, and the one-off resume of
 * a single session from a row's ⚡ button. Both print the exact flag string
 * that will be passed, because `--dangerously-skip-permissions` reads as a
 * warning where a switch labelled "Auto Accept" does not.
 *
 * Only shown on *enable*. Turning the project setting off is the safe
 * direction, no friction.
 */

export default function AutoAcceptConfirmModal({
  scope = 'project',
  projectName,
  tool,
  onCancel,
  onConfirm,
}: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useRestoreFocus();
  useFocusTrap(dialogRef);

  const grant = tool ? autoAcceptGrant(tool) : null;
  const session = scope === 'session';

  useModalDismiss(onCancel);

  return (
    <>
      {/* Click-outside-to-dismiss. `aria-hidden`: no content, must not
          become a tab stop. Escape is the keyboard equivalent. */}
      <div className={styles.backdrop} onClick={onCancel} aria-hidden="true" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={session ? 'Resume with Auto Accept' : 'Enable Auto Accept'}
        className={styles.anchoredPanel}
      >
        <div className={styles.anchoredHeader}>
          <span className={styles.anchoredTitle}>
            {session ? '⚡ Resume with Auto Accept?' : `⚡ Enable Auto Accept for ${projectName}?`}
          </span>
        </div>

        <div className={styles.anchoredBody}>
          {session ? (
            <>
              {grant ? (
                <div>
                  This session will resume with <code className={styles.code}>{grant.text}</code>
                  {grant.kind === 'env' ? ' in its environment' : ' appended to its arguments'} —
                  its approval prompts are disabled.
                </div>
              ) : (
                <div>This session will resume with its tool&apos;s approval prompts disabled.</div>
              )}
              <div className={styles.caution}>
                Approvals stay off for the whole session — it runs what it decides to, without
                asking. Only this session is affected; the project setting is unchanged.
              </div>
            </>
          ) : (
            <>
              {grant ? (
                <div>
                  Every session started in this project will launch with{' '}
                  <code className={styles.code}>{grant.text}</code>
                  {grant.kind === 'env' ? ' in its environment.' : ' appended to its arguments.'}
                </div>
              ) : (
                <div>
                  Every session started in this project will launch with its tool&apos;s approval
                  prompts disabled.
                </div>
              )}
              <div className={styles.caution}>
                This setting is durable — it stays on until you turn it off, including for work you
                start in this directory months from now. Tabs running with it show a ⚠ badge.
                <br />
                <br />
                For a one-off, use the ⚡ button on a session row instead: it resumes that single
                session with auto-accept and leaves this setting alone.
              </div>
            </>
          )}
        </div>

        <div className={styles.anchoredFooter}>
          {/* Cancel takes the initial focus, not the danger button: Enter on a
              freshly opened dialog must not disable approvals. */}
          <button type="button" onClick={onCancel} className={styles.smallButton} autoFocus>
            Cancel
          </button>
          <button type="button" onClick={onConfirm} className={styles.dangerButton}>
            {session ? 'Resume without approvals' : 'Enable for this project'}
          </button>
        </div>
      </div>
    </>
  );
}
