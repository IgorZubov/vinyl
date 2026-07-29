import { describe, it, expect } from 'vitest';
import { normalizePaint, gradientEndpoints, hexToRgb, rgbToHex, luminance, mixHex, withAlpha } from '../src/core/color.js';

describe('normalizePaint', () => {
  it('defaults to solid white', () => {
    expect(normalizePaint(undefined)).toEqual({
      mode: 'solid', color: '#ffffff', from: '#ffffff', to: '#888888', angle: 0,
    });
  });

  it('keeps a gradient and clamps the angle', () => {
    const paint = normalizePaint({ mode: 'gradient', from: '#000', to: '#fff', angle: 900 });
    expect(paint.mode).toBe('gradient');
    expect(paint.angle).toBe(360);
  });

  it('coerces unknown modes back to solid', () => {
    expect(normalizePaint({ mode: 'radial' }).mode).toBe('solid');
  });
});

describe('gradientEndpoints', () => {
  const box = { x: 0, y: 0, w: 100, h: 100 };

  it('runs left to right at 0°', () => {
    const { x0, y0, x1, y1 } = gradientEndpoints(box, 0);
    expect(x0).toBeCloseTo(0, 6);
    expect(x1).toBeCloseTo(100, 6);
    expect(y0).toBeCloseTo(50, 6);
    expect(y1).toBeCloseTo(50, 6);
  });

  it('runs top to bottom at 90°', () => {
    const { x0, y0, x1, y1 } = gradientEndpoints(box, 90);
    expect(y0).toBeCloseTo(0, 6);
    expect(y1).toBeCloseTo(100, 6);
    expect(x0).toBeCloseTo(50, 6);
    expect(x1).toBeCloseTo(50, 6);
  });

  it('stays centred on the box', () => {
    const offset = { x: 40, y: 10, w: 20, h: 60 };
    const { x0, x1, y0, y1 } = gradientEndpoints(offset, 37);
    expect((x0 + x1) / 2).toBeCloseTo(50, 6);
    expect((y0 + y1) / 2).toBeCloseTo(40, 6);
  });

  it('is symmetric under a 180° flip', () => {
    const a = gradientEndpoints(box, 30);
    const b = gradientEndpoints(box, 210);
    expect(a.x0).toBeCloseTo(b.x1, 6);
    expect(a.y0).toBeCloseTo(b.y1, 6);
  });

  it('covers a diagonal box at 45°', () => {
    const { x0, y0, x1, y1 } = gradientEndpoints(box, 45);
    const length = Math.hypot(x1 - x0, y1 - y0);
    expect(length).toBeCloseTo(100 * Math.SQRT2, 6);
  });
});

describe('hexToRgb / rgbToHex', () => {
  it('parses 6- and 3-digit hex', () => {
    expect(hexToRgb('#ff8000')).toEqual({ r: 255, g: 128, b: 0 });
    expect(hexToRgb('#f80')).toEqual({ r: 255, g: 136, b: 0 });
    expect(hexToRgb('1e2d3c')).toEqual({ r: 30, g: 45, b: 60 });
  });

  it('returns black for garbage instead of NaN', () => {
    expect(hexToRgb('nope')).toEqual({ r: 0, g: 0, b: 0 });
    expect(hexToRgb(null)).toEqual({ r: 0, g: 0, b: 0 });
  });

  it('round-trips', () => {
    expect(rgbToHex(255, 128, 0)).toBe('#ff8000');
    const { r, g, b } = hexToRgb(rgbToHex(12, 34, 56));
    expect([r, g, b]).toEqual([12, 34, 56]);
  });

  it('clamps out-of-range channels', () => {
    expect(rgbToHex(-20, 300, 128)).toBe('#00ff80');
  });
});

describe('luminance', () => {
  it('is 0 for black and 1 for white', () => {
    expect(luminance('#000000')).toBeCloseTo(0, 6);
    expect(luminance('#ffffff')).toBeCloseTo(1, 6);
  });

  it('ranks green above blue', () => {
    expect(luminance('#00ff00')).toBeGreaterThan(luminance('#0000ff'));
  });
});

describe('mixHex', () => {
  it('returns the endpoints at t = 0 and t = 1', () => {
    expect(mixHex('#000000', '#ffffff', 0)).toBe('#000000');
    expect(mixHex('#000000', '#ffffff', 1)).toBe('#ffffff');
  });

  it('interpolates halfway', () => {
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080');
  });
});

describe('withAlpha', () => {
  it('emits an rgba string with a clamped alpha', () => {
    expect(withAlpha('#ff0000', 0.5)).toBe('rgba(255, 0, 0, 0.5)');
    expect(withAlpha('#ff0000', 5)).toBe('rgba(255, 0, 0, 1)');
  });
});
