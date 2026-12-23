import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SplitDirection } from '../../lib/splitPanes';
import type { Session } from '../../types';
import type { SettingsSectionId } from '../../lib/settingsSections';
import { fuzzyScore } from './fuzzyScore';
import { PaletteGroup, PaletteItem } from './types';
import { useCommandPaletteItems } from './useCommandPaletteItems';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useModalDismiss } from '../../hooks/useModalDismiss';
import { useRestoreFocus } from '../../hooks/useRestoreFocus';
import { notifyError } from '../../lib/notifications';
import { isImeComposing } from '../../lib/imeSubmit';
import { useDomainStore } from '../../stores/domain';
import {
  FILTER_HELP,
  parseTranscriptSearchQuery,
  searchQueryProblem,
} from '../../lib/transcriptSearchQuery';
import SearchOperatorInput from '../SearchOperatorInput';
import styles from './CommandPalette.module.css';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  /** `section` deep-links into the settings drawer; omitted opens at the top. */
  onOpenSettings: (section?: SettingsSectionId) => void;
  onNewSession: () => void;
  onFanOut: () => void;
  onShowTutorial: () => void;
  onStartTour: () => void;
  onSearchHistory: () => void;
  /** Opens history search with the "failed this week" chip already engaged. */
  onSearchFailedThisWeek: () => void;
  /** Hand a forked session row to the same follow-up a new one gets. */
  onFork: (session: Session) => void;
  /** Threaded from App, not the palette's own hook: needs App's visible tab set. See useSplitPane. */
  onSplitPane: (direction: SplitDirection) => void;
  onOpenPromptTemplates: (mode: 'insert' | 'manage') => void;
  onOpenBroadcast: () => void;
  /** Pre-fills the query box on open, e.g. a `file:` search seeded from a git panel row. Empty otherwise. */
  initialQuery?: string;
}

// Fixed render order: Open Tabs first (most common need), settings/commands last.
const GROUP_ORDER: PaletteGroup[] = [
  'tab',
  'session',
  'transcript',
  'conversation',
  'project',
  'recent',
  'setting',
  'command',
];

const GROUP_TITLE: Record<PaletteGroup, string> = {
  tab: 'Open Tabs',
  session: 'Resume Session',
  transcript: 'Session Transcripts',
  conversation: 'Conversations',
  project: 'Projects',
  recent: 'Recent Projects',
  setting: 'Settings',
  command: 'Commands',
};

// Default visible counts per group when the query is empty; capped so the
// empty palette stays glanceable (tabs/sessions uncapped — bounded by reality).
const DEFAULT_LIMIT: Record<PaletteGroup, number | null> = {
  tab: null,
  session: null,
  transcript: null, // never populated without a query, so this cap is moot
  conversation: null,
  project: 8,
  recent: 5,
  setting: null,
  command: null,
};

interface ScoredItem {
  item: PaletteItem;
  score: number;
}

interface RenderedGroup {
  group: PaletteGroup;
  items: PaletteItem[];
}

// Sort by score descending (stable on ties); truncate to limit only when
// there's no query, and after sorting, so a good item below the cap isn't lost.
function rankAndLimit(
  scored: ScoredItem[],
  limit: number | null,
  hasQuery: boolean,
): PaletteItem[] {
  const out = scored
    .slice() // don't mutate input
    .sort((a, b) => b.score - a.score)
    .map((s) => s.item);
  if (!hasQuery && limit !== null) return out.slice(0, limit);
  return out;
}

export default function CommandPalette({
  open,
  onClose,
  onOpenSettings,
  onNewSession,
  onFanOut,
  onShowTutorial,
  onStartTour,
  onSearchHistory,
  onSearchFailedThisWeek,
  onFork,
  onSplitPane,
  onOpenPromptTemplates,
  onOpenBroadcast,
  initialQuery = '',
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  // Query goes into the item hook, not just used to filter its output: the
  // transcript group comes from a backend search over the typed text.
  const items = useCommandPaletteItems({
    open,
    query,
    onOpenSettings,
    onOpenPromptTemplates,
    onOpenBroadcast,
    onNewSession,
    onFanOut,
    onShowTutorial,
    onStartTour,
    onSearchHistory,
    onSearchFailedThisWeek,
    onFork,
    onSplitPane,
  });
  const projects = useDomainStore((s) => s.projects);
  // `new Date()` inline, not a prop: `since:7d` resolves against "now".
  const queryProblem = useMemo(
    () => searchQueryProblem(parseTranscriptSearchQuery(query), projects, new Date()),
    [query, projects],
  );
  const [highlight, setHighlight] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  // Ordered: the capture has to happen before the trap moves focus.
  useRestoreFocus();
  useFocusTrap(dialogRef, open);
  // Joins the dismissal stack so a dialog underneath (e.g. Settings) isn't
  // the one Escape closes when focus isn't on the input below — that input's
  // own handler claims the key first via stopPropagation whenever it is.
  useModalDismiss(onClose, open);

  // Reset on reopen — otherwise shows the prior query and a stale highlight.
  // `initialQuery` seeds it instead of blanking, for an opener that already
  // knows what to search for (e.g. `file:` from a git panel row).
  useEffect(() => {
    if (open) {
      setQuery(initialQuery);
      setHighlight(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `initialQuery` is read only at the open->true edge; including it would reset the query on every keystroke the opener's own state re-renders.
  }, [open]);

  // Score items, group them, and produce a flat render list. `flatItems`
  // mirrors the order the user sees so keyboard nav can index it directly.
  const { groups, flatItems } = useMemo(() => {
    const hasQuery = query.length > 0;
    const scoredByGroup = new Map<PaletteGroup, ScoredItem[]>();
    for (const g of GROUP_ORDER) scoredByGroup.set(g, []);
    for (const item of items) {
      // Pre-matched items (transcript hits) share one score so the stable sort
      // preserves their source order (session recency, not expressible via label).
      const score = item.preMatched ? 0 : fuzzyScore(query, item.label, item.keywords);
      if (score === null) continue;
      scoredByGroup.get(item.group)!.push({ item, score });
    }
    const groups: RenderedGroup[] = [];
    const flat: PaletteItem[] = [];
    for (const g of GROUP_ORDER) {
      const ranked = rankAndLimit(scoredByGroup.get(g)!, DEFAULT_LIMIT[g], hasQuery);
      if (ranked.length === 0) continue;
      groups.push({ group: g, items: ranked });
      flat.push(...ranked);
    }
    return { groups, flatItems: flat };
  }, [items, query]);

  // id→flatIndex map so PaletteSection avoids an O(n) indexOf per row (O(n^2) otherwise).
  const flatIndexById = useMemo(() => new Map(flatItems.map((it, i) => [it.id, i])), [flatItems]);

  // Clamp when the visible item set shrinks, or highlight indexes out of
  // bounds and Enter no-ops silently.
  useEffect(() => {
    if (flatItems.length === 0) {
      setHighlight(0);
      return;
    }
    setHighlight((h) => {
      if (h >= flatItems.length) return flatItems.length - 1;
      if (h < 0) return 0;
      return h;
    });
  }, [flatItems.length]);

  // A new query is a new ranking: the old index points at an unrelated row, so
  // Enter would run whatever happens to sit there instead of the top match.
  useEffect(() => {
    setHighlight(0);
  }, [query]);

  // `block: "nearest"` avoids jumpiness when the row is already in view.
  useEffect(() => {
    if (!listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-palette-index="${highlight}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [highlight]);

  const runItem = useCallback(
    async (item: PaletteItem) => {
      onClose();
      try {
        await item.run();
      } catch (err) {
        // Palette is already closed when this fires, so a failed action would
        // otherwise look indistinguishable from a no-op click. Name the item.
        notifyError(`Failed to run "${item.label}"`, err);
      }
    },
    [onClose],
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Escape') {
        // Bound on the input, not `useModalDismiss`: Escape is part of this
        // widget's own keyboard contract alongside arrows/Enter. stopPropagation
        // claims it before the hook's window listener, so a palette opened over
        // the settings drawer closes only itself.
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (flatItems.length === 0) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlight((h) => (h + 1) % flatItems.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlight((h) => (h - 1 + flatItems.length) % flatItems.length);
      } else if (e.key === 'PageDown') {
        e.preventDefault();
        setHighlight((h) => Math.min(flatItems.length - 1, h + 5));
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        setHighlight((h) => Math.max(0, h - 5));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setHighlight(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setHighlight(flatItems.length - 1);
      } else if (e.key === 'Enter' && !isImeComposing(e)) {
        e.preventDefault();
        const item = flatItems[highlight];
        if (item) void runItem(item);
      }
    },
    [flatItems, highlight, onClose, runItem],
  );

  if (!open) return null;

  return (
    <>
      {/* Backdrop: click closes; translucent so context stays visible; aria-hidden since it's not a tab stop. */}
      <div className={styles.scrim} onClick={onClose} aria-hidden="true" />

      {/* Panel is the scrim's sibling, so clicks inside never bubble through it (no stopPropagation needed). */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className={styles.panel}
      >
        <SearchOperatorInput
          ref={inputRef}
          grow={false}
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls="palette-listbox"
          aria-activedescendant={
            flatItems[highlight] ? `palette-row-${flatItems[highlight].id}` : undefined
          }
          value={query}
          placeholder="Type to filter… ↵ to run, esc to close"
          onChange={setQuery}
          onKeyDown={onKeyDown}
          className={styles.input}
        />

        {/* Always-shown filter-syntax line, rendered from FILTER_HELP so a new
            parser key can't go undocumented. A malformed filter (unresolvable
            project:/since:/role:) takes the line over instead of silently
            returning no matches, which otherwise reads as "not in my history". */}
        <div className={styles.syntaxHint} data-error={queryProblem ? 'true' : undefined}>
          {queryProblem ?? (
            <>
              {FILTER_HELP.map((entry, i) => (
                <span key={entry.token}>
                  {i > 0 && ' · '}
                  <code>{entry.token}</code> {entry.means}
                </span>
              ))}
            </>
          )}
        </div>

        <div ref={listRef} role="listbox" id="palette-listbox" className={styles.list}>
          {flatItems.length === 0 ? (
            <div className={styles.empty}>No matches</div>
          ) : (
            groups.map(({ group, items: groupItems }) => (
              <PaletteSection
                key={group}
                title={GROUP_TITLE[group]}
                items={groupItems}
                flatIndexById={flatIndexById}
                highlight={highlight}
                onHover={setHighlight}
                onClick={(item) => void runItem(item)}
              />
            ))
          )}
        </div>
      </div>
    </>
  );
}

interface SectionProps {
  title: string;
  items: PaletteItem[];
  flatIndexById: Map<string, number>;
  highlight: number;
  onHover: (index: number) => void;
  onClick: (item: PaletteItem) => void;
}

function PaletteSection({
  title,
  items,
  flatIndexById,
  highlight,
  onHover,
  onClick,
}: SectionProps) {
  return (
    <div className={styles.section}>
      <div className={styles.sectionTitle}>{title}</div>
      {items.map((item) => {
        // Flat-list index (not a per-section counter) keeps hover and arrow-key
        // nav in lockstep across section boundaries.
        const flatIndex = flatIndexById.get(item.id) ?? -1;
        return (
          <PaletteRow
            key={item.id}
            item={item}
            index={flatIndex}
            isActive={flatIndex === highlight}
            onHover={onHover}
            onClick={onClick}
          />
        );
      })}
    </div>
  );
}

interface RowProps {
  item: PaletteItem;
  index: number;
  isActive: boolean;
  onHover: (index: number) => void;
  onClick: (item: PaletteItem) => void;
}

function PaletteRow({ item, index, isActive, onHover, onClick }: RowProps) {
  return (
    // No key handler by design: combobox/listbox pattern keeps focus on the
    // input, rows addressed via aria-activedescendant. Rows must not be
    // separately focusable — the ARIA pattern says the listbox has no tab stops.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events
    <div
      id={`palette-row-${item.id}`}
      data-palette-index={index}
      role="option"
      aria-selected={isActive}
      onMouseEnter={() => onHover(index)}
      onClick={() => onClick(item)}
      className={styles.row}
    >
      {item.icon && <span className={styles.icon}>{item.icon}</span>}
      <div className={styles.rowText}>
        <div className={styles.label}>{item.label}</div>
        {item.hint && <div className={styles.hint}>{item.hint}</div>}
      </div>
      {item.shortcut && <span className={styles.shortcut}>{item.shortcut}</span>}
    </div>
  );
}
