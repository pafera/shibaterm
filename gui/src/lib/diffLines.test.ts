import { describe, it, expect } from 'vitest';
import { diffLineKind } from './diffLines';

describe('diffLineKind', () => {
  // The reason this function exists. `+++`/`---` share a prefix with added and
  // removed lines, and they are the only place a file name appears in a patch —
  // painting them as content is the one mistake a diff viewer cannot make.
  it('reads file headers as metadata, not as added and removed lines', () => {
    expect(diffLineKind('+++ b/src/lib.rs')).toBe('meta');
    expect(diffLineKind('--- a/src/lib.rs')).toBe('meta');
  });

  it('reads content lines by their marker', () => {
    expect(diffLineKind('+    let x = 1;')).toBe('add');
    expect(diffLineKind('-    let x = 0;')).toBe('del');
    expect(diffLineKind('     unchanged')).toBe('context');
    expect(diffLineKind('')).toBe('context');
  });

  it('reads hunk headers', () => {
    expect(diffLineKind('@@ -1,4 +1,6 @@ fn main() {')).toBe('hunk');
  });

  it('reads the extended header lines git emits around each file', () => {
    for (const line of [
      'diff --git a/a.rs b/a.rs',
      'index 0123abc..4567def 100644',
      'new file mode 100644',
      'deleted file mode 100644',
      'rename from old.rs',
      'similarity index 92%',
      'Binary files a/logo.png and b/logo.png differ',
    ]) {
      expect(diffLineKind(line)).toBe('meta');
    }
  });

  // A line of source code that happens to start like a header is still content;
  // in a patch every content line carries its own leading marker, so this can
  // only be reached for context lines, where 'context' is the right answer.
  it('does not mistake source text for a header', () => {
    expect(diffLineKind('index_of(x)')).toBe('context');
  });
});
