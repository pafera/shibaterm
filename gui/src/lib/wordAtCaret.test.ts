import { describe, it, expect } from 'vitest';
import { wordAtCaret } from './wordAtCaret';

describe('wordAtCaret', () => {
  it('finds the word the caret sits inside', () => {
    expect(wordAtCaret('fix the pro', 11)).toEqual({ word: 'pro', start: 8, end: 11 });
  });

  it('finds the word the caret sits in the middle of', () => {
    expect(wordAtCaret('project:shiba rename', 5)).toEqual({
      word: 'project:shiba',
      start: 0,
      end: 13,
    });
  });

  it('is empty between two spaces', () => {
    expect(wordAtCaret('fix  bug', 4)).toEqual({ word: '', start: 4, end: 4 });
  });

  it('is empty past a trailing space', () => {
    expect(wordAtCaret('fix bug ', 8)).toEqual({ word: '', start: 8, end: 8 });
  });

  it('clamps a caret outside the string', () => {
    expect(wordAtCaret('fix', 99)).toEqual({ word: 'fix', start: 0, end: 3 });
    expect(wordAtCaret('fix', -5)).toEqual({ word: 'fix', start: 0, end: 3 });
  });

  it('is empty for an empty string', () => {
    expect(wordAtCaret('', 0)).toEqual({ word: '', start: 0, end: 0 });
  });
});
