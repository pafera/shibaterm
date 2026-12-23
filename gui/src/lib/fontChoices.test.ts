import { describe, it, expect } from 'vitest';
import { familyStack, fontChoices } from './fontChoices';

const values = (installed: string[] | null, current: string) =>
  fontChoices(installed, current).map((c) => c.value);

describe('fontChoices', () => {
  it('offers the default and each installed family, as quoted stacks', () => {
    expect(fontChoices(['Adwaita Mono', 'Liberation Mono'], 'monospace')).toEqual([
      { value: 'monospace', label: 'monospace' },
      { value: '"Adwaita Mono", monospace', label: 'Adwaita Mono' },
      { value: '"Liberation Mono", monospace', label: 'Liberation Mono' },
    ]);
  });

  it('puts a value that is none of the choices first so the select shows it', () => {
    // A preset from before installed families were listed, now not installed.
    expect(values(['Liberation Mono'], 'JetBrains Mono')).toEqual([
      'JetBrains Mono',
      'monospace',
      '"Liberation Mono", monospace',
    ]);
  });

  it('keeps a bare installed name selected rather than listing it twice', () => {
    expect(values(['Liberation Mono'], 'Liberation Mono')).toEqual([
      'monospace',
      'Liberation Mono',
    ]);
  });

  it('falls back to bare preset names while the installed families are unknown', () => {
    expect(values(null, 'monospace')).toContain('JetBrains Mono');
  });
});

describe('familyStack', () => {
  it('escapes what would end the quoted name', () => {
    expect(familyStack('A "B" \\ C')).toBe('"A \\"B\\" \\\\ C", monospace');
  });
});
