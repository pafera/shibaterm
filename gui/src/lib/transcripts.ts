import type { ConversationHit, TranscriptSearchHit } from '../types';
import { toolDisplayName } from './tool';

/**
 * Transcript hit labelling and match highlighting. Case-insensitive substring
 * matching, matching the backend's `TranscriptStore::search`. Deliberately
 * not `fuzzyScore` — a subsequence match over a megabyte of output matches
 * nearly everything and ranks by accident.
 */

/** Row label for a transcript hit: which project, which tool, which session. */
export function transcriptHitLabel(hit: TranscriptSearchHit): string {
  const base = `${hit.project_name} — ${toolDisplayName(hit.tool)}`;
  return hit.title ? `${base} · ${hit.title}` : base;
}

/** Secondary line for a transcript hit: first matching line, prefixed with match count if >1. */
export function transcriptHitHint(hit: TranscriptSearchHit): string {
  const first = hit.snippets[0]?.text ?? '';
  return hit.match_count > 1 ? `${hit.match_count} matches · ${first}` : first;
}

/**
 * Primary line for a conversation hit: the turn's own text, not the session
 * name — the opposite of {@link transcriptHitLabel}. The session moves to
 * the hint.
 */
export function conversationHitLabel(hit: ConversationHit): string {
  return hit.body;
}

/**
 * Secondary line: file path (last two segments, so the distinguishing end
 * survives) if present, else tool name, else project/tool.
 */
export function conversationHitHint(hit: ConversationHit): string {
  const where = `${hit.project_name} — ${toolDisplayName(hit.tool)}`;
  if (hit.file_path) return `${shortPath(hit.file_path)} · ${where}`;
  if (hit.tool_name) return `${hit.tool_name} · ${where}`;
  return where;
}

/** Role glyph, so a mixed list of user/tool/assistant rows stays scannable. */
export function conversationHitIcon(hit: ConversationHit): string {
  switch (hit.role) {
    case 'user':
      return '›';
    case 'tool':
      return '⚙';
    default:
      return '❞';
  }
}

/** The last two path segments, which is the part that identifies a file. */
function shortPath(path: string): string {
  const parts = path.split('/').filter(Boolean);
  return parts.slice(-2).join('/') || path;
}

/**
 * Export filename: `shibaterm-<project>-<tool>-<yyyy-mm-dd>.md`. Each
 * component is slugged to `[a-z0-9-]` since this string becomes a filesystem
 * path. Date comes from the session, not today.
 */
export function transcriptExportFilename(
  projectName: string | undefined,
  tool: string,
  startedAt: string,
): string {
  const slug = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  const date = startedAt.slice(0, 10);
  const parts = [
    slug(projectName ?? 'session'),
    slug(tool),
    /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '',
  ]
    .filter((p) => p !== '')
    .join('-');
  return `shibaterm-${parts || 'transcript'}.md`;
}

/** 0-based indices of lines in `text` containing `query`. Blank query returns `[]`, not every line. */
export function findMatchLines(text: string, query: string): number[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return [];
  const out: number[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].toLowerCase().includes(needle)) out.push(i);
  }
  return out;
}

/** A run of transcript text, flagged as matching the query or not. */
export interface HighlightSegment {
  text: string;
  match: boolean;
}

/**
 * Split a line into alternating non-match/match runs so the renderer can wrap
 * matches without building HTML from user data. Blank/absent query returns
 * the whole line as one non-matching segment.
 */
export function highlightSegments(line: string, query: string): HighlightSegment[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return [{ text: line, match: false }];
  const haystack = line.toLowerCase();
  const segments: HighlightSegment[] = [];
  let cursor = 0;
  for (;;) {
    const at = haystack.indexOf(needle, cursor);
    if (at === -1) break;
    if (at > cursor) segments.push({ text: line.slice(cursor, at), match: false });
    segments.push({ text: line.slice(at, at + needle.length), match: true });
    cursor = at + needle.length;
  }
  if (segments.length === 0) return [{ text: line, match: false }];
  if (cursor < line.length) segments.push({ text: line.slice(cursor), match: false });
  return segments;
}

/** Step through `matches` with wraparound. Empty list stays at 0, so callers can render "0/0" unconditionally. */
export function stepMatch(matches: number[], current: number, delta: number): number {
  if (matches.length === 0) return 0;
  return (current + delta + matches.length) % matches.length;
}
