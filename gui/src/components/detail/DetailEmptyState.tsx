import { lazy, Suspense, useCallback, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useShallow } from 'zustand/shallow';
import { useDomainStore } from '../../stores/domain';
import { useUiStore } from '../../stores/ui';
import { resumeSessionAndSelect } from '../../lib/sessions';
import { notifyError } from '../../lib/notifications';
import RecentProjects from '../RecentProjects';
import logo from '../../assets/shibaterm.logo.webp';
import styles from '../DetailPanel.module.css';

// Lazy, like every other conditional panel: an eager import would put 420
// lines of inline SVG into the chunk parsed at every launch/reload. Also lets
// this and TutorialOverlay's Help-menu route share one Rollup chunk.
const StartupTutorial = lazy(() => import('../StartupTutorial'));

// Onboarding hint IDs persisted in `appearance.dismissed_hints`. Each ID is a
// version-tagged string so future copy changes can re-show the hint by bumping
// the suffix without invalidating other dismissals.
const HINT_EMPTY_STATE = 'empty_state_v1';
// Tutorial's own dismissal; also reachable via Help → ShibaTerm Tutorial and the palette.
const HINT_TUTORIAL = 'startup_tutorial_v1';

/** Shown when nothing is selected: logo, key hints, and the recent-projects list. */
export default function DetailEmptyState() {
  const { openTab, upsertSession, setSupportingTerminals, appearance, setAppearance } =
    useDomainStore(
      useShallow((s) => ({
        openTab: s.openTab,
        upsertSession: s.upsertSession,
        setSupportingTerminals: s.setSupportingTerminals,
        appearance: s.appearance,
        setAppearance: s.setAppearance,
      })),
    );
  const setSelection = useUiStore((s) => s.setSelection);

  // Tracks whether RecentProjects has nothing to show. The hint appears only
  // when both the recent list and the dismissed set say it should.
  const [recentEmpty, setRecentEmpty] = useState(false);
  const showHint = recentEmpty && !appearance.dismissed_hints.includes(HINT_EMPTY_STATE);
  const showTutorial = !appearance.dismissed_hints.includes(HINT_TUTORIAL);

  const dismissHint = useCallback(
    async (hint: string) => {
      if (appearance.dismissed_hints.includes(hint)) return;
      const next = {
        ...appearance,
        dismissed_hints: [...appearance.dismissed_hints, hint],
      };
      setAppearance(next);
      // Persist immediately: this happens outside SettingsPanel's auto-save-on-close lifecycle.
      try {
        await invoke('save_appearance', { appearance: next });
      } catch (err) {
        notifyError('Failed to save hint dismissal', err);
      }
    },
    [appearance, setAppearance],
  );

  return (
    <div className={styles.empty} role="region" aria-label="Welcome">
      <img src={logo} alt="ShibaTerm" className={styles.emptyLogo} />
      <div className={styles.emptyKeys}>
        <div>/ — filter projects</div>
      </div>
      {showHint && (
        <div className={styles.emptyHint}>
          <span className={styles.emptyHintText}>
            Press Enter on a session to resume, or / to search.
          </span>
          <button
            type="button"
            className={styles.dismiss}
            title="Dismiss hint"
            aria-label="Dismiss hint"
            onClick={() => void dismissHint(HINT_EMPTY_STATE)}
          >
            ×
          </button>
        </div>
      )}
      <RecentProjects
        onResume={(session) =>
          resumeSessionAndSelect(session, {
            openTab,
            setSelection,
            upsertSession,
            setSupportingTerminals,
          })
        }
        onEmptyChange={setRecentEmpty}
      />
      {showTutorial && (
        <div className={styles.tutorialWrap}>
          <button
            type="button"
            className={styles.tutorialDismiss}
            onClick={() => void dismissHint(HINT_TUTORIAL)}
          >
            Hide tutorial
          </button>
          {/* fallback={null}: tutorial sits below the list the user came for; a spinner would draw the eye. */}
          <Suspense fallback={null}>
            <StartupTutorial />
          </Suspense>
        </div>
      )}
    </div>
  );
}
