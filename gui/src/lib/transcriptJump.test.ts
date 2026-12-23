import { describe, it, expect, vi, beforeEach } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { copyResumeCommandFor, transcriptJumpTarget } from './transcriptJump';
import { copyToClipboard } from './clipboard';
import type { TranscriptSearchHit, TranscriptSnippet } from '../types';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('./clipboard', () => ({ copyToClipboard: vi.fn() }));

const mockedInvoke = vi.mocked(invoke);
const mockedCopy = vi.mocked(copyToClipboard);

const hit = (over: Partial<TranscriptSearchHit> = {}): TranscriptSearchHit => ({
  session_id: 42,
  project_id: 1,
  project_name: 'shibaterm',
  tool: 'claude-code',
  title: 'fix the reaper',
  started_at: '2026-01-01T00:00:00Z',
  match_count: 2,
  snippets: [],
  ...over,
});

const snippet = (line: number): TranscriptSnippet => ({ line, text: 'matched text' });

beforeEach(() => {
  vi.clearAllMocks();
});

describe('transcript jump target', () => {
  it('carries the session, the phrase, and the snippet’s 1-based line ordinal', () => {
    expect(transcriptJumpTarget(hit(), snippet(37), 'wal pragma')).toEqual({
      sessionId: 42,
      query: 'wal pragma',
      line: 37,
    });
  });

  // The line ordinal IS the identity: the transcript has no message id, so
  // this is the whole of what a viewer is pointed at.
  it('uses the snippet line verbatim as the identity', () => {
    expect(transcriptJumpTarget(hit(), snippet(1), '').line).toBe(1);
  });
});

describe('copy resume command for a hit', () => {
  it('copies the command the backend built for that session', async () => {
    mockedInvoke.mockResolvedValueOnce('claude --resume abc123');
    await copyResumeCommandFor(42);
    expect(mockedInvoke).toHaveBeenCalledWith('get_session_resume_command', { sessionId: 42 });
    expect(mockedCopy).toHaveBeenCalledWith('claude --resume abc123');
  });

  it('propagates a backend failure rather than copying nothing', async () => {
    mockedInvoke.mockRejectedValueOnce(new Error('no such session'));
    await expect(copyResumeCommandFor(7)).rejects.toThrow('no such session');
    expect(mockedCopy).not.toHaveBeenCalled();
  });
});
