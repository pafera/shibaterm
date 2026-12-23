import React from 'react';
import { useDomainStore } from '../stores/domain';
import type { ShortcutOverrides } from '../lib/keybindings';
import { SIDEBAR_KEYS, renderChords } from '../lib/shortcutReference';
import styles from './StartupTutorial.module.css';

// Each tutorial step pairs a 96×72 inline-SVG mini-mockup with a short copy
// block. SVG colors come from theme CSS variables so the icons re-theme
// automatically when the user switches app themes.

const ICON_VIEWBOX = '0 0 96 72';
const ICON_WIDTH = 96;
const ICON_HEIGHT = 72;

function StartIcon() {
  return (
    <svg
      viewBox={ICON_VIEWBOX}
      width={ICON_WIDTH}
      height={ICON_HEIGHT}
      role="img"
      aria-label="New session form"
    >
      <rect
        x={4}
        y={6}
        width={88}
        height={60}
        rx={4}
        fill="var(--ui-control-surface)"
        stroke="var(--chrome-border)"
      />
      <text x={10} y={18} fontSize={5} fontWeight={600} fill="var(--ui-text-dim)">
        PROJECT
      </text>
      <rect
        x={10}
        y={22}
        width={76}
        height={10}
        rx={2}
        fill="var(--chrome-bg-main)"
        stroke="var(--chrome-border)"
      />
      <text x={14} y={29} fontSize={6} fill="var(--ui-text-muted)">
        my-app
      </text>
      <text x={10} y={40} fontSize={5} fontWeight={600} fill="var(--ui-text-dim)">
        TOOL
      </text>
      <rect
        x={10}
        y={44}
        width={76}
        height={10}
        rx={2}
        fill="var(--chrome-bg-main)"
        stroke="var(--chrome-border)"
      />
      <circle cx={15} cy={49} r={1.5} fill="var(--ui-accent-primary)" />
      <text x={20} y={52} fontSize={6} fill="var(--ui-text-muted)">
        claude
      </text>
      <rect x={58} y={56} width={28} height={8} rx={2} fill="var(--ui-accent-primary)" />
      <text
        x={72}
        y={62}
        fontSize={6}
        fontWeight={600}
        textAnchor="middle"
        fill="var(--ui-accent-primary-contrast)"
      >
        Start
      </text>
    </svg>
  );
}

function TabsIcon() {
  return (
    <svg
      viewBox={ICON_VIEWBOX}
      width={ICON_WIDTH}
      height={ICON_HEIGHT}
      role="img"
      aria-label="Tab bar with three sessions"
    >
      {/* Active tab */}
      <rect x={4} y={6} width={28} height={14} rx={3} fill="var(--ui-accent-primary)" />
      <text
        x={18}
        y={15}
        fontSize={6}
        fontWeight={600}
        textAnchor="middle"
        fill="var(--ui-accent-primary-contrast)"
      >
        claude
      </text>
      {/* Inactive tabs */}
      <rect
        x={34}
        y={6}
        width={28}
        height={14}
        rx={3}
        fill="var(--ui-control-surface)"
        stroke="var(--chrome-border)"
      />
      <text x={48} y={15} fontSize={6} textAnchor="middle" fill="var(--ui-text-muted)">
        codex
      </text>
      <rect
        x={64}
        y={6}
        width={28}
        height={14}
        rx={3}
        fill="var(--ui-control-surface)"
        stroke="var(--chrome-border)"
      />
      <text x={78} y={15} fontSize={6} textAnchor="middle" fill="var(--ui-text-muted)">
        shell
      </text>
      {/* Terminal area */}
      <rect
        x={4}
        y={24}
        width={88}
        height={42}
        rx={3}
        fill="var(--chrome-bg-main)"
        stroke="var(--chrome-border)"
      />
      <rect x={10} y={32} width={42} height={2} rx={1} fill="var(--ui-text-dim)" opacity={0.5} />
      <rect x={10} y={38} width={62} height={2} rx={1} fill="var(--ui-text-dim)" opacity={0.5} />
      <rect x={10} y={44} width={28} height={2} rx={1} fill="var(--ui-text-dim)" opacity={0.5} />
      <rect x={10} y={50} width={50} height={2} rx={1} fill="var(--ui-text-dim)" opacity={0.5} />
      <rect x={10} y={56} width={3} height={5} fill="var(--ui-accent-primary)" />
    </svg>
  );
}

function NotifyIcon() {
  return (
    <svg
      viewBox={ICON_VIEWBOX}
      width={ICON_WIDTH}
      height={ICON_HEIGHT}
      role="img"
      aria-label="Desktop notification"
    >
      {/* Subtle drop shadow */}
      <rect
        x={8}
        y={20}
        width={80}
        height={34}
        rx={6}
        fill="var(--chrome-bg-deep)"
        opacity={0.35}
      />
      {/* Notification card */}
      <rect
        x={6}
        y={16}
        width={80}
        height={34}
        rx={6}
        fill="var(--ui-control-surface)"
        stroke="var(--chrome-border)"
      />
      {/* Bell */}
      <g transform="translate(14, 24)">
        <path
          d="M0 11 L12 11 L11 9 C10.5 8 10 6.5 10 4.5 C10 2 8 0 6 0 C4 0 2 2 2 4.5 C2 6.5 1.5 8 1 9 Z"
          fill="var(--ui-accent-primary)"
        />
        <circle cx={6} cy={13.5} r={1.5} fill="var(--ui-accent-primary)" />
        {/* Ringing arcs */}
        <path
          d="M -3 2 Q -5 5 -3 8"
          fill="none"
          stroke="var(--ui-accent-primary)"
          strokeWidth={1}
          strokeLinecap="round"
          opacity={0.6}
        />
        <path
          d="M 15 2 Q 17 5 15 8"
          fill="none"
          stroke="var(--ui-accent-primary)"
          strokeWidth={1}
          strokeLinecap="round"
          opacity={0.6}
        />
      </g>
      {/* Text */}
      <text x={32} y={28} fontSize={7} fontWeight={600} fill="var(--ui-text-primary)">
        ShibaTerm
      </text>
      <text x={32} y={37} fontSize={6} fill="var(--ui-text-muted)">
        Claude is waiting
      </text>
      <text x={32} y={45} fontSize={6} fill="var(--ui-text-muted)">
        on you
      </text>
    </svg>
  );
}

function PaletteIcon() {
  return (
    <svg
      viewBox={ICON_VIEWBOX}
      width={ICON_WIDTH}
      height={ICON_HEIGHT}
      role="img"
      aria-label="Command palette"
    >
      {/* Palette card */}
      <rect
        x={6}
        y={6}
        width={84}
        height={60}
        rx={4}
        fill="var(--ui-control-surface)"
        stroke="var(--chrome-border)"
      />
      {/* Search bar */}
      <rect
        x={10}
        y={10}
        width={76}
        height={10}
        rx={2}
        fill="var(--chrome-bg-main)"
        stroke="var(--chrome-border)"
      />
      <text x={14} y={17} fontSize={6} fill="var(--ui-text-primary)">
        claud
      </text>
      <rect x={32} y={13} width={1} height={4} fill="var(--ui-text-primary)" />
      {/* ⌘K chip */}
      <rect x={68} y={12} width={14} height={6} rx={1} fill="var(--chrome-bg-deep)" />
      <text x={75} y={17} fontSize={4} textAnchor="middle" fill="var(--ui-text-muted)">
        ⌘K
      </text>
      {/* Result rows */}
      <rect x={10} y={24} width={76} height={10} rx={2} fill="var(--ui-accent-primary)" />
      <text x={14} y={31} fontSize={6} fill="var(--ui-accent-primary-contrast)">
        claude · shibaterm
      </text>
      <text x={14} y={43} fontSize={6} fill="var(--ui-text-muted)">
        codex · my-app
      </text>
      <text x={14} y={53} fontSize={6} fill="var(--ui-text-muted)">
        Open Settings
      </text>
      <text x={14} y={63} fontSize={6} fill="var(--ui-text-dim)">
        Toggle Favorite
      </text>
    </svg>
  );
}

interface Step {
  number: string;
  title: string;
  /** `{action_id}` resolves to the chord in force; see `renderChords`. */
  body: string;
  Icon: React.ComponentType;
}

/**
 * Every chord in this file is written as `{action_id}` and resolved against
 * the user's bindings at render time — a literal string becomes a lie the
 * moment a chord is rebound. Same treatment as `buildPaletteItems`.
 */
const STEPS: Step[] = [
  {
    number: '①',
    title: 'Start a session',
    body: 'Click the + at the top of the sidebar, or press {new_session}. Pick a folder and an AI tool, then Start.',
    Icon: StartIcon,
  },
  {
    number: '②',
    title: 'Each tool gets its own tab',
    body: "Sessions live in tabs. Switch between them freely — your AI's state and scrollback stay alive in the background.",
    Icon: TabsIcon,
  },
  {
    number: '③',
    title: 'Get pinged when AI is waiting',
    body: 'Step away from the keyboard. When the AI finishes or pauses for input, ShibaTerm fires a desktop notification.',
    Icon: NotifyIcon,
  },
  {
    number: '④',
    title: 'Find anything with {open_palette}',
    body: 'One keystroke opens fuzzy search across every session, project, tab, and setting. Mark a project as a favorite to pin it to the top.',
    Icon: PaletteIcon,
  },
];

// Bullets use `backticks` to mark inline keybindings / UI labels — rendered as
// small <code>-style badges via the renderBulletText() helper below.
interface FeatureSection {
  header: string;
  bullets: string[];
}

const FEATURE_SECTIONS: FeatureSection[] = [
  {
    header: 'Sessions & Tabs',
    bullets: [
      'Press `SIDEBAR_SHELL` with a project selected in the sidebar to spawn a helper shell tab — perfect for `npm run dev`, `git status`, or `tail -f` alongside the AI.',
      'Tabs stay alive when you switch projects. Their scrollback, running process, and AI conversation are exactly where you left them when you return.',
      'Drag tabs to reorder them. Your open tabs come back in the same order on the next launch — click one to resume that session, or start typing in the one already focused.',
    ],
  },
  {
    header: 'Staying in the Loop',
    bullets: [
      'Set quiet hours in `Settings → Notifications` to silence the OS overnight (e.g. 22:00 → 08:00). Overnight ranges are handled correctly.',
      'Click any desktop notification to bring ShibaTerm forward and focus that exact session.',
      'When ShibaTerm is already in front, you get a discreet in-app banner instead of a noisy desktop notification.',
    ],
  },
  {
    header: 'Navigation',
    bullets: [
      'Press `SIDEBAR_FILTER` to filter the sidebar by name or path; `Esc` clears the filter.',
      'Favorite a project (`{open_palette}` → Toggle Favorite, or the star in the project detail view) to pin it to the top of the sidebar.',
      'Hit `SIDEBAR_RESUME` on any session row in the sidebar to resume it in a new tab.',
      'Switch tabs with `{next_tab}` / `{prev_tab}`, or jump straight to one with Cmd+1 … Cmd+9. `{toggle_sidebar}` hides the sidebar.',
    ],
  },
  {
    header: 'Make It Yours',
    bullets: [
      'Pick from 18 app themes for the chrome, and 16 per-project terminal themes (8 dark, 8 light) so a serious project can look austere and a side project playful.',
      'Tint each project a color (press `SIDEBAR_COLOR` when selected) for at-a-glance recognition in the sidebar.',
      'Adjust UI font size in `Settings → Appearance` independently of the terminal font.',
    ],
  },
  {
    header: 'Terminal Niceties',
    bullets: [
      '`Shift+Enter` or `Ctrl+J` inserts a literal newline — useful for multi-line prompts to Claude or Codex.',
      '`{find_in_terminal}` searches the focused pane; `{split_pane_right}` and `{split_pane_down}` show two tabs at once.',
      'Select text to auto-copy; click any URL in the terminal to open it in your default browser.',
      '`Settings → Backup` exports everything (settings, projects, sessions, favorites, tab order) to one JSON file you can carry to a new machine.',
      '`Settings → Integrations` registers the MCP server, which lets your agent search its own past sessions, and the read-only command line tool.',
    ],
  },
];

/** Sidebar bare keys, by the placeholder the copy above writes them as. */
const SIDEBAR_PLACEHOLDERS: Record<string, string> = {
  SIDEBAR_FILTER: SIDEBAR_KEYS.filter,
  SIDEBAR_COLOR: SIDEBAR_KEYS.color,
  SIDEBAR_RESUME: SIDEBAR_KEYS.resume,
  SIDEBAR_SHELL: SIDEBAR_KEYS.shell,
};

function renderBulletText(text: string, overrides: ShortcutOverrides): React.ReactNode[] {
  // Split on backticks; odd-indexed segments are keybinding / UI-label badges.
  return renderChords(text, overrides)
    .split('`')
    .map((part, i) => {
      if (i % 2 === 0) return part;
      return (
        <code key={i} className={styles.badge}>
          {SIDEBAR_PLACEHOLDERS[part] ?? part}
        </code>
      );
    });
}

function TutorialStep({
  number,
  title,
  body,
  Icon,
  overrides,
}: Step & { overrides: ShortcutOverrides }) {
  return (
    <div className={styles.step}>
      <div className={styles.stepIcon}>
        <Icon />
      </div>
      <div className={styles.stepText}>
        <div className={styles.stepTitle}>
          <span className={styles.stepNumber}>{number}</span> {renderChords(title, overrides)}
        </div>
        <div className={styles.stepBody}>{renderChords(body, overrides)}</div>
      </div>
    </div>
  );
}

function SectionHeader({ children }: { children: React.ReactNode }) {
  return <div className={styles.sectionHeader}>{children}</div>;
}

function FeatureSectionBlock({
  header,
  bullets,
  overrides,
}: FeatureSection & { overrides: ShortcutOverrides }) {
  return (
    <div className={styles.featureSection}>
      <SectionHeader>{header}</SectionHeader>
      <ul className={styles.bullets}>
        {bullets.map((bullet, i) => (
          <li key={i} className={styles.bullet}>
            {renderBulletText(bullet, overrides)}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The tutorial content itself — icons and copy, no dialog chrome — shared by
 * its two homes: `DetailEmptyState` embeds it inline, dismissible, the first
 * time someone sees the empty state; `TutorialOverlay` wraps it in a modal
 * reachable afterward from the Help menu and the command palette, since the
 * inline copy is one-shot. Named for where it first appears, not for every
 * place it can be reopened.
 */
export default function StartupTutorial() {
  const overrides = useDomainStore((s) => s.shortcuts);
  return (
    <div className={styles.tutorial}>
      <SectionHeader>Get Started</SectionHeader>
      {STEPS.map((step) => (
        <TutorialStep
          key={step.title}
          number={step.number}
          title={step.title}
          body={step.body}
          Icon={step.Icon}
          overrides={overrides}
        />
      ))}
      <div className={styles.features}>
        {FEATURE_SECTIONS.map((section) => (
          <FeatureSectionBlock
            key={section.header}
            header={section.header}
            bullets={section.bullets}
            overrides={overrides}
          />
        ))}
      </div>
    </div>
  );
}
