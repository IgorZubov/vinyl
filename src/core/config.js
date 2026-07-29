import { clamp, deepClone, deepMerge, mulberry32, pick } from './util.js';
import { normalizePaint } from './color.js';
import { TEXT_KEYS, FRAMINGS, framingOf } from './constants.js';

export const CONFIG_VERSION = 1;

function textElement(overrides = {}) {
  return {
    text: '',
    font: 'grotesk',
    size: 0.1,
    weight: 600,
    italic: false,
    uppercase: false,
    tracking: 0.02,
    paint: { mode: 'solid', color: '#1c1a17', from: '#1c1a17', to: '#8a6a3b', angle: 0 },
    dx: 0,
    dy: 0,
    hidden: false,
    ...overrides,
  };
}

export function createDefaultConfig() {
  return {
    version: CONFIG_VERSION,
    seed: 4213,
    size: 1080,
    background: {
      mode: 'gradient',
      color: '#131118',
      from: '#221d2e',
      to: '#0a090d',
      angle: 120,
      vignette: 0.4,
    },
    vinyl: {
      color: '#0c0c0f',
      framing: 'crop',
      discScale: FRAMINGS.crop.discScale,
      labelScale: FRAMINGS.crop.labelScale,
      holeRatio: 0.08,
      grooveContrast: 0.6,
      sheen: 0.55,
      shadow: 0.55,
      labelRing: 0.35,
      holeColor: '#0a0a0a',
      label: { mode: 'gradient', color: '#e9dcc0', from: '#f2e7cf', to: '#d9c49a', angle: 115 },
    },
    physics: {
      rpm: 100 / 3,
      spinUp: 1.4,
      spinDown: 2.8,
      blur: 1,
      shutter: 0.55,
      blurQuality: 1,
      wobble: 0.45,
    },
    text: {
      album: textElement({
        text: 'Night Pressings',
        font: 'didone',
        size: 0.098,
        weight: 500,
        uppercase: true,
        tracking: 0.16,
        radius: 0.855,
        flip: false,
        paint: { mode: 'solid', color: '#2a231a', from: '#2a231a', to: '#8a6a3b', angle: 0 },
      }),
      title: textElement({
        text: 'Midnight Signal',
        font: 'didone',
        size: 0.185,
        weight: 600,
        tracking: 0,
        paint: { mode: 'gradient', color: '#1a1712', from: '#241d13', to: '#7a5a24', angle: 90 },
      }),
      author: textElement({
        text: 'Elena Voss',
        font: 'grotesk',
        size: 0.082,
        weight: 700,
        uppercase: true,
        tracking: 0.24,
        paint: { mode: 'solid', color: '#4a3a24', from: '#4a3a24', to: '#8a6a3b', angle: 0 },
      }),
      left: textElement({
        text: 'Recorded at\nSunset Sound\nHollywood, CA',
        font: 'mono',
        size: 0.052,
        weight: 500,
        uppercase: true,
        tracking: 0.06,
        lineHeight: 1.3,
        x: 0.78,
        maxLines: 5,
        paint: { mode: 'solid', color: '#5a4a33', from: '#5a4a33', to: '#8a6a3b', angle: 0 },
      }),
      right: textElement({
        text: '33⅓ RPM\nStereo\nVS-1042-A',
        font: 'mono',
        size: 0.052,
        weight: 500,
        uppercase: true,
        tracking: 0.06,
        lineHeight: 1.3,
        x: 0.78,
        maxLines: 5,
        paint: { mode: 'solid', color: '#5a4a33', from: '#5a4a33', to: '#8a6a3b', angle: 0 },
      }),
      tracks: textElement({
        text: 'Midnight Signal\nBlue Hour\nStatic Bloom\nAfterglow',
        font: 'serif',
        size: 0.068,
        weight: 500,
        tracking: 0.02,
        numbered: true,
        prefix: 'A',
        lineHeight: 1.42,
        maxLines: 8,
        y: 0.235,
        paint: { mode: 'solid', color: '#33291c', from: '#33291c', to: '#8a6a3b', angle: 0 },
      }),
    },
    export: {
      mp4: { size: 1080, fps: 30, duration: 6 },
      gif: { size: 480, fps: 20, revolutions: 1 },
      embed: { size: 600, autoplay: true, controls: true },
    },
  };
}

const NUMERIC_RULES = {
  'background.vignette': [0, 1],
  'background.angle': [-360, 360],
  'vinyl.holeRatio': [0.02, 0.2],
  'vinyl.grooveContrast': [0, 1],
  'vinyl.sheen': [0, 1],
  'vinyl.shadow': [0, 1],
  'vinyl.labelRing': [0, 1],
  'physics.rpm': [1, 300],
  'physics.spinUp': [0.05, 20],
  'physics.spinDown': [0.05, 30],
  'physics.blur': [0, 3],
  'physics.shutter': [0, 2],
  'physics.blurQuality': [0.25, 4],
  'physics.wobble': [0, 1],
};

function clampByRules(config) {
  for (const [path, [min, max]] of Object.entries(NUMERIC_RULES)) {
    const [group, key] = path.split('.');
    const current = Number(config[group]?.[key]);
    if (config[group]) config[group][key] = clamp(Number.isFinite(current) ? current : min, min, max);
  }
  return config;
}

/**
 * Bring older configs forward.
 *
 * v1 sized the label as a fraction of the *disc* (`labelRatio`) and always fitted
 * the whole disc inside the square. Now the label is sized against the frame and
 * the framing is an explicit mode, so both are reconstructed rather than being
 * silently replaced by defaults.
 */
function migrateGeometry(input, merged) {
  const raw = (input && input.vinyl) || {};

  if (raw.labelScale === undefined && raw.labelRatio !== undefined) {
    const ratio = Number(raw.labelRatio);
    const disc = Number(raw.discScale ?? 0.9);
    if (Number.isFinite(ratio) && Number.isFinite(disc)) merged.vinyl.labelScale = ratio * disc;
  }

  if (raw.framing === undefined && raw.discScale !== undefined) {
    const disc = Number(raw.discScale);
    if (Number.isFinite(disc)) merged.vinyl.framing = disc >= Math.SQRT2 ? 'crop' : 'full';
  }
}

/**
 * Disc and label size are clamped to the active framing's own range, so the
 * stored mode can never disagree with the geometry it describes.
 */
function clampFraming(vinyl) {
  const framing = framingOf(vinyl.framing);
  vinyl.framing = framing.id;
  vinyl.discScale = clamp(Number(vinyl.discScale) || framing.discScale, ...framing.discRange);
  vinyl.labelScale = clamp(Number(vinyl.labelScale) || framing.labelScale, ...framing.labelRange);
}

/** Switch framing mode, adopting that mode's geometry. */
export function applyFraming(config, framingId) {
  const framing = framingOf(framingId);
  const next = deepClone(config);
  next.vinyl.framing = framing.id;
  next.vinyl.discScale = framing.discScale;
  next.vinyl.labelScale = framing.labelScale;
  return normalizeConfig(next);
}

/** Merge user data onto defaults and clamp everything into a renderable range. */
export function normalizeConfig(input) {
  const merged = deepMerge(createDefaultConfig(), input || {});
  migrateGeometry(input, merged);
  delete merged.vinyl.labelRatio;
  clampFraming(merged.vinyl);
  merged.version = CONFIG_VERSION;
  merged.size = clamp(Math.round(Number(merged.size) || 1080), 64, 4096);
  merged.seed = Math.abs(Math.round(Number(merged.seed) || 1)) || 1;
  merged.background = { ...merged.background, ...normalizePaint(merged.background) };
  merged.vinyl.label = normalizePaint(merged.vinyl.label);
  for (const key of TEXT_KEYS) {
    const el = merged.text[key];
    if (!el) continue;
    el.text = String(el.text ?? '');
    el.size = clamp(Number(el.size) || 0.08, 0.01, 0.5);
    el.weight = clamp(Math.round(Number(el.weight) || 400), 100, 900);
    el.tracking = clamp(Number(el.tracking) || 0, -0.2, 1);
    el.dx = clamp(Number(el.dx) || 0, -1, 1);
    el.dy = clamp(Number(el.dy) || 0, -1, 1);
    el.uppercase = Boolean(el.uppercase);
    el.italic = Boolean(el.italic);
    el.hidden = Boolean(el.hidden);
    el.paint = normalizePaint(el.paint);
    // Optional per-slot geometry — only present on the elements that use it.
    if (el.radius !== undefined) el.radius = clamp(Number(el.radius) || 0.85, 0.3, 0.98);
    if (el.x !== undefined) el.x = clamp(Number(el.x) || 0.78, 0.2, 0.95);
    if (el.y !== undefined) el.y = clamp(Number(el.y) || 0, -0.9, 0.9);
    if (el.lineHeight !== undefined) el.lineHeight = clamp(Number(el.lineHeight) || 1.35, 0.8, 3);
    if (el.maxLines !== undefined) el.maxLines = clamp(Math.round(Number(el.maxLines) || 5), 1, 16);
    if (el.flip !== undefined) el.flip = Boolean(el.flip);
    if (el.numbered !== undefined) el.numbered = Boolean(el.numbered);
    if (el.prefix !== undefined) el.prefix = String(el.prefix).slice(0, 4);
  }
  clampByRules(merged);
  merged.export.mp4.fps = clamp(Math.round(merged.export.mp4.fps) || 30, 5, 60);
  merged.export.mp4.duration = clamp(Number(merged.export.mp4.duration) || 6, 1, 60);
  merged.export.gif.fps = clamp(Math.round(merged.export.gif.fps) || 20, 4, 50);
  merged.export.gif.revolutions = clamp(Math.round(merged.export.gif.revolutions) || 1, 1, 8);
  return merged;
}

/* ------------------------------------------------------------------ *
 * Content generators
 * ------------------------------------------------------------------ */

const STUDIOS = ['Sunset Sound', 'Electric Lady', 'Abbey Lane', 'Black Tape Studio', 'Radio Silence', 'Hansa Studio 2', 'The Glasshouse', 'Nordic Tone Works'];
const CITIES = ['Hollywood, CA', 'New York, NY', 'London, UK', 'Berlin, DE', 'Reykjavík, IS', 'Tokyo, JP', 'Lisbon, PT', 'Melbourne, AU'];
const ROLES = ['Produced by', 'Mixed by', 'Engineered by', 'Mastered by'];
const NAMES = ['J. Farrow', 'M. Okonkwo', 'L. Berg', 'A. Sandoval', 'R. Kimura', 'D. Whitlock', 'S. Petrova'];
const FORMATS = ['Stereo', 'Mono', 'Half-Speed Master', 'Direct Metal Master', '180g Audiophile'];
const SPEEDS = ['33⅓ RPM', '45 RPM', '78 RPM'];
const ORIGINS = ['Made in Germany', 'Pressed in the EU', 'Made in USA', 'Pressed in Japan'];

export function randomStudioInfo(rng = Math.random) {
  return [
    `Recorded at ${pick(rng, STUDIOS)}`,
    pick(rng, CITIES),
    `${pick(rng, ROLES)} ${pick(rng, NAMES)}`,
  ].join('\n');
}

export function randomTechInfo(rng = Math.random) {
  const catalogue = `VS-${1000 + Math.floor(rng() * 8999)}-${pick(rng, ['A', 'B'])}`;
  const year = 1968 + Math.floor(rng() * 58);
  return [
    pick(rng, SPEEDS),
    pick(rng, FORMATS),
    catalogue,
    `℗ ${year} · ${pick(rng, ORIGINS)}`,
  ].join('\n');
}

/** Fill the studio/tech blocks with fresh plausible copy. */
export function randomizeMeta(config, seed = Date.now()) {
  const rng = mulberry32(seed >>> 0);
  const next = deepClone(config);
  next.seed = 1 + Math.floor(rng() * 100000);
  next.text.left.text = randomStudioInfo(rng);
  next.text.right.text = randomTechInfo(rng);
  return next;
}

/* ------------------------------------------------------------------ *
 * Presets
 * ------------------------------------------------------------------ */

export const PRESETS = [
  {
    id: 'cream',
    label: 'Cream Classic',
    patch: {
      background: { mode: 'gradient', from: '#221d2e', to: '#0a090d', angle: 120 },
      vinyl: { label: { mode: 'gradient', from: '#f2e7cf', to: '#d9c49a', angle: 115 } },
    },
  },
  {
    id: 'bluenote',
    label: 'Blue Note',
    patch: {
      background: { mode: 'gradient', from: '#0d1a26', to: '#05080c', angle: 135 },
      vinyl: { label: { mode: 'solid', color: '#1f4e79' }, grooveContrast: 0.7 },
      text: {
        album: { paint: { mode: 'solid', color: '#f2f0e6' } },
        title: { paint: { mode: 'gradient', from: '#ffffff', to: '#c8dcf0', angle: 90 }, font: 'condensed' },
        author: { paint: { mode: 'solid', color: '#d6e4f0' } },
        left: { paint: { mode: 'solid', color: '#b7cade' } },
        right: { paint: { mode: 'solid', color: '#b7cade' } },
        tracks: { paint: { mode: 'solid', color: '#e6eef6' } },
      },
    },
  },
  {
    id: 'neon',
    label: 'Neon Cut',
    patch: {
      background: { mode: 'gradient', from: '#12002b', to: '#000308', angle: 160, vignette: 0.5 },
      vinyl: { label: { mode: 'solid', color: '#101015' }, grooveContrast: 0.85, sheen: 0.8 },
      text: {
        album: { paint: { mode: 'gradient', from: '#00e5ff', to: '#7b5bff', angle: 0 }, font: 'mono' },
        title: { paint: { mode: 'gradient', from: '#ff4ecd', to: '#00e5ff', angle: 25 }, font: 'geometric', weight: 800 },
        author: { paint: { mode: 'solid', color: '#9de3ff' }, font: 'mono' },
        left: { paint: { mode: 'solid', color: '#6fd6ff' } },
        right: { paint: { mode: 'solid', color: '#c79dff' } },
        tracks: { paint: { mode: 'solid', color: '#d7e7ff' }, font: 'mono' },
      },
    },
  },
  {
    id: 'oxblood',
    label: 'Oxblood',
    patch: {
      background: { mode: 'gradient', from: '#2a0f10', to: '#0b0405', angle: 110 },
      vinyl: { color: '#170a0b', label: { mode: 'gradient', from: '#7d1c22', to: '#3a0d10', angle: 100 } },
      text: {
        album: { paint: { mode: 'solid', color: '#f0d9a8' } },
        title: { paint: { mode: 'gradient', from: '#ffe9bd', to: '#c79a4a', angle: 90 }, font: 'slab' },
        author: { paint: { mode: 'solid', color: '#e8c98f' } },
        left: { paint: { mode: 'solid', color: '#d3ab74' } },
        right: { paint: { mode: 'solid', color: '#d3ab74' } },
        tracks: { paint: { mode: 'solid', color: '#f0dcb6' } },
      },
    },
  },
];

export function applyPreset(config, presetId) {
  const preset = PRESETS.find((p) => p.id === presetId);
  if (!preset) return config;
  return normalizeConfig(deepMerge(config, preset.patch));
}

export function serializeConfig(config) {
  return JSON.stringify(config, null, 2);
}

export function parseConfig(json) {
  try {
    return normalizeConfig(JSON.parse(json));
  } catch {
    return null;
  }
}
