import { describe, it, expect } from 'vitest';
import { parentDirLabel } from './paths';

describe('parentDirLabel', () => {
  it('tildifies the macOS home directory', () => {
    expect(parentDirLabel('/Users/alice/work/myapp')).toBe('~/work');
  });

  it('tildifies linux home directories', () => {
    expect(parentDirLabel('/home/alice/projects/myapp')).toBe('~/projects');
  });

  it('leaves non-home paths alone', () => {
    expect(parentDirLabel('/opt/services/api')).toBe('/opt/services');
  });

  it('returns ~ when the project lives directly in the home dir', () => {
    expect(parentDirLabel('/Users/alice/myapp')).toBe('~');
  });

  it('normalises windows-style separators', () => {
    expect(parentDirLabel('C:\\Users\\alice\\work\\myapp')).toBe('/C:/Users/alice/work');
  });
});
