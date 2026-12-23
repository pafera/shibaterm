import { describe, it, expect } from 'vitest';
import {
  conversationHitHint,
  conversationHitIcon,
  conversationHitLabel,
  findMatchLines,
  highlightSegments,
  stepMatch,
  transcriptExportFilename,
  transcriptHitHint,
  transcriptHitLabel,
} from './transcripts';
import type { ConversationHit, TranscriptSearchHit } from '../types';

const hit = (overrides: Partial<TranscriptSearchHit> = {}): TranscriptSearchHit => ({
  session_id: 7,
  project_id: 1,
  project_name: 'shibaterm',
  tool: 'claude-code',
  title: null,
  started_at: '2026-07-27T10:00:00Z',
  match_count: 1,
  snippets: [{ line: 12, text: 'fixed the WAL pragma' }],
  ...overrides,
});

describe('transcript hit labelling', () => {
  it('names the project and tool, adding the session title when there is one', () => {
    expect(transcriptHitLabel(hit())).toBe('shibaterm — Claude Code');
    expect(transcriptHitLabel(hit({ title: 'wal fix' }))).toBe('shibaterm — Claude Code · wal fix');
  });

  it('shows the first match, and the total count once there is more than one', () => {
    expect(transcriptHitHint(hit())).toBe('fixed the WAL pragma');
    expect(transcriptHitHint(hit({ match_count: 4 }))).toBe('4 matches · fixed the WAL pragma');
  });

  it('survives a hit that carries no snippets', () => {
    expect(transcriptHitHint(hit({ snippets: [] }))).toBe('');
  });
});

describe('findMatchLines', () => {
  const text = 'alpha\nbeta NEEDLE\ngamma\nneedle again\n';

  it('finds every matching line, case-insensitively', () => {
    expect(findMatchLines(text, 'needle')).toEqual([1, 3]);
    expect(findMatchLines(text, 'NEEDLE')).toEqual([1, 3]);
  });

  it('returns nothing for a blank query rather than every line', () => {
    expect(findMatchLines(text, '   ')).toEqual([]);
  });

  it('returns nothing when the phrase is absent', () => {
    expect(findMatchLines(text, 'absent')).toEqual([]);
  });
});

describe('highlightSegments', () => {
  it('splits a line into alternating plain and matching runs', () => {
    expect(highlightSegments('run the needle test', 'needle')).toEqual([
      { text: 'run the ', match: false },
      { text: 'needle', match: true },
      { text: ' test', match: false },
    ]);
  });

  it('preserves the original casing of a case-insensitive match', () => {
    // The highlight must show what the terminal printed, not the query.
    expect(highlightSegments('WAL pragma', 'wal')).toEqual([
      { text: 'WAL', match: true },
      { text: ' pragma', match: false },
    ]);
  });

  it('highlights every occurrence in a line', () => {
    const segs = highlightSegments('a b a b a', 'a');
    expect(segs.filter((s) => s.match)).toHaveLength(3);
    expect(segs.map((s) => s.text).join('')).toBe('a b a b a');
  });

  it('returns the whole line as one plain run when nothing matches', () => {
    expect(highlightSegments('plain line', 'zzz')).toEqual([{ text: 'plain line', match: false }]);
    expect(highlightSegments('plain line', '  ')).toEqual([{ text: 'plain line', match: false }]);
  });
});

describe('stepMatch', () => {
  it('wraps in both directions', () => {
    expect(stepMatch([3, 9, 14], 0, 1)).toBe(1);
    expect(stepMatch([3, 9, 14], 2, 1)).toBe(0);
    expect(stepMatch([3, 9, 14], 0, -1)).toBe(2);
  });

  it('stays at zero when there is nothing to step through', () => {
    expect(stepMatch([], 0, 1)).toBe(0);
    expect(stepMatch([], 0, -1)).toBe(0);
  });
});

describe('transcriptExportFilename', () => {
  it('names the file after the project, the tool, and when the work happened', () => {
    expect(transcriptExportFilename('starling', 'claude-code', '2026-07-27T10:00:00Z')).toBe(
      'shibaterm-starling-claude-code-2026-07-27.md',
    );
  });

  it('reduces a project name to something a filesystem accepts', () => {
    // This string becomes a path. `feature/auth (v2)` would otherwise propose a
    // nested directory that does not exist, and the save would fail with a path
    // error the user cannot connect to their project's name.
    expect(transcriptExportFilename('feature/auth (v2)', 'codex', '2026-07-27T10:00:00Z')).toBe(
      'shibaterm-feature-auth-v2-codex-2026-07-27.md',
    );
  });

  it('drops a timestamp it cannot read rather than putting junk in the name', () => {
    expect(transcriptExportFilename('proj', 'shell', 'not-a-date')).toBe('shibaterm-proj-shell.md');
  });

  it('still proposes a usable name when nothing survives slugging', () => {
    expect(transcriptExportFilename('!!!', '???', '')).toBe('shibaterm-transcript.md');
  });

  it('falls back to a generic project label when there is no project', () => {
    expect(transcriptExportFilename(undefined, 'pi', '2026-01-02T00:00:00Z')).toBe(
      'shibaterm-session-pi-2026-01-02.md',
    );
  });
});

describe('conversation hit formatting', () => {
  const hit = (over: Partial<ConversationHit> = {}): ConversationHit => ({
    session_id: 1,
    project_id: 1,
    project_name: 'shibaterm',
    tool: 'claude-code',
    title: null,
    started_at: '2026-08-23T10:00:00Z',
    seq: 0,
    role: 'user',
    tool_name: null,
    file_path: null,
    body: 'fix the watchdog thread',
    ...over,
  });

  /// The opposite emphasis from a transcript hit, and deliberately: a
  /// transcript hit says "this session mentioned your phrase", so the session
  /// names the row; a conversation hit *is* what was said.
  it('leads with what was said, not with the session', () => {
    expect(conversationHitLabel(hit())).toBe('fix the watchdog thread');
    expect(conversationHitHint(hit())).toBe('shibaterm — Claude Code');
  });

  it('leads the hint with the file when the turn touched one', () => {
    const h = hit({ role: 'tool', tool_name: 'Edit', file_path: '/code/shiba/src/pty_manager.rs' });
    expect(conversationHitHint(h)).toBe('src/pty_manager.rs · shibaterm — Claude Code');
  });

  it('falls back to the tool name when there is no file', () => {
    const h = hit({ role: 'tool', tool_name: 'Bash' });
    expect(conversationHitHint(h)).toBe('Bash · shibaterm — Claude Code');
  });

  /// Without a per-role mark, a list mixing "what I asked" with "what a tool
  /// did" reads as one undifferentiated stream.
  it('marks each side of the conversation distinctly', () => {
    const icons = ['user', 'assistant', 'tool'].map((role) => conversationHitIcon(hit({ role })));
    expect(new Set(icons).size).toBe(3);
  });
});
