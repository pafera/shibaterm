// Hand-rolled fuzzy subsequence scorer (candidate set is <100 items; not worth
// a dependency). Returns null on no-match, else a non-negative score, higher
// better. Empty query → 0 (passes everything, preserves input order).
//
// Score components (additive):
//   - Each matched character: +1 base
//   - Consecutive match: +5 (clusters of contiguous matches > scattered ones)
//   - Word boundary match: +8 (after `/` `-` `_` ` ` `.` or before camelCase)
//   - Prefix match (first char of candidate): +12 (extra "starts with")
//   - Full-substring contains: +25 (exact contiguous run is the strongest signal)
//   - Penalty: −0.5 per skipped char (favor tighter matches across same length)
//
// Keywords are scored independently against the query; highest wins (treated
// as alternative names for the same item).

const BOUNDARY_CHARS = new Set(['/', '-', '_', ' ', '.', '\\', ':']);

function isBoundary(prev: string | undefined, cur: string): boolean {
  if (prev === undefined) return true; // start of string
  if (BOUNDARY_CHARS.has(prev)) return true;
  // camelCase boundary: lowercase → uppercase
  if (prev === prev.toLowerCase() && cur === cur.toUpperCase() && cur !== cur.toLowerCase()) {
    return true;
  }
  return false;
}

// Returns null when query can't be matched as a subsequence of candidate.
function scoreOne(query: string, candidate: string): number | null {
  if (query.length === 0) return 0;
  if (query.length > candidate.length) return null;

  const q = query.toLowerCase();
  const c = candidate.toLowerCase();

  // Substring bonus, checked once before the walk so a tight contiguous match
  // dominates. Gated by start position: a mid-word substring scores less than
  // one starting at a word boundary — otherwise a buried run would beat a
  // same-length boundary-aware match, wrong for palette users searching by initials.
  let bonus = 0;
  const substringIndex = c.indexOf(q);
  if (substringIndex !== -1) {
    const prevChar = substringIndex > 0 ? candidate[substringIndex - 1] : undefined;
    const atBoundary = isBoundary(prevChar, candidate[substringIndex]);
    bonus += atBoundary ? 25 : 10;
    if (substringIndex === 0) bonus += 12;
  }

  let score = bonus;
  let qi = 0;
  let lastMatchIndex = -2;
  let skipped = 0;

  for (let ci = 0; ci < c.length && qi < q.length; ci++) {
    if (c[ci] === q[qi]) {
      score += 1;
      if (ci === lastMatchIndex + 1) score += 5;
      if (isBoundary(ci > 0 ? candidate[ci - 1] : undefined, candidate[ci])) {
        score += 8;
      }
      if (ci === 0 && qi === 0) score += 12;
      lastMatchIndex = ci;
      qi += 1;
    } else if (lastMatchIndex >= 0) {
      // Only count gaps after the first match — leading skips don't penalize.
      skipped += 1;
    }
  }

  if (qi < q.length) return null;
  return Math.max(0, score - skipped * 0.5);
}

export function fuzzyScore(query: string, candidate: string, keywords?: string[]): number | null {
  if (query.length === 0) return 0;
  let best = scoreOne(query, candidate);
  if (keywords) {
    for (const kw of keywords) {
      const s = scoreOne(query, kw);
      if (s !== null && (best === null || s > best)) best = s;
    }
  }
  return best;
}
