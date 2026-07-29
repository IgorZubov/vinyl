/**
 * Font stacks are built purely from fonts that ship with macOS / Windows /
 * Linux desktops. Nothing is fetched from a CDN, so the editor, the exported
 * frames and the embedded player all render identically offline.
 */

export const FONTS = [
  { id: 'didone', label: 'Didone', stack: 'Didot, "Bodoni MT", "Bodoni 72", Georgia, "Times New Roman", serif' },
  { id: 'serif', label: 'Book Serif', stack: 'Georgia, "Iowan Old Style", "Palatino Linotype", Palatino, serif' },
  { id: 'slab', label: 'Slab', stack: 'Rockwell, "Roboto Slab", "Courier New Bold", Georgia, serif' },
  { id: 'grotesk', label: 'Grotesk', stack: '"Helvetica Neue", Helvetica, Arial, "Liberation Sans", sans-serif' },
  { id: 'geometric', label: 'Geometric', stack: '"Avenir Next", Avenir, Futura, "Century Gothic", "URW Gothic", sans-serif' },
  { id: 'humanist', label: 'Humanist', stack: 'Optima, Candara, "Gill Sans", "Gill Sans MT", "Segoe UI", sans-serif' },
  { id: 'condensed', label: 'Condensed', stack: 'Haettenschweiler, "Arial Narrow", "Liberation Sans Narrow", Impact, sans-serif' },
  { id: 'typewriter', label: 'Typewriter', stack: '"Courier New", Courier, "Nimbus Mono PS", monospace' },
  { id: 'mono', label: 'Tech Mono', stack: '"SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace' },
  { id: 'script', label: 'Script', stack: '"Snell Roundhand", "Brush Script MT", "Segoe Script", cursive' },
];

export const FONT_STACKS = FONTS.reduce((acc, font) => {
  acc[font.id] = font.stack;
  return acc;
}, {});

export function fontStack(id) {
  return FONT_STACKS[id] || FONT_STACKS.grotesk;
}

/** Text slots on the label. Coordinates are fractions of the label radius. */
export const SLOT_DEFS = {
  album: { kind: 'arc', radius: 0.855, flip: false, maxSweep: 3.4 },
  title: { kind: 'line', y: -0.42 },
  author: { kind: 'line', y: -0.215 },
  tracks: { kind: 'block', y: 0.235, lineHeight: 1.45 },
  left: { kind: 'side', side: -1, x: 0.78 },
  right: { kind: 'side', side: 1, x: 0.78 },
};

export const TEXT_KEYS = ['album', 'title', 'author', 'left', 'right', 'tracks'];

/**
 * How the record is fitted into the square.
 *
 * `discScale` / `labelScale` are fractions of the half-frame. A disc reaching
 * √2 ≈ 1.414 covers the square's corners at every rotation, which is the
 * dividing line between the two modes — hence the non-overlapping ranges.
 */
export const FRAMINGS = {
  crop: {
    id: 'crop',
    label: 'Crop',
    hint: 'Zoomed in on the label; the vinyl runs off all four edges.',
    discScale: 1.55,
    labelScale: 0.54,
    discRange: [1.42, 2],
    labelRange: [0.25, 0.92],
  },
  full: {
    id: 'full',
    label: 'Full disc',
    hint: 'The whole record sits inside the square with a small margin.',
    discScale: 0.94,
    labelScale: 0.32,
    discRange: [0.5, 1],
    labelRange: [0.1, 0.62],
  },
};

export const FRAMING_IDS = ['crop', 'full'];

export function framingOf(id) {
  return FRAMINGS[id] || FRAMINGS.crop;
}

export const RPM_PRESETS = [
  { id: '33', label: '33⅓ RPM', rpm: 100 / 3 },
  { id: '45', label: '45 RPM', rpm: 45 },
  { id: '78', label: '78 RPM', rpm: 78 },
];

export const EXPORT_SIZES = [360, 480, 720, 1080];
