import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useDomainStore } from '../stores/domain';
import { logRejection } from '../lib/diagnosticLog';
import { formatError } from '../lib/errors';
import {
  branchedSessionsRequest,
  buildConversationSearchRequest,
  buildTranscriptSearchRequest,
  failedSessionsRequest,
  parseTranscriptSearchQuery,
  searchQueryProblem,
  taggedSessionsRequest,
} from '../lib/transcriptSearchQuery';
import { TRANSCRIPT_SEARCH_MIN_QUERY_LEN } from '../lib/runtimeConstants';
import type {
  ConversationHit,
  ConversationSearchResult,
  SessionLabel,
  TranscriptSearchHit,
} from '../types';

/**
 * Wait this long after the last keystroke before searching — a transcript
 * hit costs a decompress per matching session, so it can't run per keystroke.
 */
const DEBOUNCE_MS = 200;

export interface HistorySearch {
  /** The phrase with its filter tokens removed — what a viewer should highlight. */
  phrase: string;
  transcriptHits: TranscriptSearchHit[];
  conversationHits: ConversationHit[];
  /**
   * Sessions carrying the query's `tag:`, newest first. Empty unless the
   * query has one — a tag is a property of the session row, so neither index
   * above can answer for it.
   */
  taggedSessions: SessionLabel[];
  /**
   * Sessions that crashed or ended non-zero in the last 7 days, newest
   * first — populated only by `failed:on`, same "answers on its own" shape
   * as `taggedSessions`.
   */
  failedSessions: SessionLabel[];
  /**
   * Sessions carrying the query's `branch:`, newest first. Same "answers on
   * its own" shape as `taggedSessions` — a git branch is a session-row
   * property, not something either index holds.
   */
  branchedSessions: SessionLabel[];
  /**
   * False when the conversation index could not be opened this run. Its own
   * flag, not an empty hit list — "nothing matched" and "can't search" lead
   * to different next steps.
   */
  conversationIndexAvailable: boolean;
  /** Why the query cannot be run, or `null`. See `searchQueryProblem`. */
  problem: string | null;
  /**
   * Why the search could not run at all, or `null`.
   *
   * Separate from `problem`, which is about the query, and from an empty hit
   * list, which is about the history: a locked database reported as "nothing
   * matched" tells the user the phrase is not in their history.
   */
  error: string | null;
  /** True between the last keystroke and the answers landing. */
  searching: boolean;
}

/**
 * The two history searches, on one query.
 *
 * Two round trips, deliberately: the transcript index and conversation index
 * read different tables and answer different questions ("this text was
 * printed" vs. "this was said or edited"), so one backend call would make
 * the cheaper wait on the more expensive.
 *
 * `limit` is the caller's — the palette shows a handful, a results view
 * shows everything that matched.
 */
export function useHistorySearch(query: string, enabled: boolean, limit: number): HistorySearch {
  const projects = useDomainStore((s) => s.projects);
  const [transcriptHits, setTranscriptHits] = useState<TranscriptSearchHit[]>([]);
  const [conversationHits, setConversationHits] = useState<ConversationHit[]>([]);
  const [conversationIndexAvailable, setConversationIndexAvailable] = useState(true);
  const [taggedSessions, setTaggedSessions] = useState<SessionLabel[]>([]);
  const [failedSessions, setFailedSessions] = useState<SessionLabel[]>([]);
  const [branchedSessions, setBranchedSessions] = useState<SessionLabel[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsed = useMemo(() => parseTranscriptSearchQuery(query), [query]);
  // `new Date()` inside the memo, not a parameter: `since:7d` resolves
  // against "now", and typing is the only thing that should recompute this.
  const problem = useMemo(
    () => (enabled ? searchQueryProblem(parsed, projects, new Date()) : null),
    [enabled, parsed, projects],
  );

  useEffect(() => {
    const request = enabled
      ? buildTranscriptSearchRequest(parsed, projects, new Date(), TRANSCRIPT_SEARCH_MIN_QUERY_LEN)
      : null;
    if (!request) {
      setTranscriptHits([]);
      // Below-minimum query mid-search (e.g. backspacing) leaves no request
      // in flight to flip this back — nothing else will.
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      invoke<TranscriptSearchHit[]>('search_transcripts', {
        query: request.query,
        limit,
        projectId: request.projectId,
        tool: request.tool,
        since: request.since,
        tag: request.tag,
        branch: request.branch,
        regex: request.regex,
        caseSensitive: request.caseSensitive,
      })
        .then((hits) => {
          if (!cancelled) {
            setTranscriptHits(hits);
            setError(null);
          }
        })
        .catch((err) => {
          // Cleared, not left standing — an unfinished `re:` pattern would
          // otherwise show the last pattern's hits under the current one.
          if (!cancelled) setTranscriptHits([]);
          if (!cancelled) setError(formatError(err));
          logRejection('search_transcripts')(err);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [enabled, parsed, projects, limit]);

  // Runs on a *structural* filter with no phrase at all.
  useEffect(() => {
    const request = enabled
      ? buildConversationSearchRequest(parsed, TRANSCRIPT_SEARCH_MIN_QUERY_LEN)
      : null;
    if (!request) {
      setConversationHits([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      invoke<ConversationSearchResult>('search_conversations', {
        query: request.query,
        role: request.role,
        file: request.file,
        tool: request.tool,
      })
        .then((result) => {
          if (cancelled) return;
          setConversationHits(result.hits);
          setConversationIndexAvailable(result.available);
          setError(null);
        })
        .catch((err) => {
          if (!cancelled) setConversationHits([]);
          if (!cancelled) setError(formatError(err));
          logRejection('search_conversations')(err);
        });
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [enabled, parsed]);

  // No debounce: this is one indexed read against the sessions table, not a
  // decompress per candidate, and `tag:` is usually finished being typed
  // before the phrase is.
  useEffect(() => {
    const tag = enabled ? taggedSessionsRequest(parsed) : null;
    if (tag === null) {
      setTaggedSessions([]);
      return;
    }
    let cancelled = false;
    invoke<SessionLabel[]>('list_sessions_by_tag', { tag, limit })
      .then((labels) => {
        if (!cancelled && Array.isArray(labels)) setTaggedSessions(labels);
      })
      .catch((err) => {
        if (!cancelled) setTaggedSessions([]);
        if (!cancelled) setError(formatError(err));
        logRejection('list_sessions_by_tag')(err);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, parsed, limit]);

  // No debounce, same reason as the tag effect: one indexed read against the
  // sessions table, and `failed:on` is a flag, not something mid-typed.
  useEffect(() => {
    const since = enabled ? failedSessionsRequest(parsed, new Date()) : null;
    if (since === null) {
      setFailedSessions([]);
      return;
    }
    let cancelled = false;
    invoke<SessionLabel[]>('list_failed_sessions', { since, limit })
      .then((labels) => {
        if (!cancelled && Array.isArray(labels)) setFailedSessions(labels);
      })
      .catch((err) => {
        if (!cancelled) setFailedSessions([]);
        if (!cancelled) setError(formatError(err));
        logRejection('list_failed_sessions')(err);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, parsed, limit]);

  // No debounce, same reasoning as the tag effect above: one indexed read
  // against the sessions table, not a decompress per candidate.
  useEffect(() => {
    const branch = enabled ? branchedSessionsRequest(parsed) : null;
    if (branch === null) {
      setBranchedSessions([]);
      return;
    }
    let cancelled = false;
    invoke<SessionLabel[]>('list_sessions_by_branch', { branch, limit })
      .then((labels) => {
        if (!cancelled && Array.isArray(labels)) setBranchedSessions(labels);
      })
      .catch((err) => {
        if (!cancelled) setBranchedSessions([]);
        if (!cancelled) setError(formatError(err));
        logRejection('list_sessions_by_branch')(err);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, parsed, limit]);

  return {
    phrase: parsed.text,
    transcriptHits,
    conversationHits,
    taggedSessions,
    failedSessions,
    branchedSessions,
    conversationIndexAvailable,
    problem,
    error,
    searching,
  };
}
