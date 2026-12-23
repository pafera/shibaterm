import { describe, it, expect } from 'vitest';
import { ledgerCsvFilename } from './promptStats';

describe('ledgerCsvFilename', () => {
  it('names the file by the export date and a .csv extension', () => {
    expect(ledgerCsvFilename(new Date('2026-07-20T10:00:00Z'))).toBe(
      'shibaterm-response-ledger-20260720.csv',
    );
  });
});
