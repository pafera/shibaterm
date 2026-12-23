import { invoke } from '@tauri-apps/api/core';
import type { TerminalForegroundJob } from '../types';
import { logRejection } from './diagnosticLog';
import { isInterestingProcess } from './processes';

/** Longest command shown in a confirmation before it is cut. */
const MAX_COMMAND_CHARS = 60;

/**
 * Which of `terminalIds` are running a foreground job now, asked fresh: the
 * store's label can be a monitor tick old. A failed query reads as "none",
 * so a broken probe cannot make a terminal unclosable.
 */
export async function busyTerminalJobs(
  terminalIds: readonly number[],
): Promise<TerminalForegroundJob[]> {
  if (terminalIds.length === 0) return [];
  try {
    const jobs = await invoke<TerminalForegroundJob[]>('get_terminal_foreground_jobs', {
      terminalIds,
    });
    return jobs.filter((j) => isInterestingProcess(j.command));
  } catch (err) {
    logRejection('get_terminal_foreground_jobs')(err);
    return [];
  }
}

/** `npm test` for one job, `3 running commands` for several. */
export function jobsLabel(jobs: readonly TerminalForegroundJob[]): string {
  if (jobs.length !== 1) return `${jobs.length} running commands`;
  const cmd = jobs[0].command;
  return cmd.length > MAX_COMMAND_CHARS ? `${cmd.slice(0, MAX_COMMAND_CHARS - 1)}…` : cmd;
}
