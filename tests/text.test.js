import { describe, it, expect } from 'vitest';
import { buildFont, transformText, arcTextLayout, fitFontSize, measureTracked, stackOffsets, numberTracks, clampTracking } from '../src/core/text.js';

/** Stand-in for a 2D context: every glyph is `factor` px wide per font px. */
function fakeCtx(factor = 0.5) {
  return {
    font: '',
    get fontSize() {
      return Number(/(\d+(?:\.\d+)?)px/.exec(this.font)?.[1] ?? 10);
    },
    measureText(text) {
      return { width: Array.from(text).length * this.fontSize * factor };
    },
  };
}

describe('buildFont', () => {
  it('composes a valid CSS font shorthand', () => {
    expect(buildFont(24, 700, false, 'Georgia, serif')).toBe('700 24px Georgia, serif');
    expect(buildFont(12, 400, true, 'Arial')).toBe('italic 400 12px Arial');
  });

  it('never emits a zero or negative size', () => {
    expect(buildFont(0, 400, false, 'Arial')).toBe('400 1px Arial');
    expect(buildFont(-8, 400, false, 'Arial')).toBe('400 1px Arial');
  });
});

describe('transformText', () => {
  it('uppercases only when asked', () => {
    expect(transformText('Blue Hour', true)).toBe('BLUE HOUR');
    expect(transformText('Blue Hour', false)).toBe('Blue Hour');
    expect(transformText(null, true)).toBe('');
  });
});

describe('arcTextLayout', () => {
  const widths = [10, 10, 10, 10];

  it('sums glyph widths and tracking into the total sweep', () => {
    const { totalWidth, totalAngle } = arcTextLayout(widths, { radius: 100, tracking: 2 });
    expect(totalWidth).toBe(40 + 6);
    expect(totalAngle).toBeCloseTo(46 / 100, 10);
  });

  it('centres the run on the top of the circle', () => {
    const { items } = arcTextLayout(widths, { radius: 100 });
    const mean = items.reduce((sum, item) => sum + item.angle, 0) / items.length;
    expect(mean).toBeCloseTo(-Math.PI / 2, 10);
  });

  it('keeps a single glyph upright at the top', () => {
    const { items } = arcTextLayout([10], { radius: 100 });
    expect(items[0].rotation).toBeCloseTo(0, 10);
    expect(items[0].x).toBeCloseTo(0, 10);
    expect(items[0].y).toBeCloseTo(-100, 10);
  });

  it('reads left to right along the top', () => {
    const { items } = arcTextLayout(widths, { radius: 100 });
    for (let i = 1; i < items.length; i += 1) expect(items[i].x).toBeGreaterThan(items[i - 1].x);
  });

  it('still reads left to right when flipped to the bottom', () => {
    const { items } = arcTextLayout(widths, { radius: 100, centerAngle: Math.PI / 2, flip: true });
    for (let i = 1; i < items.length; i += 1) expect(items[i].x).toBeGreaterThan(items[i - 1].x);
    for (const item of items) expect(item.y).toBeGreaterThan(0);
  });

  it('keeps flipped glyph tops pointing at the centre', () => {
    const { items } = arcTextLayout([10], { radius: 100, centerAngle: Math.PI / 2, flip: true });
    expect(items[0].rotation).toBeCloseTo(0, 10);
    expect(items[0].y).toBeCloseTo(100, 10);
  });

  it('places glyphs on the circle of the given radius', () => {
    const { items } = arcTextLayout(widths, { radius: 80 });
    for (const item of items) expect(Math.hypot(item.x, item.y)).toBeCloseTo(80, 8);
  });

  it('handles empty input', () => {
    const { items, totalAngle } = arcTextLayout([], { radius: 100 });
    expect(items).toEqual([]);
    expect(totalAngle).toBe(0);
  });
});

describe('fitFontSize', () => {
  const measure = (size) => size * 4;

  it('keeps the requested size when it already fits', () => {
    expect(fitFontSize(measure, 100, 20)).toBe(20);
  });

  it('shrinks to the largest size that fits', () => {
    expect(fitFontSize(measure, 40, 20)).toBeCloseTo(10, 4);
  });

  it('never goes below the floor', () => {
    expect(fitFontSize(measure, 1, 20, 3)).toBe(3);
  });

  it('is defensive about degenerate bounds', () => {
    expect(fitFontSize(measure, 0, 20, 2)).toBe(2);
    expect(fitFontSize(measure, 100, 0, 2)).toBe(2);
  });

  it('result always fits the budget', () => {
    for (const budget of [5, 17, 40, 99]) {
      const size = fitFontSize(measure, budget, 30, 1);
      expect(measure(size)).toBeLessThanOrEqual(budget + 1e-9);
    }
  });
});

describe('measureTracked', () => {
  it('matches plain measurement with no tracking', () => {
    const ctx = fakeCtx();
    ctx.font = '400 10px X';
    expect(measureTracked(ctx, 'abcd', 0)).toBe(20);
  });

  it('adds tracking between glyphs only', () => {
    const ctx = fakeCtx();
    ctx.font = '400 10px X';
    expect(measureTracked(ctx, 'abcd', 3)).toBe(20 + 9);
  });

  it('is zero for empty text', () => {
    expect(measureTracked(fakeCtx(), '', 5)).toBe(0);
  });
});

describe('stackOffsets', () => {
  it('centres a block on zero', () => {
    expect(stackOffsets(3, 10)).toEqual([-10, 0, 10]);
    expect(stackOffsets(1, 10)).toEqual([0]);
  });

  it('supports top anchoring', () => {
    expect(stackOffsets(3, 10, 'top')).toEqual([0, 10, 20]);
  });
});

describe('numberTracks', () => {
  it('passes lines through untouched when numbering is off', () => {
    expect(numberTracks(['a', 'b'], { numbered: false })).toEqual(['a', 'b']);
  });

  it('prefixes with a side letter and index', () => {
    expect(numberTracks(['a', 'b'], { numbered: true, prefix: 'A' })).toEqual(['A1. a', 'A2. b']);
  });

  it('zero-pads once there are more than nine tracks', () => {
    const lines = Array.from({ length: 10 }, (_, i) => `t${i}`);
    const out = numberTracks(lines, { numbered: true, prefix: 'B' });
    expect(out[0]).toBe('B01. t0');
    expect(out[9]).toBe('B10. t9');
  });
});

describe('clampTracking', () => {
  it('bounds the range', () => {
    expect(clampTracking(5)).toBe(1);
    expect(clampTracking(-5)).toBe(-0.2);
    expect(clampTracking('abc')).toBe(0);
  });
});
