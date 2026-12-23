import { expectTab, stopExpectingTab } from './ptyBuffers';
import type { TabId } from '../types';

/**
 * Run a backend call that spawns a PTY, keeping that PTY's output from its
 * first byte.
 *
 * Spawn paths invoke the backend before opening the tab (a failed spawn
 * mustn't leave a tab with no process), but `ptyBuffers` only retains bytes
 * for tabs this window holds — leaving a window where output was dropped and
 * the pane mounted onto a process that had already printed its prompt.
 *
 * @param tabId the tab the spawned PTY will belong to — a session id, or
 * `-terminalId` for a supporting shell
 * @param spawn the invoke to run; its rejection propagates unchanged
 */
export async function spawnPtyForTab<T>(tabId: TabId, spawn: () => Promise<T>): Promise<T> {
  expectTab(tabId);
  try {
    return await spawn();
  } catch (err) {
    // No tab is coming, so nothing would ever drain what the claim retained.
    stopExpectingTab(tabId);
    throw err;
  }
}
