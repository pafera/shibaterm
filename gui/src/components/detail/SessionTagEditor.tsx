import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Session } from '../../types';
import { MAX_TAGS, normalizeTag, sessionTags } from '../../lib/sessionTags';
import { notifyError } from '../../lib/notifications';
import { isImeComposing } from '../../lib/imeSubmit';
import { logRejection } from '../../lib/diagnosticLog';
import { useDomainStore } from '../../stores/domain';
import styles from '../DetailPanel.module.css';

/**
 * The session's tags, and the only place they can be changed.
 *
 * Tags are the one label that spans projects: `Project.workspace` groups
 * repositories, `Session.title` names one session, and neither answers "every
 * session on the auth refactor". `tag:` in the search field is the read; this
 * is the write.
 *
 * Optimistic, unlike `SessionTitle` beside it: no backend event announces a
 * tag change, so the store write here *is* the update. The backend's answer
 * (the canonicalised list) is applied over it — "Auth Refactor" arriving back
 * as `auth-refactor` is the one thing the user must see, since that is what a
 * later search matches.
 */
export default function SessionTagEditor({ session }: { session: Session }) {
  const tags = sessionTags(session);
  const [draft, setDraft] = useState('');
  const [adding, setAdding] = useState(false);
  const [known, setKnown] = useState<string[]>([]);
  const upsertSession = useDomainStore((s) => s.upsertSession);

  // Suggestions, refreshed when the editor opens rather than on mount: the
  // list changes as other sessions are tagged, and a stale datalist offers
  // tags that no longer exist.
  useEffect(() => {
    if (!adding) return;
    let cancelled = false;
    invoke<[string, number][]>('list_session_tags')
      .then((rows) => {
        if (!cancelled && Array.isArray(rows)) setKnown(rows.map(([tag]) => tag));
      })
      .catch(logRejection('list_session_tags'));
    return () => {
      cancelled = true;
    };
  }, [adding]);

  const commit = useCallback(
    async (next: string[]) => {
      // Written to the store first so the chip appears on the keystroke that
      // added it; the backend's normalised answer replaces it below.
      upsertSession({ ...session, tags: next.length > 0 ? next.join(',') : null });
      try {
        const stored = await invoke<string[]>('set_session_tags', {
          sessionId: session.id,
          tags: next,
        });
        upsertSession({
          ...session,
          tags: stored.length > 0 ? stored.join(',') : null,
        });
      } catch (err) {
        // Put the old list back: a tag that looks saved and is not would be
        // found by nothing later, with no sign anything went wrong.
        upsertSession(session);
        notifyError('Could not save these tags', err);
      }
    },
    [session, upsertSession],
  );

  const add = useCallback(() => {
    const tag = normalizeTag(draft);
    setDraft('');
    if (tag === null || tags.includes(tag)) return;
    void commit([...tags, tag]);
  }, [draft, tags, commit]);

  const atCapacity = tags.length >= MAX_TAGS;

  return (
    <div className={styles.tagRow}>
      {tags.map((tag) => (
        <span key={tag} className={styles.tagChip}>
          {tag}
          <button
            type="button"
            className={styles.tagRemove}
            onClick={() => void commit(tags.filter((t) => t !== tag))}
            aria-label={`Remove tag ${tag}`}
          >
            ×
          </button>
        </span>
      ))}
      {adding ? (
        <>
          <input
            autoFocus
            value={draft}
            className={styles.tagInput}
            placeholder="auth-refactor"
            // Distinct from the button that opens it: two controls sharing an
            // accessible name is ambiguous to a screen reader and to a test.
            aria-label="New tag"
            list="session-tag-suggestions"
            onChange={(e) => setDraft(e.target.value)}
            // Commits rather than discards: the field is one word, and losing
            // a typed tag to a stray click is the more annoying failure.
            onBlur={() => {
              add();
              setAdding(false);
            }}
            onKeyDown={(e) => {
              // Comma is the column's separator, so it reads as "next tag"
              // rather than as a character — the same way the chip rows in
              // every other tagging UI behave.
              if ((e.key === 'Enter' && !isImeComposing(e)) || e.key === ',') {
                e.preventDefault();
                add();
              }
              if (e.key === 'Escape') {
                setDraft('');
                setAdding(false);
              }
              // Backspace on an empty field takes the last chip, so a
              // mistyped tag is one keystroke from gone.
              if (e.key === 'Backspace' && draft === '' && tags.length > 0) {
                e.preventDefault();
                void commit(tags.slice(0, -1));
              }
            }}
          />
          <datalist id="session-tag-suggestions">
            {known.map((tag) => (
              <option key={tag} value={tag} />
            ))}
          </datalist>
        </>
      ) : (
        <button
          type="button"
          className={styles.tagAdd}
          onClick={() => setAdding(true)}
          disabled={atCapacity}
          title={atCapacity ? `A session carries at most ${MAX_TAGS} tags` : 'Tag this session'}
          aria-label="Add a tag"
        >
          + tag
        </button>
      )}
    </div>
  );
}
