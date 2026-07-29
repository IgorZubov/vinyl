import { describe, it, expect } from 'vitest';
import { clamp, lerp, mulberry32, hashString, chordHalfWidth, getPath, setPath, deepMerge, deepClone, splitLines, pick } from '../src/core/util.js';

describe('clamp', () => {
  it('bounds values', () => {
    expect(clamp(5, 0, 1)).toBe(1);
    expect(clamp(-5, 0, 1)).toBe(0);
    expect(clamp(0.5, 0, 1)).toBe(0.5);
  });

  it('falls back to min for NaN', () => {
    expect(clamp(Number.NaN, 3, 9)).toBe(3);
  });
});

describe('lerp', () => {
  it('interpolates linearly', () => {
    expect(lerp(0, 10, 0.25)).toBe(2.5);
    expect(lerp(-4, 4, 0.5)).toBe(0);
  });
});

describe('mulberry32', () => {
  it('is deterministic for the same seed', () => {
    const a = mulberry32(1234);
    const b = mulberry32(1234);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it('produces values inside [0, 1)', () => {
    const rng = mulberry32(99);
    for (let i = 0; i < 500; i += 1) {
      const v = rng();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('differs between seeds', () => {
    expect(mulberry32(1)()).not.toBe(mulberry32(2)());
  });
});

describe('hashString', () => {
  it('is stable and unsigned', () => {
    expect(hashString('vinyl')).toBe(hashString('vinyl'));
    expect(hashString('vinyl')).toBeGreaterThanOrEqual(0);
    expect(hashString('a')).not.toBe(hashString('b'));
  });
});

describe('chordHalfWidth', () => {
  it('is 1 at the centre and 0 at the poles', () => {
    expect(chordHalfWidth(0)).toBe(1);
    expect(chordHalfWidth(1)).toBe(0);
    expect(chordHalfWidth(-1)).toBe(0);
  });

  it('clamps beyond the circle instead of returning NaN', () => {
    expect(chordHalfWidth(2)).toBe(0);
  });

  it('matches the circle equation', () => {
    expect(chordHalfWidth(0.6)).toBeCloseTo(0.8, 10);
  });
});

describe('getPath / setPath', () => {
  it('reads nested values', () => {
    expect(getPath({ a: { b: { c: 7 } } }, 'a.b.c')).toBe(7);
  });

  it('returns undefined for missing branches instead of throwing', () => {
    expect(getPath({ a: 1 }, 'a.b.c')).toBeUndefined();
    expect(getPath({}, 'x.y')).toBeUndefined();
  });

  it('creates intermediate objects when writing', () => {
    const target = {};
    setPath(target, 'text.title.size', 0.2);
    expect(target).toEqual({ text: { title: { size: 0.2 } } });
  });

  it('overwrites non-objects on the way down', () => {
    const target = { text: 'oops' };
    setPath(target, 'text.title', 'ok');
    expect(target.text.title).toBe('ok');
  });
});

describe('deepMerge', () => {
  it('merges nested objects without mutating the base', () => {
    const base = { a: { b: 1, c: 2 }, d: 3 };
    const out = deepMerge(base, { a: { c: 9 } });
    expect(out).toEqual({ a: { b: 1, c: 9 }, d: 3 });
    expect(base.a.c).toBe(2);
  });

  it('replaces arrays rather than merging them', () => {
    expect(deepMerge({ list: [1, 2, 3] }, { list: [9] }).list).toEqual([9]);
  });

  it('ignores undefined patch values', () => {
    expect(deepMerge({ a: 1 }, { a: undefined })).toEqual({ a: 1 });
  });

  it('deep-clones nested patch objects', () => {
    const patch = { a: { b: 1 } };
    const out = deepMerge({}, patch);
    out.a.b = 2;
    expect(patch.a.b).toBe(1);
  });
});

describe('deepClone', () => {
  it('copies nested structures by value', () => {
    const source = { a: { b: { c: 1 } }, list: [{ d: 2 }] };
    const copy = deepClone(source);
    expect(copy).toEqual(source);
    copy.a.b.c = 99;
    copy.list[0].d = 99;
    expect(source.a.b.c).toBe(1);
    expect(source.list[0].d).toBe(2);
  });

  it('shares nothing with the original — unlike deepMerge(x, {})', () => {
    const source = { a: { b: 1 } };
    expect(deepClone(source).a).not.toBe(source.a);
    expect(deepMerge(source, {}).a).toBe(source.a); // documents why deepClone exists
  });

  it('passes primitives through', () => {
    expect(deepClone(5)).toBe(5);
    expect(deepClone('x')).toBe('x');
    expect(deepClone(null)).toBe(null);
  });
});

describe('splitLines', () => {
  it('trims, drops blanks and honours the limit', () => {
    expect(splitLines('  one \n\n two \r\nthree')).toEqual(['one', 'two', 'three']);
    expect(splitLines('a\nb\nc', 2)).toEqual(['a', 'b']);
  });

  it('handles nullish input', () => {
    expect(splitLines(null)).toEqual([]);
  });
});

describe('pick', () => {
  it('never goes out of bounds even at rng() === 1', () => {
    const list = ['a', 'b', 'c'];
    expect(pick(() => 0, list)).toBe('a');
    expect(pick(() => 0.999999, list)).toBe('c');
    expect(pick(() => 1, list)).toBe('c');
  });
});
