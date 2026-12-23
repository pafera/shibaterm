/**
 * Filename the per-session response-ledger CSV is proposed under. Date comes
 * from the clock, not the data: the export is a snapshot of the whole ledger,
 * not a date range.
 */
export function ledgerCsvFilename(now: Date): string {
  const stamp = now.toISOString().slice(0, 10).replace(/-/g, '');
  return `shibaterm-response-ledger-${stamp}.csv`;
}
