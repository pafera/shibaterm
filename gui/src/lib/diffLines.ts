/**
 * Classify one line of a unified diff, for colouring. Order matters: `+++
 * b/file` and `--- a/file` start with the same char as an added/removed line,
 * so a naive `startsWith('+')` would paint the file-header lines green/red —
 * exactly where the file name appears.
 */
export type DiffLineKind = 'add' | 'del' | 'hunk' | 'meta' | 'context';

export function diffLineKind(line: string): DiffLineKind {
  if (line.startsWith('+++') || line.startsWith('---')) return 'meta';
  if (line.startsWith('@@')) return 'hunk';
  if (line.startsWith('+')) return 'add';
  if (line.startsWith('-')) return 'del';
  if (
    line.startsWith('diff --git') ||
    line.startsWith('index ') ||
    line.startsWith('new file') ||
    line.startsWith('deleted file') ||
    line.startsWith('rename ') ||
    line.startsWith('similarity index') ||
    line.startsWith('Binary files')
  ) {
    return 'meta';
  }
  return 'context';
}
