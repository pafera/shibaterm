import type { Project } from '../types';
import { normalizeTag } from './sessionTags';

/**
 * Filter syntax for the command palette's transcript search.
 *
 * The backend scopes a search by project, tool, and start date before
 * decompressing anything, so a scoped search is cheaper as well as more
 * precise. This module pulls inline `key:value` tokens out of one text field:
 *
 *   fix the WAL pragma tool:claude since:7d
 *   project:shibaterm rename          → every rename in one project
 *   re:on code \\d{4}                 → regex, same as Cmd+F
 *   case:on WAL                       → case-sensitive
 *
 * Values are unquoted and whitespace-delimited — deliberate: a project name
 * with a space is reachable by its unique prefix, and quoting would buy one
 * edge case for an escaping story on every token.
 */

/**
 * The tokens recognised as scoping filters.
 *
 * `file`, `role` and `used` scope the *conversation* search rather than the
 * transcript one — see `ParsedTranscriptQuery`. Same list because it's the
 * same syntax typed into the same field.
 *
 * `used` rather than `tool` for the agent-tool filter: `tool:` already means
 * the AI CLI (`claude-code`, `codex`), and one token meaning two things
 * depending on which search reads it would be a confusing overload.
 */
const FILTER_KEYS = ['project', 'tool', 'since', 'file', 'role', 'used', 'tag', 'branch'] as const;
type FilterKey = (typeof FILTER_KEYS)[number];

/** Roles a `role:` token may name. */
export const CONVERSATION_ROLES = ['user', 'assistant', 'tool'] as const;
export type ConversationRole = (typeof CONVERSATION_ROLES)[number];

/**
 * Tokens that change *how* the phrase is matched, not which sessions are
 * searched. Values are booleans, not free text — an unparseable `since:`
 * means "search nothing", but an unparseable `case:` is just a word.
 */
const FLAG_KEYS = ['re', 'case', 'failed'] as const;
type FlagKey = (typeof FLAG_KEYS)[number];

/**
 * `on`/`off` and common synonyms. Anything else falls back to being part of
 * the phrase — same rule the filter keys use for an unrecognised key, so
 * `case:sensitive` searches for the literal text.
 */
const FLAG_VALUES: Record<string, boolean> = {
  on: true,
  true: true,
  yes: true,
  '1': true,
  off: false,
  false: false,
  no: false,
  '0': false,
};

/** Relative `since` shorthands, as milliseconds per unit. */
const SINCE_UNIT_MS: Record<string, number> = {
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
  // Calendar months vary; 30 days approximates "3m of history" without
  // pretending to precision this filter doesn't have.
  m: 2_592_000_000,
};

export interface ParsedTranscriptQuery {
  /** The phrase to search for, with every filter token removed. */
  text: string;
  /** Raw token values, exactly as typed. Resolution happens separately. */
  project?: string;
  tool?: string;
  since?: string;
  /** Match the phrase as a regular expression. */
  re?: boolean;
  /** Match the phrase case-sensitively. */
  case?: boolean;
  /**
   * Substring of a file path a tool call targeted — scopes the conversation
   * search, the only one that knows what a session touched.
   */
  file?: string;
  /** `user`, `assistant` or `tool`. Scopes the conversation search. */
  role?: string;
  /** Name of an agent tool (`Edit`, `Bash`, an MCP server's). */
  used?: string;
  /**
   * A session tag. Scopes the transcript search *and*, on its own, is a
   * complete question — "everything I did on the auth refactor" spans
   * projects, which no other filter can express.
   */
  tag?: string;
  /**
   * `failed:on` — a session-row property like `tag`, answered on its own:
   * "what failed this week" needs no phrase.
   */
  failed?: boolean;
  /**
   * A git branch a session started on. Exact and case-sensitive — git's own
   * matching, not a normalised form the way `tag` has one. Same "answers on
   * its own" property as `tag`: a worktree's branch is a session-row field,
   * not something either search index holds.
   */
  branch?: string;
}

/**
 * Split a raw palette query into its phrase and its filter tokens.
 *
 * A key with an empty value (`since:`, mid-typing) is dropped rather than
 * treated as a filter, so the syntax doesn't look broken while being typed.
 * The last occurrence of a repeated key wins.
 */
export function parseTranscriptSearchQuery(raw: string): ParsedTranscriptQuery {
  const parsed: ParsedTranscriptQuery = { text: '' };
  const words: string[] = [];
  for (const token of raw.split(/\s+/)) {
    if (token === '') continue;
    const at = token.indexOf(':');
    const key = at === -1 ? '' : token.slice(0, at).toLowerCase();
    const value = token.slice(at + 1);
    if ((FLAG_KEYS as readonly string[]).includes(key)) {
      const flag = FLAG_VALUES[value.toLowerCase()];
      if (flag === undefined) words.push(token);
      else parsed[key as FlagKey] = flag;
      continue;
    }
    if (!(FILTER_KEYS as readonly string[]).includes(key)) {
      words.push(token);
      continue;
    }
    if (value !== '') parsed[key as FilterKey] = value;
  }
  parsed.text = words.join(' ');
  return parsed;
}

/**
 * A `since` token as an ISO-8601 instant, or `null` when it is not a date.
 *
 * Accepts `7d` / `24h` / `2w` / `3m` and a bare `YYYY-MM-DD`. `now` is a
 * parameter so the relative forms are testable without freezing the clock.
 */
export function resolveSince(token: string, now: Date): string | null {
  const relative = /^(\d+)([hdwm])$/i.exec(token);
  if (relative) {
    const amount = Number(relative[1]);
    const unit = SINCE_UNIT_MS[relative[2].toLowerCase()];
    if (amount > 0 && unit) return new Date(now.getTime() - amount * unit).toISOString();
    return null;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) {
    // UTC midnight, so `Date` doesn't treat a bare date as local on some
    // platforms and UTC on others.
    const at = new Date(`${token}T00:00:00Z`);
    return Number.isNaN(at.getTime()) ? null : at.toISOString();
  }
  return null;
}

/**
 * A project name (or unique prefix) as a project id, or `null` when no single
 * project matches.
 *
 * Prefix matching makes the unquoted syntax usable (`project:shiba` reaches
 * "shibaterm"), but an *ambiguous* prefix resolves to `null` rather than the
 * first match — silently searching the wrong project looks like a right answer.
 */
export function resolveProjectId(name: string, projects: Project[]): number | null {
  const needle = name.toLowerCase();
  const exact = projects.find((p) => p.name.toLowerCase() === needle);
  if (exact) return exact.id;
  const prefixed = projects.filter((p) => p.name.toLowerCase().startsWith(needle));
  return prefixed.length === 1 ? prefixed[0].id : null;
}

/** Arguments for the backend `search_transcripts` command. */
export interface TranscriptSearchRequest {
  query: string;
  projectId?: number;
  tool?: string;
  since?: string;
  /** Canonical tag; see `lib/sessionTags.ts`. */
  tag?: string;
  /** Exact, case-sensitive git branch name. */
  branch?: string;
  regex?: boolean;
  caseSensitive?: boolean;
}

/**
 * The backend call a raw query asks for, or `null` when it asks for nothing
 * searchable.
 *
 * `null` covers three cases, deliberately undistinguished: a phrase below
 * `minQueryLength`, an unresolvable `project:`, and an unparseable `since:`.
 * The latter two matter — dropping the filter and searching anyway would
 * quietly return results outside the scope the user asked for.
 */
export function buildTranscriptSearchRequest(
  parsed: ParsedTranscriptQuery,
  projects: Project[],
  now: Date,
  minQueryLength: number,
): TranscriptSearchRequest | null {
  const query = parsed.text.trim();
  if (query.length < minQueryLength) return null;
  const request: TranscriptSearchRequest = { query };
  if (parsed.project !== undefined) {
    const id = resolveProjectId(parsed.project, projects);
    if (id === null) return null;
    request.projectId = id;
  }
  if (parsed.since !== undefined) {
    const since = resolveSince(parsed.since, now);
    if (since === null) return null;
    request.since = since;
  }
  // Passed through unresolved: the backend already canonicalises every
  // spelling it accepts (`claude` → `claude-code`); a second table here
  // would just drift.
  if (parsed.tool !== undefined) request.tool = parsed.tool;
  // Canonicalised here rather than passed raw: the backend matches the stored
  // form exactly, so `tag:Auth Refactor` has to become `auth-refactor` before
  // it goes. An unusable tag drops the filter — `searchQueryProblem` diagnoses
  // it, the same split every other filter uses.
  if (parsed.tag !== undefined) {
    const tag = normalizeTag(parsed.tag);
    if (tag === null) return null;
    request.tag = tag;
  }
  // Passed through unresolved, unlike `tag`: a branch name has no canonical
  // form to normalise into — its case and punctuation are git's.
  if (parsed.branch !== undefined) request.branch = parsed.branch;
  // Sent only when set, so the backend's defaults stay the one definition of "off".
  if (parsed.re !== undefined) request.regex = parsed.re;
  if (parsed.case !== undefined) request.caseSensitive = parsed.case;
  return request;
}

/**
 * The syntax, as the palette shows it. Derived from the same key lists the
 * parser uses, so a key added there without a line here fails
 * `transcriptSearchQuery.test.ts` rather than quietly going undocumented.
 */
export const FILTER_HELP: readonly { token: string; means: string }[] = [
  { token: 'project:', means: 'one project, by name or unique prefix' },
  { token: 'tool:', means: 'the AI CLI — claude, codex…' },
  { token: 'since:', means: '7d, 24h, 2w, 3m, or 2026-01-31' },
  { token: 'file:', means: 'sessions whose tool calls touched this path' },
  { token: 'role:', means: `${CONVERSATION_ROLES.join(', ')}` },
  { token: 'used:', means: 'an agent tool — Edit, Bash, an MCP server' },
  { token: 'tag:', means: 'sessions you tagged with this, across every project' },
  { token: 'failed:on', means: 'sessions that crashed or ended non-zero, this week' },
  { token: 'branch:', means: 'sessions started on this git branch, exact and case-sensitive' },
  { token: 're:on', means: 'match the phrase as a regular expression' },
  { token: 'case:on', means: 'match case-sensitively' },
] as const;

/** Every key the help list must cover, for the completeness test. */
export const ALL_QUERY_KEYS: readonly string[] = [...FILTER_KEYS, ...FLAG_KEYS];

/**
 * `FILTER_HELP` entries whose token starts with `word` — what an operator
 * autocomplete offers for the word the caret is currently in. Empty once a
 * colon has been typed: at that point the word is a value, not a key, and
 * nothing here enumerates values.
 */
export function operatorSuggestions(word: string): readonly { token: string; means: string }[] {
  if (word === '' || word.includes(':')) return [];
  const needle = word.toLowerCase();
  return FILTER_HELP.filter((entry) => entry.token.toLowerCase().startsWith(needle));
}

/**
 * Why this query cannot be searched, or `null` when it can.
 *
 * Only the *filters* are diagnosed. The `null` returns in the request builders
 * above are correct behaviour but were indistinguishable from "no matches" at
 * the UI, so a typo in `since:` looked like an empty result set. A phrase
 * shorter than the index minimum is not a mistake and isn't diagnosed here —
 * the palette handles that separately.
 */
export function searchQueryProblem(
  parsed: ParsedTranscriptQuery,
  projects: Project[],
  now: Date,
): string | null {
  if (parsed.project !== undefined && resolveProjectId(parsed.project, projects) === null) {
    return `No single project matches "${parsed.project}".`;
  }
  if (parsed.since !== undefined && resolveSince(parsed.since, now) === null) {
    return `since:${parsed.since} is not a date. Try 7d, 24h, 2w, 3m, or 2026-01-31.`;
  }
  if (
    parsed.role !== undefined &&
    !(CONVERSATION_ROLES as readonly string[]).includes(parsed.role.trim().toLowerCase())
  ) {
    return `role:${parsed.role} must be one of ${CONVERSATION_ROLES.join(', ')}.`;
  }
  if (parsed.tag !== undefined && normalizeTag(parsed.tag) === null) {
    return `tag:${parsed.tag} is not a usable tag.`;
  }
  return null;
}

/**
 * The tag whose sessions the query is asking for, or `null`.
 *
 * `tag:` is the one filter that answers on its own: the transcript and
 * conversation searches both need a phrase (or a filter their index knows
 * about), and a tag is a property of the session row, not of anything either
 * index holds. So it gets its own lookup rather than being dropped when the
 * phrase is empty.
 */
export function taggedSessionsRequest(parsed: ParsedTranscriptQuery): string | null {
  if (parsed.tag === undefined) return null;
  return normalizeTag(parsed.tag);
}

/** A week, in milliseconds — the fixed window `failed:on` asks about. */
const WEEK_MS = 7 * 86_400_000;

/**
 * The `since` instant `failed:on` asks about, or `null` when the flag is not
 * set (or set to `off`). Fixed at 7 days rather than a `since:`-style token:
 * "this week" is the whole feature, not a range picker.
 */
export function failedSessionsRequest(parsed: ParsedTranscriptQuery, now: Date): string | null {
  if (parsed.failed !== true) return null;
  return new Date(now.getTime() - WEEK_MS).toISOString();
}

/**
 * The branch whose sessions the query is asking for, or `null`.
 *
 * Mirrors `taggedSessionsRequest`: `branch:` answers on its own the same way
 * `tag:` does, for the same reason — a git branch is a property of the
 * session row, which neither search index holds.
 */
export function branchedSessionsRequest(parsed: ParsedTranscriptQuery): string | null {
  if (parsed.branch === undefined) return null;
  const branch = parsed.branch.trim();
  return branch === '' ? null : branch;
}

/** Arguments for the backend `search_conversations` command. */
export interface ConversationSearchRequest {
  query: string;
  role?: ConversationRole;
  file?: string;
  tool?: string;
}

/**
 * The conversation-search call a raw query asks for, or `null` for one that
 * asks for nothing.
 *
 * Two ways to be searchable: a phrase long enough to index, **or** a structural filter with no
 * phrase.
 *
 * An unrecognised `role:` yields `null` rather than being dropped, same as an
 * unresolvable `project:` above — searching anyway would return results
 * outside the requested scope.
 */
export function buildConversationSearchRequest(
  parsed: ParsedTranscriptQuery,
  minQueryLength: number,
): ConversationSearchRequest | null {
  const query = parsed.text.trim();
  const file = parsed.file?.trim();
  const used = parsed.used?.trim();
  let role: ConversationRole | undefined;
  if (parsed.role !== undefined) {
    const candidate = parsed.role.trim().toLowerCase();
    if (!(CONVERSATION_ROLES as readonly string[]).includes(candidate)) return null;
    role = candidate as ConversationRole;
  }
  const hasStructuralFilter = Boolean(file) || Boolean(used);
  if (!hasStructuralFilter && query.length < minQueryLength) return null;

  const request: ConversationSearchRequest = { query };
  if (role !== undefined) request.role = role;
  if (file) request.file = file;
  if (used) request.tool = used;
  return request;
}
