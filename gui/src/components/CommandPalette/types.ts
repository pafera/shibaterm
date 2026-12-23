// Dim uppercase header a row appears under. Literal order doesn't matter —
// render order is fixed in CommandPalette.tsx's GROUP_ORDER. A string union
// (not derived from items) keeps grouping O(items).
export type PaletteGroup =
  | 'tab'
  | 'session'
  | 'transcript' // what the terminal printed
  // Prompts, replies, and tool calls with touched files — separate from
  // `transcript` because a path there was printed, here it was edited.
  | 'conversation'
  | 'project'
  | 'recent'
  | 'setting'
  | 'command';

// Discriminated only by `group`; the uniform `run()` lets the component
// dispatch any action via `items[highlight].run()` without knowing the source.
export interface PaletteItem {
  /** Encodes the source so two providers can't collide (session 42 vs tab -42). */
  id: string;
  group: PaletteGroup;
  /** Primary text; drives the fuzzy match. */
  label: string;
  /** Dim secondary line (project path, parent directory, etc.). */
  hint?: string;
  /** Extra invisible fuzzy-match strings, e.g. so a project item also matches its full path. */
  keywords?: string[];
  /** Glyph before the label; mirrors the Sidebar/TabBar icon vocabulary. */
  icon?: string;
  /** Right-side accelerator hint (e.g. "⌘K"), display-only. */
  shortcut?: string;
  // Skip the fuzzy filter: transcript hits match against session *output*,
  // which the palette never sees, so scoring the label would drop them.
  preMatched?: boolean;
  /** Fired by Enter or click; awaited so a rejection reaches `runItem`'s notifyError. */
  run: () => void | Promise<void>;
}
