import { describe, it, expect } from 'vitest';
import { shallowEqualRecord, syncListInPlace } from './listSync';

describe('shallowEqualRecord', () => {
  it('compares own fields, not identity', () => {
    expect(shallowEqualRecord({ id: 1, title: 'a' }, { id: 1, title: 'a' })).toBe(true);
    expect(shallowEqualRecord({ id: 1, title: 'a' }, { id: 1, title: 'b' })).toBe(false);
  });

  it('treats null and undefined fields as distinct', () => {
    expect(shallowEqualRecord({ ended_at: null }, { ended_at: undefined })).toBe(false);
  });

  // A field present on one side only must not read as equal — this is the
  // guard that makes the generic key walk safe as backend rows gain columns.
  it('rejects objects with different field counts', () => {
    expect(shallowEqualRecord({ id: 1 }, { id: 1, exit_code: 0 })).toBe(false);
    expect(shallowEqualRecord({ id: 1, exit_code: 0 }, { id: 1 })).toBe(false);
  });
});

describe('syncListInPlace', () => {
  it('leaves every element untouched when nothing changed', () => {
    const a = { id: 1, status: 'active' };
    const b = { id: 2, status: 'waiting' };
    const draft = [a, b];
    syncListInPlace(draft, [
      { id: 1, status: 'active' },
      { id: 2, status: 'waiting' },
    ]);
    // Identity preserved is the whole point: it is what stops downstream
    // `useMemo` blocks re-running on a scan that found no news.
    expect(draft[0]).toBe(a);
    expect(draft[1]).toBe(b);
  });

  it('replaces only the elements that differ', () => {
    const a = { id: 1, status: 'active' };
    const b = { id: 2, status: 'active' };
    const draft = [a, b];
    const nextB = { id: 2, status: 'ended' };
    syncListInPlace(draft, [{ id: 1, status: 'active' }, nextB]);
    expect(draft[0]).toBe(a);
    expect(draft[1]).toBe(nextB);
  });

  it('appends new elements and drops removed ones', () => {
    const draft = [{ id: 1 }, { id: 2 }, { id: 3 }];
    syncListInPlace(draft, [{ id: 1 }, { id: 9 }]);
    expect(draft).toEqual([{ id: 1 }, { id: 9 }]);
  });

  it('empties the list when the scan returns nothing', () => {
    const draft = [{ id: 1 }, { id: 2 }];
    syncListInPlace(draft, []);
    expect(draft).toEqual([]);
  });

  it('applies a reorder', () => {
    const draft = [{ id: 1 }, { id: 2 }];
    syncListInPlace(draft, [{ id: 2 }, { id: 1 }]);
    expect(draft).toEqual([{ id: 2 }, { id: 1 }]);
  });
});
