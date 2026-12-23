import { invoke } from '@tauri-apps/api/core';
import { useDomainStore } from '../stores/domain';
import { SupportingTerminal } from '../types';
import { notifyError } from './notifications';
import { spawnPtyForTab } from './ptySpawn';

/**
 * Sessions whose shells are re-spawned at once by
 * {@link resumeSessionsInOrder}. Each resume is an IPC round trip plus a
 * process spawn, and on a cold boot serialising them was the dominant
 * time-to-usable cost. Small, not unbounded — past a handful the machine is
 * the bottleneck.
 */
export const RESTORE_CONCURRENCY = 4;

/**
 * Re-spawn each supporting terminal's shell PTY, returning the terminal ids
 * whose PTY actually came back.
 *
 * Sequential within one session: the shells of a single session are few, and
 * their saved order is the order their tabs must appear in. One terminal
 * failing is reported and does not abort the rest.
 */
async function spawnSupportingTerminals(
  sessionId: number,
  terminals: SupportingTerminal[],
): Promise<number[]> {
  const resumed: number[] = [];
  for (const t of terminals) {
    try {
      await spawnPtyForTab(-t.id, () =>
        invoke('resume_supporting_terminal', { terminalId: t.id, sessionId }),
      );
      resumed.push(t.id);
    } catch (err) {
      notifyError('Failed to restore terminal', err);
    }
  }
  return resumed;
}

/**
 * Re-spawn each supporting terminal's shell PTY and open its tab.
 *
 * A tab opens only once its PTY actually resumed — a failed resume must not
 * leave a terminal tab with no process behind it. Used by paths that bring
 * one session's shells back alone: `useLazyRestoreResume` and
 * `resumeDormantSession`. Startup restore uses {@link resumeSessionsInOrder}
 * instead, which overlaps the spawns.
 */
export async function resumeTerminalTabs(
  sessionId: number,
  terminals: SupportingTerminal[],
): Promise<void> {
  for (const id of await spawnSupportingTerminals(sessionId, terminals)) {
    useDomainStore.getState().openTab(-id);
  }
}

/**
 * Restore the shells of several sessions at once, opening their tabs in the
 * order `sessions` gives.
 *
 * Split in two: spawning (IPC + process launch, the expensive part) runs
 * {@link RESTORE_CONCURRENCY}-wide, while opening tabs (a free store write)
 * is serialised afterward in the caller's order — that order is the saved tab
 * layout, and letting spawns commit as they finish would reshuffle the strip
 * differently on every launch.
 */
export async function resumeSessionsInOrder(
  sessions: number[],
  terminalsFor: (sessionId: number) => SupportingTerminal[],
): Promise<void> {
  const resumed = new Array<number[]>(sessions.length);
  let next = 0;
  const worker = async () => {
    while (next < sessions.length) {
      const index = next++;
      resumed[index] = await spawnSupportingTerminals(
        sessions[index],
        terminalsFor(sessions[index]),
      );
    }
  };
  await Promise.all(Array.from({ length: Math.min(RESTORE_CONCURRENCY, sessions.length) }, worker));

  const domain = useDomainStore.getState();
  for (const ids of resumed) {
    for (const id of ids) domain.openTab(-id);
  }
}
