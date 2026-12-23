import {
  DndContext,
  DragEndEvent,
  KeyboardCode,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useDndContext,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { TabId } from '../types';
import { tabDomId, tabPanelDomId } from '../lib/aria';
import styles from './TabBar.module.css';

/**
 * The drag-and-drop half of the tab strip, split out of `TabBar.tsx` and
 * loaded lazily — `@dnd-kit` is ~51 KB nothing needs before the strip's
 * first paint, and TabBar is eager (unlike the rest of `App.tsx`'s lazy
 * panels), so left inline it was ~51 KB no launch actually used. See
 * `scripts/check-bundle-size.mjs`.
 */
export interface TabBarDndProps {
  tabs: TabId[];
  activeTabId: number | null;
  /** Tabs on screen as split panes, for the "shown in split" cue. */
  paneTabIds: TabId[];
  onActivate: (tabId: TabId) => void;
  onClose: (tabId: TabId) => void;
  onReorder: (next: TabId[]) => void;
  labelFor: (tabId: number) => React.ReactNode;
  ariaLabelFor: (tabId: TabId) => string;
}

export default function TabBarDnd({
  tabs,
  activeTabId,
  paneTabIds,
  onActivate,
  onClose,
  onReorder,
  labelFor,
  ariaLabelFor,
}: TabBarDndProps) {
  // 6px activation distance keeps a normal click from being read as a drag.
  // KeyboardSensor + sortableKeyboardCoordinates lets keyboard/screen-reader
  // users reorder too; dnd-kit emits ARIA live announcements automatically.
  // The strip carries role="tablist" and each SortableTab role="tab" +
  // aria-selected + aria-label. Deliberately no roving tabindex: dnd-kit's
  // KeyboardSensor needs every tab focusable to Tab to it and pick it up,
  // which the full WAI-ARIA arrow-key pattern would conflict with — and this
  // matches how browser/IDE tab strips behave anyway.
  //
  // `keyboardCodes` narrows the drag's START key to Space (dnd-kit's default
  // is Space-or-Enter): `role="tab"` promises Enter activates, so Space picks
  // up and Enter activates (see SortableTab). Space is also the only key
  // dnd-kit's screen-reader instructions name, and a test asserts the start
  // set agrees with that. Enter/Tab stay in `end` since they're only
  // consulted mid-drag, where "drop it" is their only reading.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: {
        start: [KeyboardCode.Space],
        cancel: [KeyboardCode.Esc],
        end: [KeyboardCode.Space, KeyboardCode.Enter, KeyboardCode.Tab],
      },
    }),
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = tabs.indexOf(active.id as TabId);
    const newIndex = tabs.indexOf(over.id as TabId);
    if (oldIndex === -1 || newIndex === -1) return;
    onReorder(arrayMove(tabs, oldIndex, newIndex));
  };

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <SortableContext items={tabs} strategy={horizontalListSortingStrategy}>
        <div role="tablist" className={styles.strip}>
          {tabs.map((tabId) => {
            const isActive = activeTabId === tabId;
            return (
              <SortableTab
                key={tabId}
                tabId={tabId}
                isActive={isActive}
                isPane={!isActive && paneTabIds.length > 1 && paneTabIds.includes(tabId)}
                onActivate={() => onActivate(tabId)}
                onClose={() => onClose(tabId)}
                labelFor={labelFor}
                ariaLabel={ariaLabelFor(tabId)}
              />
            );
          })}
        </div>
      </SortableContext>
    </DndContext>
  );
}

interface SortableTabProps {
  tabId: TabId;
  isActive: boolean;
  /** On screen in a split, but not the pane holding the keyboard. */
  isPane: boolean;
  onActivate: () => void;
  onClose: () => void;
  labelFor: (tabId: number) => React.ReactNode;
  ariaLabel: string;
}

// Each tab is a sortable item; the whole tab is the drag handle (listeners on
// the root). The close `×` stops propagation in onClick/onPointerDown so the
// 6px activation threshold can't swallow a click on it. `dragging` dims the
// source row so the user can track its origin slot mid-drag.
function SortableTab({
  tabId,
  isActive,
  isPane,
  onActivate,
  onClose,
  labelFor,
  ariaLabel,
}: SortableTabProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: tabId,
  });
  const { active } = useDndContext();

  // Two keyboard contracts split by key: dnd-kit sees every keystroke first
  // (Space picks up, arrows move), Enter is left for activation, which
  // `role="tab"` promises. Holds only because the sensor's `start` set above
  // excludes Enter — restoring dnd-kit's default would make Enter both pick
  // up and activate.
  //
  // `active` is non-null for the whole of any drag. Mid-drag, Enter means
  // "drop it here", so activation stands down.
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    listeners?.onKeyDown?.(e);
    // Delete/Backspace close the focused tab. The close × is `tabIndex={-1}`
    // (ARIA forbids a focusable descendant inside `role="tab"`), and the
    // close chord only reaches the active tab, so without this a keyboard
    // user has no way to close the one they are on.
    if ((e.key === 'Delete' || e.key === 'Backspace') && active === null) {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key !== 'Enter' || active !== null) return;
    e.preventDefault();
    onActivate();
  };

  return (
    <div
      ref={setNodeRef}
      className={styles.tab}
      data-pane={isPane || undefined}
      data-dragging={isDragging || undefined}
      // The drag transform is computed per frame by dnd-kit, so it stays inline.
      style={{ transform: CSS.Transform.toString(transform), transition }}
      onClick={onActivate}
      onAuxClick={(e) => {
        // Middle-click closes, the convention every other tab strip keeps.
        if (e.button === 1) {
          e.preventDefault();
          onClose();
        }
      }}
      {...attributes}
      {...listeners}
      // After the spread, so the composed handler wins over dnd-kit's raw one.
      onKeyDown={handleKeyDown}
      role="tab"
      id={tabDomId(tabId)}
      // Pairs the strip with the pane, so a screen-reader user can jump from a
      // tab to the terminal it names rather than hunting for it.
      aria-controls={tabPanelDomId(tabId)}
      aria-selected={isActive}
      aria-label={ariaLabel}
    >
      {labelFor(tabId)}
      {/*
        `tabIndex={-1}`: ARIA forbids a focusable descendant inside
        `role="tab"`. Stays a labelled button for pointer/virtual-cursor
        users; keyboard close goes through the `close_tab` chord instead.
      */}
      <span
        className={styles.close}
        role="button"
        tabIndex={-1}
        aria-label={`Close ${ariaLabel}`}
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          // Same reason as the click handler: without this the tab root's own
          // keydown sees the key and activates (Enter) or picks up a drag
          // (Space) on the tab we're closing.
          e.stopPropagation();
          e.preventDefault();
          onClose();
        }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        ×
      </span>
    </div>
  );
}
