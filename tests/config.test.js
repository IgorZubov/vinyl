import { describe, it, expect } from 'vitest';
import { createDefaultConfig, normalizeConfig, randomStudioInfo, randomTechInfo, randomizeMeta, applyPreset, applyFraming, PRESETS, serializeConfig, parseConfig } from '../src/core/config.js';
import { TEXT_KEYS, FRAMINGS, FRAMING_IDS, framingOf } from '../src/core/constants.js';
import { mulberry32 } from '../src/core/util.js';

describe('createDefaultConfig', () => {
  it('provides every text slot the renderer draws', () => {
    const config = createDefaultConfig();
    for (const key of TEXT_KEYS) {
      expect(config.text[key], `missing slot: ${key}`).toBeTruthy();
      expect(typeof config.text[key].text).toBe('string');
      expect(config.text[key].paint.mode).toMatch(/solid|gradient/);
    }
  });

  it('returns a fresh object each call', () => {
    const a = createDefaultConfig();
    a.text.title.text = 'mutated';
    expect(createDefaultConfig().text.title.text).not.toBe('mutated');
  });

  it('defaults to 33⅓ RPM and a square 1080 frame', () => {
    const config = createDefaultConfig();
    expect(config.physics.rpm).toBeCloseTo(100 / 3, 6);
    expect(config.size).toBe(1080);
  });
});

describe('normalizeConfig', () => {
  it('fills in everything missing from a partial config', () => {
    const config = normalizeConfig({ text: { title: { text: 'Hi' } } });
    expect(config.text.title.text).toBe('Hi');
    expect(config.text.author.text).toBeTruthy();
    expect(config.vinyl.labelScale).toBeGreaterThan(0);
  });

  it('survives null / garbage input', () => {
    expect(normalizeConfig(null).physics.rpm).toBeGreaterThan(0);
    expect(normalizeConfig('nope').vinyl.discScale).toBeGreaterThan(0);
  });

  it('clamps out-of-range geometry', () => {
    const config = normalizeConfig({ vinyl: { discScale: 99, labelScale: -3, holeRatio: 5 } });
    expect(config.vinyl.discScale).toBeLessThanOrEqual(2);
    expect(config.vinyl.labelScale).toBeGreaterThanOrEqual(0.12);
    expect(config.vinyl.holeRatio).toBeLessThanOrEqual(0.2);
  });

  it('migrates a v1 labelRatio into the frame-relative labelScale', () => {
    const config = normalizeConfig({ vinyl: { discScale: 0.9, labelRatio: 0.68 } });
    expect(config.vinyl.labelScale).toBeCloseTo(0.9 * 0.68, 9);
    expect(config.vinyl.labelRatio).toBeUndefined();
  });

  it('infers framing for configs written before the mode existed', () => {
    // v1 always fitted the whole disc inside the square.
    expect(normalizeConfig({ vinyl: { discScale: 0.9, labelRatio: 0.68 } }).vinyl.framing).toBe('full');
    expect(normalizeConfig({ vinyl: { discScale: 1.55 } }).vinyl.framing).toBe('crop');
  });

  it('prefers an explicit labelScale over a stale labelRatio', () => {
    const config = normalizeConfig({ vinyl: { labelScale: 0.4, labelRatio: 0.9 } });
    expect(config.vinyl.labelScale).toBeCloseTo(0.4, 9);
  });

  it('defaults to a full-bleed close-up', () => {
    const config = normalizeConfig(createDefaultConfig());
    expect(config.vinyl.discScale).toBeGreaterThan(Math.SQRT2);
    expect(config.vinyl.labelScale).toBeGreaterThan(0.45);
  });

  it('clamps physics into a renderable range', () => {
    const config = normalizeConfig({ physics: { rpm: 1e6, spinUp: -4, blur: 99, wobble: 7 } });
    expect(config.physics.rpm).toBeLessThanOrEqual(300);
    expect(config.physics.spinUp).toBeGreaterThan(0);
    expect(config.physics.blur).toBeLessThanOrEqual(3);
    expect(config.physics.wobble).toBeLessThanOrEqual(1);
  });

  it('coerces text element fields to their expected types', () => {
    const config = normalizeConfig({
      text: { title: { text: 42, size: 'big', weight: 9999, uppercase: 'yes', tracking: 50 } },
    });
    const title = config.text.title;
    expect(typeof title.text).toBe('string');
    expect(title.size).toBeGreaterThan(0);
    expect(title.weight).toBeLessThanOrEqual(900);
    expect(title.uppercase).toBe(true);
    expect(title.tracking).toBeLessThanOrEqual(1);
  });

  it('normalizes every paint', () => {
    const config = normalizeConfig({ text: { title: { paint: { mode: 'weird' } } } });
    expect(config.text.title.paint.mode).toBe('solid');
    expect(config.background.mode).toMatch(/solid|gradient/);
  });

  it('does not mutate its input', () => {
    const input = { physics: { rpm: 1e6 } };
    normalizeConfig(input);
    expect(input.physics.rpm).toBe(1e6);
  });

  it('is idempotent', () => {
    const once = normalizeConfig(createDefaultConfig());
    expect(normalizeConfig(once)).toEqual(once);
  });

  it('clamps optional per-slot geometry', () => {
    const config = normalizeConfig({
      text: { album: { radius: 9 }, left: { x: -4 }, tracks: { y: 8, maxLines: 999 } },
    });
    expect(config.text.album.radius).toBeLessThanOrEqual(0.98);
    expect(config.text.left.x).toBeGreaterThanOrEqual(0.2);
    expect(config.text.tracks.y).toBeLessThanOrEqual(0.9);
    expect(config.text.tracks.maxLines).toBeLessThanOrEqual(16);
  });
});

describe('framing modes', () => {
  it('defaults to crop', () => {
    expect(normalizeConfig(createDefaultConfig()).vinyl.framing).toBe('crop');
  });

  it('the two modes sit either side of the √2 full-bleed threshold', () => {
    expect(FRAMINGS.crop.discRange[0]).toBeGreaterThanOrEqual(Math.SQRT2);
    expect(FRAMINGS.full.discRange[1]).toBeLessThanOrEqual(1);
    for (const id of FRAMING_IDS) {
      const framing = FRAMINGS[id];
      const [min, max] = framing.discRange;
      expect(framing.discScale).toBeGreaterThanOrEqual(min);
      expect(framing.discScale).toBeLessThanOrEqual(max);
      expect(framing.labelScale).toBeGreaterThanOrEqual(framing.labelRange[0]);
      expect(framing.labelScale).toBeLessThanOrEqual(framing.labelRange[1]);
    }
  });

  it('leaves a margin around the disc in full mode', () => {
    expect(FRAMINGS.full.discScale).toBeLessThan(1);
    expect(FRAMINGS.full.discScale).toBeGreaterThan(0.85);
  });

  it('applyFraming adopts that mode’s geometry', () => {
    const crop = normalizeConfig(createDefaultConfig());
    const full = applyFraming(crop, 'full');
    expect(full.vinyl.framing).toBe('full');
    expect(full.vinyl.discScale).toBe(FRAMINGS.full.discScale);
    expect(full.vinyl.labelScale).toBe(FRAMINGS.full.labelScale);

    const back = applyFraming(full, 'crop');
    expect(back.vinyl.framing).toBe('crop');
    expect(back.vinyl.discScale).toBe(FRAMINGS.crop.discScale);
  });

  it('applyFraming keeps everything else, including text', () => {
    const base = normalizeConfig({ text: { title: { text: 'Keep Me' } }, physics: { rpm: 45 } });
    const full = applyFraming(base, 'full');
    expect(full.text.title.text).toBe('Keep Me');
    expect(full.physics.rpm).toBe(45);
  });

  it('applyFraming does not mutate the source config', () => {
    const crop = normalizeConfig(createDefaultConfig());
    applyFraming(crop, 'full');
    expect(crop.vinyl.framing).toBe('crop');
    expect(crop.vinyl.discScale).toBe(FRAMINGS.crop.discScale);
  });

  it('falls back to crop for an unknown mode', () => {
    expect(applyFraming(normalizeConfig(createDefaultConfig()), 'nonsense').vinyl.framing).toBe('crop');
    expect(framingOf(undefined).id).toBe('crop');
  });

  it('never lets the geometry disagree with the declared mode', () => {
    // A full-disc config carrying crop-sized geometry gets pulled back in range.
    const full = normalizeConfig({ vinyl: { framing: 'full', discScale: 1.9, labelScale: 0.9 } });
    expect(full.vinyl.discScale).toBeLessThanOrEqual(1);
    expect(full.vinyl.labelScale).toBeLessThanOrEqual(FRAMINGS.full.labelRange[1]);

    const crop = normalizeConfig({ vinyl: { framing: 'crop', discScale: 0.6 } });
    expect(crop.vinyl.discScale).toBeGreaterThanOrEqual(Math.SQRT2);
  });

  it('survives a round-trip through JSON in both modes', () => {
    for (const id of FRAMING_IDS) {
      const config = applyFraming(normalizeConfig(createDefaultConfig()), id);
      expect(parseConfig(serializeConfig(config))).toEqual(config);
    }
  });
});

describe('random content', () => {
  it('is deterministic for a given seed', () => {
    expect(randomStudioInfo(mulberry32(7))).toBe(randomStudioInfo(mulberry32(7)));
    expect(randomTechInfo(mulberry32(7))).toBe(randomTechInfo(mulberry32(7)));
  });

  it('produces a three-line studio block', () => {
    const lines = randomStudioInfo(mulberry32(3)).split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^Recorded at /);
  });

  it('produces plausible technical info with a catalogue number', () => {
    const text = randomTechInfo(mulberry32(11));
    const lines = text.split('\n');
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(/RPM$/);
    expect(text).toMatch(/VS-\d{4}-[AB]/);
    expect(lines[3]).toMatch(/^℗ \d{4} · /);
  });

  it('varies across seeds', () => {
    const samples = new Set(Array.from({ length: 30 }, (_, i) => randomTechInfo(mulberry32(i))));
    expect(samples.size).toBeGreaterThan(5);
  });
});

describe('randomizeMeta', () => {
  it('rewrites only the studio and technical blocks', () => {
    const before = normalizeConfig(createDefaultConfig());
    const after = randomizeMeta(before, 12345);
    expect(after.text.title.text).toBe(before.text.title.text);
    expect(after.text.tracks.text).toBe(before.text.tracks.text);
    expect(after.text.left.text).not.toBe('');
    expect(after.text.right.text).not.toBe('');
    expect(before.text.left.text).toBe(createDefaultConfig().text.left.text);
  });

  it('re-seeds the groove pattern', () => {
    const before = normalizeConfig(createDefaultConfig());
    expect(randomizeMeta(before, 999).seed).not.toBe(before.seed);
  });
});

describe('presets', () => {
  it('all presets produce a valid config', () => {
    for (const preset of PRESETS) {
      const config = applyPreset(normalizeConfig(createDefaultConfig()), preset.id);
      expect(config.background.mode).toMatch(/solid|gradient/);
      expect(config.text.title.paint.mode).toMatch(/solid|gradient/);
      expect(config.vinyl.labelScale).toBeGreaterThan(0);
    }
  });

  it('keeps user text when switching preset', () => {
    const base = normalizeConfig({ text: { title: { text: 'My Song' } } });
    expect(applyPreset(base, 'neon').text.title.text).toBe('My Song');
  });

  it('ignores an unknown preset id', () => {
    const base = normalizeConfig(createDefaultConfig());
    expect(applyPreset(base, 'does-not-exist')).toBe(base);
  });
});

describe('serialize / parse', () => {
  it('round-trips a config', () => {
    const config = normalizeConfig(createDefaultConfig());
    expect(parseConfig(serializeConfig(config))).toEqual(config);
  });

  it('returns null for invalid JSON rather than throwing', () => {
    expect(parseConfig('{ not json')).toBeNull();
  });

  it('repairs a partial but valid JSON config', () => {
    const parsed = parseConfig('{"text":{"title":{"text":"X"}}}');
    expect(parsed.text.title.text).toBe('X');
    expect(parsed.physics.rpm).toBeGreaterThan(0);
  });
});
