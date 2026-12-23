/** The whitespace-delimited token the caret currently sits inside. */
export interface CaretWord {
  word: string;
  /** Index into `text` where `word` starts. */
  start: number;
  /** Index into `text` just past `word`'s end. */
  end: number;
}

/**
 * The word surrounding `caret` in a space-delimited query string — the unit
 * operator autocomplete matches against. Whitespace itself (a caret sitting
 * between two spaces, or past the end of a trailing space) has no word:
 * `word` comes back empty and `start === end === caret`.
 */
export function wordAtCaret(text: string, caret: number): CaretWord {
  const pos = Math.max(0, Math.min(caret, text.length));
  let start = pos;
  while (start > 0 && !/\s/.test(text[start - 1])) start--;
  let end = pos;
  while (end < text.length && !/\s/.test(text[end])) end++;
  return { word: text.slice(start, end), start, end };
}
