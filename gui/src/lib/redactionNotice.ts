import type { RedactionReport } from '../types';

/**
 * What to tell someone before their transcript leaves the machine. `null`
 * when there's nothing to say — a prompt on every export gets dismissed
 * without reading, taking the genuinely-risky export down with it.
 *
 * Pure and in `lib`, not the viewer, for the reason `sidebarData.ts` gives:
 * this wording is a product decision and should be assertable without
 * rendering a modal.
 */
export function redactionWarning(report: RedactionReport): string | null {
  if (report.redacted === 0 && report.suspected === 0) return null;

  const parts: string[] = [];
  if (report.redacted > 0) {
    parts.push(
      `${report.redacted} value${report.redacted === 1 ? '' : 's'} matching a known ` +
        `credential shape will be replaced with [redacted].`,
    );
  }
  // Actionable number, phrased as an instruction: redacted is work already
  // done; suspected is still in the file about to be sent.
  if (report.suspected > 0) {
    parts.push(
      `${report.suspected} other value${report.suspected === 1 ? '' : 's'} look like ` +
        `credentials but matched no rule, so they will be exported as-is. Read the file ` +
        `before sharing it.`,
    );
  }
  return `${parts.join('\n\n')}\n\nExport anyway?`;
}
