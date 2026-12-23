import { describe, expect, it } from 'vitest';
import { formatWindowTitle, tildify } from './windowTitle';

describe('tildify', () => {
  it('leaves the path alone when there is no home directory to shorten against', () => {
    expect(tildify('/Users/x/code', '')).toBe('/Users/x/code');
  });

  it('collapses the home directory itself to a bare tilde', () => {
    expect(tildify('/Users/x', '/Users/x')).toBe('~');
  });

  it('collapses a path under the home directory', () => {
    expect(tildify('/Users/x/code/app', '/Users/x')).toBe('~/code/app');
  });

  // The separator is required, so a sibling directory whose name merely starts
  // with the home path is not rewritten into a nonsense `~` path.
  it('leaves a sibling whose name only shares the prefix alone', () => {
    expect(tildify('/Users/xavier/code', '/Users/x')).toBe('/Users/xavier/code');
  });

  it('leaves a path outside the home directory alone', () => {
    expect(tildify('/opt/src', '/Users/x')).toBe('/opt/src');
  });
});

describe('formatWindowTitle', () => {
  it('names the app and the empty state when no project is loaded', () => {
    expect(formatWindowTitle(null, '/Users/x')).toBe('ShibaTerm - No Project Loaded');
  });

  it('pairs the project name with its shortened path', () => {
    expect(
      formatWindowTitle({ name: 'shibaterm', path: '/Users/x/code/shibaterm' }, '/Users/x'),
    ).toBe('shibaterm (~/code/shibaterm)');
  });

  it('falls back to the full path when it is outside the home directory', () => {
    expect(formatWindowTitle({ name: 'vendor', path: '/opt/vendor' }, '/Users/x')).toBe(
      'vendor (/opt/vendor)',
    );
  });
});
