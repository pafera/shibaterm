// Shell names = terminal idle at a prompt, not worth flagging. Shared by TabBar and Sidebar
// so both agree on which process names count as "just a shell".
export const SHELL_PROCESSES = new Set(['bash', 'zsh', 'fish', 'sh', 'dash']);

/** True when `process` is a foreground command worth surfacing as "something is running". */
export function isInterestingProcess(process: string | null | undefined): boolean {
  return process != null && !SHELL_PROCESSES.has(process);
}
