/** One entry in the font picker: the stored CSS stack and the name shown. */
export interface FontChoice {
  value: string;
  label: string;
}

/** The engine's own monospace font, which is always installed. */
const DEFAULT_FAMILY = 'monospace';

/**
 * Shown only when the installed families are unknown (the listing failed or
 * has not arrived). Any of them may be missing, in which case choosing it
 * changes nothing on screen.
 */
const FALLBACK_FAMILIES = ['JetBrains Mono', 'Fira Code', 'Cascadia Code', 'Menlo', 'SF Mono'];

/**
 * The CSS stack stored for an installed family: quoted, since a family name
 * may contain characters an unquoted name cannot, and backed by the default
 * so a font uninstalled later degrades to monospace rather than a serif.
 */
export function familyStack(family: string): string {
  return `"${family.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}", ${DEFAULT_FAMILY}`;
}

/**
 * The font picker's entries: the default, then each installed family, with
 * the value in effect first when it is none of those so the select still
 * shows it. `installed` is `null` while unknown.
 */
export function fontChoices(installed: readonly string[] | null, current: string): FontChoice[] {
  const families = (installed ?? FALLBACK_FAMILIES).filter((f) => f !== DEFAULT_FAMILY);
  const choices: FontChoice[] = [
    { value: DEFAULT_FAMILY, label: DEFAULT_FAMILY },
    ...families.map((family) => ({
      // A config written before installed families were listed stores the
      // bare name; matching it keeps that row selected instead of doubling it.
      value: installed === null || current === family ? family : familyStack(family),
      label: family,
    })),
  ];
  return choices.some((c) => c.value === current)
    ? choices
    : [{ value: current, label: current }, ...choices];
}
