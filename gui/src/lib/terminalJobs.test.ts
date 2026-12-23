import { describe, it, expect, vi, beforeEach } from 'vitest';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import { busyTerminalJobs, jobsLabel } from './terminalJobs';

describe('busyTerminalJobs', () => {
  beforeEach(() => invokeMock.mockReset());

  it('skips the round trip for no terminals', async () => {
    expect(await busyTerminalJobs([])).toEqual([]);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  // A nested interactive shell is a prompt, not work worth a dialog.
  it('drops a bare shell', async () => {
    invokeMock.mockResolvedValue([
      { terminal_id: 1, command: 'bash' },
      { terminal_id: 2, command: 'vim notes.md' },
    ]);
    expect(await busyTerminalJobs([1, 2])).toEqual([{ terminal_id: 2, command: 'vim notes.md' }]);
    expect(invokeMock).toHaveBeenCalledWith('get_terminal_foreground_jobs', {
      terminalIds: [1, 2],
    });
  });
});

describe('jobsLabel', () => {
  it('names one job and counts several', () => {
    expect(jobsLabel([{ terminal_id: 1, command: 'npm test' }])).toBe('npm test');
    expect(
      jobsLabel([
        { terminal_id: 1, command: 'a' },
        { terminal_id: 2, command: 'b' },
      ]),
    ).toBe('2 running commands');
  });

  it('cuts a long command', () => {
    const label = jobsLabel([{ terminal_id: 1, command: 'x'.repeat(200) }]);
    expect(label).toHaveLength(60);
    expect(label.endsWith('…')).toBe(true);
  });
});
