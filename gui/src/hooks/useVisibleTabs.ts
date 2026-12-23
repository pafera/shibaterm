import { useMemo } from 'react';
import { useShallow } from 'zustand/shallow';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { computeVisibleTabs, deriveSelectedProjectId } from '../lib/selection';
import { TabId } from '../types';

/**
 * Single source of truth for "which tabs are on screen right now".
 *
 * App.tsx and StatusBar must agree on this set exactly; each previously
 * called `computeVisibleTabs` with its own arguments and had already
 * drifted. Deriving it once here makes that drift impossible.
 *
 * `selectedProjectId` comes back alongside because App needs it for its
 * "rehome the active tab when the visible set changes" effect — recomputing
 * it there would reintroduce a second derivation of the same thing.
 *
 * Both values are derived *inside* the selectors: subscribing to the raw
 * `sessions` array instead re-rendered App — and every non-memo child of it —
 * on each field change of any session, including sessions in other projects.
 * A selector's result keeps its identity while it is unchanged, so an
 * unrelated tick no longer commits.
 */
export function useVisibleTabs(): { visibleTabs: TabId[]; selectedProjectId: number | null } {
  const selection = useUiStore((s) => s.selection);
  const pendingRestoreResume = useUiStore((s) => s.pendingRestoreResume);

  // Restored-but-dormant sessions aren't live, so the liveness filter would
  // drop their tabs; this holds them on screen until `useLazyRestoreResume`
  // spawns the process on focus.
  const restoredSessionIds = useMemo(() => new Set(pendingRestoreResume), [pendingRestoreResume]);

  const selectedProjectId = useDomainStore((s) =>
    deriveSelectedProjectId(selection, s.sessions, s.supportingTerminals),
  );

  // useShallow: the derivation builds a fresh array each call, so a plain
  // reference check would fail it and re-render on every store write.
  const visibleTabs = useDomainStore(
    useShallow((s) =>
      computeVisibleTabs(
        s.activeTabs,
        s.sessions,
        s.supportingTerminals,
        selectedProjectId,
        restoredSessionIds,
      ),
    ),
  );

  return { visibleTabs, selectedProjectId };
}
