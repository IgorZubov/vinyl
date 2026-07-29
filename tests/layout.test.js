import { describe, it, expect } from 'vitest';
import { computeLayout } from '../src/core/renderer.js';
import { createDefaultConfig, normalizeConfig, applyFraming } from '../src/core/config.js';
import { SLOT_DEFS, TEXT_KEYS, FONTS, fontStack, FRAMING_IDS } from '../src/core/constants.js';

const config = normalizeConfig(createDefaultConfig());

describe('computeLayout', () => {
  it('centres the record in a square frame', () => {
    const layout = computeLayout(1080, config);
    expect(layout.cx).toBe(540);
    expect(layout.cy).toBe(540);
    expect(layout.size).toBe(1080);
  });

  it('bleeds the disc past the square by default, covering every corner', () => {
    const layout = computeLayout(1080, config);
    // Corner distance from centre is half·√2; the disc must reach at least that.
    expect(layout.discRadius).toBeGreaterThanOrEqual(540 * Math.SQRT2);
    expect(layout.fullBleed).toBe(true);
  });

  it('gives the label roughly half the frame width', () => {
    const layout = computeLayout(1000, config);
    const labelFraction = (layout.labelRadius * 2) / layout.size;
    expect(labelFraction).toBeGreaterThan(0.45);
    expect(labelFraction).toBeLessThan(0.65);
  });

  it('sizes the rotating layer to cover everything visible, in either mode', () => {
    // A rotated square bitmap only reliably covers the disc of radius
    // layerSize/2 around its centre. That has to reach the disc edge, or the
    // frame corner past which nothing shows — whichever comes first.
    for (const id of FRAMING_IDS) {
      const cfg = applyFraming(config, id);
      const layout = computeLayout(1080, cfg);
      const mustReach = Math.min(layout.discRadius, (layout.size / 2) * Math.SQRT2);
      expect(layout.layerSize / 2, `framing: ${id}`).toBeGreaterThanOrEqual(mustReach);
      expect(layout.lcx).toBe(layout.layerSize / 2);
    }
  });

  it('does not waste a full-bleed-sized layer on full-disc framing', () => {
    const cropLayout = computeLayout(1080, applyFraming(config, 'crop'));
    const fullLayout = computeLayout(1080, applyFraming(config, 'full'));
    expect(fullLayout.layerSize).toBeLessThan(cropLayout.layerSize);
  });

  it('nests label < disc and hole < label', () => {
    const layout = computeLayout(600, config);
    expect(layout.holeRadius).toBeLessThan(layout.labelRadius);
    expect(layout.labelRadius).toBeLessThan(layout.discRadius);
    expect(layout.ringWidth).toBeGreaterThan(0);
  });

  it('scales linearly, so a config renders identically at any size', () => {
    const small = computeLayout(360, config);
    const large = computeLayout(1080, config);
    expect(large.discRadius / small.discRadius).toBeCloseTo(3, 9);
    expect(large.labelRadius / small.labelRadius).toBeCloseTo(3, 9);
    expect(large.holeRadius / small.holeRadius).toBeCloseTo(3, 9);
  });

  it('honours discScale and labelScale independently', () => {
    const layout = computeLayout(1000, normalizeConfig({ vinyl: { discScale: 1.6, labelScale: 0.5 } }));
    expect(layout.discRadius).toBeCloseTo(800, 9);
    expect(layout.labelRadius).toBeCloseTo(250, 9);
  });

  it('fits the whole disc inside the square, with a margin, in full framing', () => {
    const layout = computeLayout(1000, applyFraming(config, 'full'));
    expect(layout.fullBleed).toBe(false);
    // Disc must clear the edge but not by much — image-1 framing.
    expect(layout.discRadius).toBeLessThan(500);
    expect(layout.discRadius).toBeGreaterThan(430);
    const marginFraction = (500 - layout.discRadius) / 1000;
    expect(marginFraction).toBeGreaterThan(0.01);
    expect(marginFraction).toBeLessThan(0.08);
  });

  it('gives full framing a realistically small label', () => {
    const layout = computeLayout(1000, applyFraming(config, 'full'));
    // A real 12" pressing is ~100mm label on a ~302mm disc.
    expect(layout.labelRadius / layout.discRadius).toBeGreaterThan(0.25);
    expect(layout.labelRadius / layout.discRadius).toBeLessThan(0.45);
  });

  it('keeps the label smaller in full framing than in crop', () => {
    const crop = computeLayout(1000, applyFraming(config, 'crop'));
    const full = computeLayout(1000, applyFraming(config, 'full'));
    expect(full.labelRadius).toBeLessThan(crop.labelRadius);
  });

  it('never lets the label spill past the disc', () => {
    const layout = computeLayout(1000, normalizeConfig({ vinyl: { discScale: 0.5, labelScale: 0.92 } }));
    expect(layout.labelRadius).toBeLessThan(layout.discRadius);
    expect(layout.ringWidth).toBeGreaterThan(0);
  });

  it('clamps hostile values instead of producing a negative ring', () => {
    const layout = computeLayout(500, { vinyl: { discScale: 50, labelScale: 50, holeRatio: 50 } });
    expect(layout.discRadius).toBeLessThanOrEqual(500);
    expect(layout.ringWidth).toBeGreaterThan(0);
    expect(layout.holeRadius).toBeLessThan(layout.labelRadius);
  });

  it('tolerates a missing vinyl section', () => {
    const layout = computeLayout(400, {});
    expect(layout.discRadius).toBeGreaterThan(0);
    expect(layout.labelRadius).toBeGreaterThan(0);
  });
});

describe('slot definitions', () => {
  it('covers every text key exactly once', () => {
    expect(Object.keys(SLOT_DEFS).sort()).toEqual([...TEXT_KEYS].sort());
  });

  it('keeps the track block clear of the spindle hole', () => {
    const layout = computeLayout(1080, config);
    const blockTopPx = config.text.tracks.y * layout.labelRadius;
    expect(blockTopPx).toBeGreaterThan(layout.holeRadius * 1.5);
  });

  it('places the title and author above centre, tracks below', () => {
    expect(SLOT_DEFS.title.y).toBeLessThan(0);
    expect(SLOT_DEFS.author.y).toBeLessThan(0);
    expect(SLOT_DEFS.title.y).toBeLessThan(SLOT_DEFS.author.y);
    expect(SLOT_DEFS.tracks.y).toBeGreaterThan(0);
  });

  it('mirrors the left and right side blocks', () => {
    expect(SLOT_DEFS.left.side).toBe(-1);
    expect(SLOT_DEFS.right.side).toBe(1);
    expect(SLOT_DEFS.left.x).toBe(SLOT_DEFS.right.x);
  });

  it('keeps the album arc inside the label', () => {
    expect(SLOT_DEFS.album.radius).toBeLessThan(1);
  });
});

describe('font stacks', () => {
  it('has unique ids and non-empty stacks', () => {
    const ids = FONTS.map((font) => font.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const font of FONTS) expect(font.stack.length).toBeGreaterThan(0);
  });

  it('never references a webfont that would need a network request', () => {
    for (const font of FONTS) {
      expect(font.stack).not.toMatch(/url\(|https?:/);
      // Every stack must end in a generic family so an offline machine still renders.
      expect(font.stack).toMatch(/(serif|sans-serif|monospace|cursive|system-ui)\s*$/);
    }
  });

  it('falls back to a known stack for an unknown id', () => {
    expect(fontStack('nope')).toBe(fontStack('grotesk'));
  });
});
