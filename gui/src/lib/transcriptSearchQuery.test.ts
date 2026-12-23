import { describe, it, expect } from 'vitest';
import {
  branchedSessionsRequest,
  buildConversationSearchRequest,
  buildTranscriptSearchRequest,
  parseTranscriptSearchQuery,
  resolveProjectId,
  resolveSince,
  ALL_QUERY_KEYS,
  FILTER_HELP,
  operatorSuggestions,
  searchQueryProblem,
  taggedSessionsRequest,
  failedSessionsRequest,
} from './transcriptSearchQuery';
import type { Project } from '../types';

const NOW = new Date('2026-07-27T12:00:00Z');

function project(id: number, name: string): Project {
  return {
    id,
    name,
    path: `/code/${name}`,
    bg_color: null,
    terminal_theme: null,
    auto_accept: false,
    transcripts_enabled: null,
    notifications_mode: null,
    input_tokens: 0,
    output_tokens: 0,
    cached_tokens: 0,
    model: null,
    git_branch: null,
    git_head_start: null,
    discovered: false,
    created_at: NOW.toISOString(),
    updated_at: NOW.toISOString(),
    workspace: null,
    archived: false,
  } as Project;
}

const PROJECTS = [project(1, 'shibaterm'), project(2, 'shibacode'), project(3, 'atlas')];

describe('parseTranscriptSearchQuery', () => {
  it('keeps a query with no filters intact', () => {
    expect(parseTranscriptSearchQuery('fix the WAL pragma')).toEqual({
      text: 'fix the WAL pragma',
    });
  });

  it('strips filter tokens out of the phrase', () => {
    expect(parseTranscriptSearchQuery('tool:claude fix the WAL since:7d')).toEqual({
      text: 'fix the WAL',
      tool: 'claude',
      since: '7d',
    });
  });

  it('recognises a filter wherever it appears, not only at the start', () => {
    const parsed = parseTranscriptSearchQuery('rename project:atlas');
    expect(parsed.text).toBe('rename');
    expect(parsed.project).toBe('atlas');
  });

  // A colon is ordinary in terminal output ("error: no such file"), so only
  // the three known keys may claim one.
  it('leaves an unknown key: token in the phrase', () => {
    expect(parseTranscriptSearchQuery('error: ENOENT')).toEqual({ text: 'error: ENOENT' });
  });

  it('ignores a key with no value yet, so typing one does not break the search', () => {
    expect(parseTranscriptSearchQuery('since: WAL')).toEqual({ text: 'WAL' });
  });

  it('lets the last of a repeated key win', () => {
    expect(parseTranscriptSearchQuery('tool:codex WAL tool:claude').tool).toBe('claude');
  });

  it('matches the key case-insensitively', () => {
    expect(parseTranscriptSearchQuery('Tool:claude WAL').tool).toBe('claude');
  });
});

describe('resolveSince', () => {
  it('reads relative shorthands against the clock it is given', () => {
    expect(resolveSince('7d', NOW)).toBe('2026-07-20T12:00:00.000Z');
    expect(resolveSince('24h', NOW)).toBe('2026-07-26T12:00:00.000Z');
    expect(resolveSince('2w', NOW)).toBe('2026-07-13T12:00:00.000Z');
  });

  it('anchors a bare date at UTC midnight so it covers the whole day', () => {
    expect(resolveSince('2026-07-01', NOW)).toBe('2026-07-01T00:00:00.000Z');
  });

  it('rejects anything that is not a date', () => {
    expect(resolveSince('yesterday', NOW)).toBeNull();
    expect(resolveSince('0d', NOW)).toBeNull();
    expect(resolveSince('7y', NOW)).toBeNull();
    expect(resolveSince('2026-13-45', NOW)).toBeNull();
  });
});

describe('resolveProjectId', () => {
  it('matches a full name case-insensitively', () => {
    expect(resolveProjectId('SHIBATERM', PROJECTS)).toBe(1);
  });

  it('matches an unambiguous prefix', () => {
    expect(resolveProjectId('atl', PROJECTS)).toBe(3);
  });

  // Picking the first of two candidates would be a wrong answer that looks
  // exactly like a right one.
  it('refuses an ambiguous prefix rather than guessing', () => {
    expect(resolveProjectId('shiba', PROJECTS)).toBeNull();
  });

  it('prefers an exact name over the prefix it also is', () => {
    const projects = [...PROJECTS, project(4, 'shiba')];
    expect(resolveProjectId('shiba', projects)).toBe(4);
  });

  it('returns null for a project that does not exist', () => {
    expect(resolveProjectId('nope', PROJECTS)).toBeNull();
  });
});

describe('buildTranscriptSearchRequest', () => {
  const build = (raw: string) =>
    buildTranscriptSearchRequest(parseTranscriptSearchQuery(raw), PROJECTS, NOW, 2);

  it('passes a bare phrase through with no filters', () => {
    expect(build('WAL pragma')).toEqual({ query: 'WAL pragma' });
  });

  it('resolves all three filters at once', () => {
    expect(build('project:atlas tool:claude since:7d rename')).toEqual({
      query: 'rename',
      projectId: 3,
      tool: 'claude',
      since: '2026-07-20T12:00:00.000Z',
    });
  });

  it('leaves the tool token unresolved for the backend to canonicalise', () => {
    expect(build('tool:claude WAL')?.tool).toBe('claude');
  });

  it('declines a phrase shorter than the minimum', () => {
    expect(build('a')).toBeNull();
  });

  // The phrase is measured after the tokens are removed — `tool:claude` on its
  // own is a scope, not something to search for.
  it('declines a query that is nothing but filters', () => {
    expect(build('tool:claude since:7d')).toBeNull();
  });

  // Dropping the filter and searching anyway would return hits from outside
  // the scope the user asked for, which reads as a correct result.
  it('declines rather than widening when a project filter matches nothing', () => {
    expect(build('project:nope WAL')).toBeNull();
  });

  it('declines rather than widening when a project prefix is ambiguous', () => {
    expect(build('project:shiba WAL')).toBeNull();
  });

  it('declines rather than widening when since: is not a date', () => {
    expect(build('since:yesterday WAL')).toBeNull();
  });

  // The two capabilities in-terminal search (Cmd+F) has always had. They change
  // how the phrase matches, not which sessions are searched, so they are not
  // part of the "decline rather than widen" rule above.
  it('passes the match flags through and strips them from the phrase', () => {
    const request = build('re:on case:on code');
    expect(request).toEqual({ query: 'code', regex: true, caseSensitive: true });
  });

  it('omits a flag that was never typed, so the backend default stands', () => {
    const request = build('plain query');
    expect(request).not.toHaveProperty('regex');
    expect(request).not.toHaveProperty('caseSensitive');
  });

  it('accepts the off spellings so a flag can be turned back off mid-query', () => {
    expect(build('re:off case:no WAL')).toEqual({
      query: 'WAL',
      regex: false,
      caseSensitive: false,
    });
  });

  // An unrecognised value is not a flag at all — searching for the literal
  // text beats silently guessing which state the user meant.
  it('treats an unrecognised flag value as part of the phrase', () => {
    expect(build('case:sensitive WAL')?.query).toBe('case:sensitive WAL');
    expect(build('case:sensitive WAL')).not.toHaveProperty('caseSensitive');
  });
});

describe('buildConversationSearchRequest', () => {
  const parse = (raw: string) => parseTranscriptSearchQuery(raw);

  it('searches on a phrase alone', () => {
    expect(buildConversationSearchRequest(parse('the watchdog thread'), 3)).toEqual({
      query: 'the watchdog thread',
    });
  });

  /// The query nothing else could answer, and the reason a phrase is not
  /// required: "every session that touched this file" is complete on its own.
  it('searches on a structural filter with no phrase at all', () => {
    expect(buildConversationSearchRequest(parse('file:pty_manager.rs'), 3)).toEqual({
      query: '',
      file: 'pty_manager.rs',
    });
    expect(buildConversationSearchRequest(parse('used:Bash'), 3)).toEqual({
      query: '',
      tool: 'Bash',
    });
  });

  it('refuses a phrase below the index floor when nothing else scopes it', () => {
    // Under the trigram size the index matches nothing rather than everything
    // containing it, so an empty result would not mean what it looks like.
    expect(buildConversationSearchRequest(parse('ab'), 3)).toBeNull();
  });

  it('combines a phrase with a filter', () => {
    expect(
      buildConversationSearchRequest(parse('deadlock file:pty_manager.rs role:user'), 3),
    ).toEqual({ query: 'deadlock', file: 'pty_manager.rs', role: 'user' });
  });

  /// An unrecognised filter yields no search rather than a wider one — the same
  /// rule `buildTranscriptSearchRequest` applies to an unresolvable `project:`.
  /// Dropping it would return results from outside the scope that was asked for.
  it('refuses an unknown role rather than ignoring it', () => {
    expect(buildConversationSearchRequest(parse('anything role:robot'), 3)).toBeNull();
  });

  it('accepts a role in any casing', () => {
    expect(buildConversationSearchRequest(parse('anything role:USER'), 3)?.role).toBe('user');
  });

  /// `tool:` already means the AI CLI. The agent-tool filter is `used:`, and
  /// the two must not be confused for each other.
  it('keeps used: and tool: as separate filters', () => {
    const parsed = parse('tool:claude used:Edit');
    expect(parsed.tool).toBe('claude');
    expect(parsed.used).toBe('Edit');
    expect(buildConversationSearchRequest(parsed, 3)).toEqual({ query: '', tool: 'Edit' });
  });
});

describe('tag:', () => {
  const build = (raw: string) =>
    buildTranscriptSearchRequest(parseTranscriptSearchQuery(raw), PROJECTS, NOW, 2);

  // Canonicalised here, not passed raw: the backend matches the stored form
  // exactly, so an uncanonicalised token finds nothing and looks like an
  // empty history.
  it('canonicalises the token before it reaches the backend', () => {
    expect(build('tag:Auth Refactor rename')?.tag).toBe('auth');
    expect(build('tag:auth-refactor rename')?.tag).toBe('auth-refactor');
  });

  it('refuses the whole request rather than dropping an unusable tag', () => {
    expect(build('tag:--- rename')).toBeNull();
  });

  // The one filter that answers on its own: a tag is a property of the session
  // row, which neither the transcript nor the conversation index holds.
  it('asks for tagged sessions with no phrase at all', () => {
    expect(taggedSessionsRequest(parseTranscriptSearchQuery('tag:Auth Refactor'))).toBe('auth');
    expect(taggedSessionsRequest(parseTranscriptSearchQuery('rename'))).toBeNull();
    expect(taggedSessionsRequest(parseTranscriptSearchQuery('tag:---'))).toBeNull();
  });
});

describe('failedSessionsRequest', () => {
  const now = new Date('2026-06-22T00:00:00Z');

  it('asks for the last 7 days when failed:on, with no phrase needed', () => {
    const since = failedSessionsRequest(parseTranscriptSearchQuery('failed:on'), now);
    expect(since).toBe('2026-06-15T00:00:00.000Z');
  });

  it('asks for nothing when the flag is absent or off', () => {
    expect(failedSessionsRequest(parseTranscriptSearchQuery('rename'), now)).toBeNull();
    expect(failedSessionsRequest(parseTranscriptSearchQuery('failed:off'), now)).toBeNull();
  });
});

describe('branch:', () => {
  const build = (raw: string) =>
    buildTranscriptSearchRequest(parseTranscriptSearchQuery(raw), PROJECTS, NOW, 2);

  // Passed through unresolved, unlike `tag`: a branch name has no canonical
  // form — its case and punctuation are git's, so `Auth-Refactor` and
  // `auth-refactor` are different branches.
  it('passes the branch through exactly as typed', () => {
    expect(build('branch:Auth-Refactor rename')?.branch).toBe('Auth-Refactor');
    expect(build('branch:auth-refactor rename')?.branch).toBe('auth-refactor');
  });

  // The other filter that answers on its own: `git_branch` is a property of
  // the session row, which neither the transcript nor the conversation index
  // holds.
  it('asks for branched sessions with no phrase at all', () => {
    expect(branchedSessionsRequest(parseTranscriptSearchQuery('branch:auth-refactor'))).toBe(
      'auth-refactor',
    );
    expect(branchedSessionsRequest(parseTranscriptSearchQuery('rename'))).toBeNull();
  });
});

describe('searchQueryProblem', () => {
  const now = new Date('2026-06-20T12:00:00Z');
  const parse = parseTranscriptSearchQuery;

  it('is null for a query with nothing wrong with it', () => {
    expect(searchQueryProblem(parse('wal project:shibaterm since:7d'), PROJECTS, now)).toBeNull();
  });

  /// The three `null` returns in the request builders are correct, but they
  /// were indistinguishable from "no matches" at the UI — so a typo in a filter
  /// presented as an empty result set and read as "not in my history".
  it('names an unresolvable project', () => {
    expect(searchQueryProblem(parse('wal project:nope'), PROJECTS, now)).toContain('nope');
  });

  it('names an unparseable since, with the forms that do parse', () => {
    const problem = searchQueryProblem(parse('wal since:lastweek'), PROJECTS, now);
    expect(problem).toContain('lastweek');
    expect(problem).toContain('7d');
  });

  it('names an unrecognised role and its alternatives', () => {
    const problem = searchQueryProblem(parse('wal role:robot'), PROJECTS, now);
    expect(problem).toContain('robot');
    expect(problem).toContain('assistant');
  });

  /// An ambiguous prefix resolves to no single project, which is the same
  /// "search nothing" as a typo and needs the same explanation.
  it('names an ambiguous project prefix', () => {
    expect(searchQueryProblem(parse('wal project:shiba'), PROJECTS, now)).not.toBeNull();
  });

  it('names an unusable tag', () => {
    expect(searchQueryProblem(parse('wal tag:---'), PROJECTS, now)).toContain('---');
  });

  /// A phrase shorter than the index minimum is not a mistake — it is the state
  /// every query passes through while being typed.
  it('says nothing about a short phrase', () => {
    expect(searchQueryProblem(parse('ab'), PROJECTS, now)).toBeNull();
  });
});

describe('FILTER_HELP', () => {
  /// The palette renders this list; a key the parser accepts but the help omits
  /// is a filter nobody can discover, which is what the help exists to fix.
  it('covers every key the parser recognises', () => {
    for (const key of ALL_QUERY_KEYS) {
      expect(
        FILTER_HELP.some((entry) => entry.token.startsWith(`${key}:`)),
        `${key}: is parsed but not documented in FILTER_HELP`,
      ).toBe(true);
    }
  });

  it('documents nothing the parser would ignore', () => {
    for (const entry of FILTER_HELP) {
      const key = entry.token.slice(0, entry.token.indexOf(':'));
      expect(ALL_QUERY_KEYS, `${entry.token} is documented but not parsed`).toContain(key);
    }
  });
});

describe('operatorSuggestions', () => {
  it('offers every token whose key starts with the typed word', () => {
    expect(operatorSuggestions('pro').map((e) => e.token)).toEqual(['project:']);
  });

  it('matches several tokens on a shared prefix', () => {
    const tokens = operatorSuggestions('t').map((e) => e.token);
    expect(tokens).toContain('tool:');
    expect(tokens).toContain('tag:');
  });

  it('matches case-insensitively', () => {
    expect(operatorSuggestions('PRO').map((e) => e.token)).toEqual(['project:']);
  });

  it('offers nothing for an empty word', () => {
    expect(operatorSuggestions('')).toEqual([]);
  });

  it('offers nothing once a colon has been typed — that word is a value now', () => {
    expect(operatorSuggestions('project:shiba')).toEqual([]);
  });

  it('offers nothing for a word matching no operator', () => {
    expect(operatorSuggestions('zzz')).toEqual([]);
  });
});
