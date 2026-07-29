import { FONTS, FRAMINGS } from '../core/constants.js';

const FONT_OPTIONS = FONTS.map((font) => [font.id, font.label]);

const WEIGHT_OPTIONS = [
  [300, 'Light'], [400, 'Regular'], [500, 'Medium'],
  [600, 'Semibold'], [700, 'Bold'], [800, 'Black'],
];

/** Controls shared by every text element on the label. */
function typographyFields(key, extras = []) {
  const base = `text.${key}`;
  return [
    ...extras,
    { path: `${base}.font`, label: 'Font', type: 'select', options: FONT_OPTIONS },
    { path: `${base}.weight`, label: 'Weight', type: 'select', options: WEIGHT_OPTIONS, numeric: true },
    { path: `${base}.size`, label: 'Size', type: 'range', min: 0.02, max: 0.28, step: 0.002, format: (v) => `${(v * 100).toFixed(1)}%` },
    { path: `${base}.tracking`, label: 'Tracking', type: 'range', min: -0.05, max: 0.5, step: 0.005, format: (v) => `${v.toFixed(3)}em` },
    { path: `${base}.dy`, label: 'Nudge ↕', type: 'range', min: -0.3, max: 0.3, step: 0.005, format: (v) => v.toFixed(3) },
    { path: `${base}.uppercase`, label: 'Uppercase', type: 'checkbox' },
    { path: `${base}.italic`, label: 'Italic', type: 'checkbox' },
    { path: `${base}.paint`, label: 'Colour', type: 'paint' },
    { path: `${base}.hidden`, label: 'Hide this element', type: 'checkbox' },
  ];
}

export function buildSections() {
  return [
    {
      id: 'title',
      title: 'Title',
      open: true,
      fields: typographyFields('title', [
        { path: 'text.title.text', label: 'Title', type: 'text', placeholder: 'Midnight Signal' },
      ]),
    },
    {
      id: 'author',
      title: 'Author',
      open: true,
      fields: typographyFields('author', [
        { path: 'text.author.text', label: 'Artist name', type: 'text', placeholder: 'Elena Voss' },
      ]),
    },
    {
      id: 'album',
      title: 'Album (arc)',
      open: true,
      fields: typographyFields('album', [
        { path: 'text.album.text', label: 'Album / imprint', type: 'text', placeholder: 'Night Pressings' },
        { path: 'text.album.radius', label: 'Arc radius', type: 'range', min: 0.5, max: 0.95, step: 0.005, format: (v) => v.toFixed(3) },
        { path: 'text.album.flip', label: 'Arc along the bottom', type: 'checkbox' },
      ]),
    },
    {
      id: 'left',
      title: 'Left — studio info',
      fields: typographyFields('left', [
        { path: 'text.left.text', label: 'One line per row', type: 'textarea', rows: 3, placeholder: 'Recorded at…' },
        { path: 'text.left.x', label: 'Distance from centre', type: 'range', min: 0.4, max: 0.92, step: 0.005, format: (v) => v.toFixed(3) },
        { path: 'text.left.lineHeight', label: 'Line height', type: 'range', min: 1, max: 2, step: 0.02, format: (v) => v.toFixed(2) },
      ]),
    },
    {
      id: 'right',
      title: 'Right — technical info',
      fields: typographyFields('right', [
        { path: 'text.right.text', label: 'One line per row', type: 'textarea', rows: 4, placeholder: '33⅓ RPM' },
        { path: 'text.right.x', label: 'Distance from centre', type: 'range', min: 0.4, max: 0.92, step: 0.005, format: (v) => v.toFixed(3) },
        { path: 'text.right.lineHeight', label: 'Line height', type: 'range', min: 1, max: 2, step: 0.02, format: (v) => v.toFixed(2) },
      ]),
    },
    {
      id: 'tracks',
      title: 'Track list',
      open: true,
      fields: typographyFields('tracks', [
        { path: 'text.tracks.text', label: 'One track per row', type: 'textarea', rows: 5, placeholder: 'Blue Hour' },
        { path: 'text.tracks.numbered', label: 'Number the tracks', type: 'checkbox' },
        { path: 'text.tracks.prefix', label: 'Side prefix', type: 'text', placeholder: 'A', when: (c) => c.text.tracks.numbered },
        { path: 'text.tracks.y', label: 'Block top', type: 'range', min: 0.1, max: 0.6, step: 0.005, format: (v) => v.toFixed(3) },
        { path: 'text.tracks.lineHeight', label: 'Line height', type: 'range', min: 1, max: 2.2, step: 0.02, format: (v) => v.toFixed(2) },
      ]),
    },
    {
      id: 'record',
      title: 'Record & framing',
      open: true,
      fields: [
        {
          path: 'vinyl.framing',
          label: 'Fit',
          type: 'segmented',
          options: [
            ['crop', FRAMINGS.crop.label, FRAMINGS.crop.hint],
            ['full', FRAMINGS.full.label, FRAMINGS.full.hint],
          ],
        },
        // Each mode gets its own slider: the ranges do not overlap, so a single
        // control would let you drag the geometry out of the mode it declares.
        {
          path: 'vinyl.discScale',
          label: 'Zoom',
          type: 'range',
          min: FRAMINGS.crop.discRange[0],
          max: FRAMINGS.crop.discRange[1],
          step: 0.01,
          format: (v) => `${v.toFixed(2)}×`,
          when: (c) => c.vinyl.framing === 'crop',
        },
        {
          path: 'vinyl.discScale',
          label: 'Disc fit',
          type: 'range',
          min: FRAMINGS.full.discRange[0],
          max: FRAMINGS.full.discRange[1],
          step: 0.005,
          format: (v) => `${(v * 100).toFixed(0)}% of frame`,
          when: (c) => c.vinyl.framing === 'full',
        },
        {
          path: 'vinyl.labelScale',
          label: 'Label size',
          type: 'range',
          min: FRAMINGS.crop.labelRange[0],
          max: FRAMINGS.crop.labelRange[1],
          step: 0.005,
          format: (v) => `${(v * 100).toFixed(0)}% of frame`,
          when: (c) => c.vinyl.framing === 'crop',
        },
        {
          path: 'vinyl.labelScale',
          label: 'Label size',
          type: 'range',
          min: FRAMINGS.full.labelRange[0],
          max: FRAMINGS.full.labelRange[1],
          step: 0.005,
          format: (v) => `${(v * 100).toFixed(0)}% of frame`,
          when: (c) => c.vinyl.framing === 'full',
        },
        { path: 'vinyl.label', label: 'Label colour', type: 'paint' },
        { path: 'vinyl.color', label: 'Vinyl colour', type: 'color' },
        { path: 'vinyl.holeRatio', label: 'Spindle hole', type: 'range', min: 0.03, max: 0.16, step: 0.002, format: (v) => v.toFixed(3) },
        { path: 'vinyl.grooveContrast', label: 'Groove contrast', type: 'range', min: 0, max: 1, step: 0.01 },
        { path: 'vinyl.sheen', label: 'Sheen', type: 'range', min: 0, max: 1, step: 0.01 },
        { path: 'vinyl.shadow', label: 'Drop shadow', type: 'range', min: 0, max: 1, step: 0.01 },
        { path: 'vinyl.labelRing', label: 'Label ring', type: 'range', min: 0, max: 1, step: 0.01 },
        { path: 'seed', label: 'Groove seed', type: 'number', min: 1, max: 99999, step: 1 },
      ],
    },
    {
      id: 'stage',
      title: 'Stage',
      fields: [
        { path: 'background', label: 'Background', type: 'paint' },
        { path: 'background.vignette', label: 'Vignette', type: 'range', min: 0, max: 1, step: 0.01 },
      ],
    },
    {
      id: 'motion',
      title: 'Motion & physics',
      fields: [
        { path: 'physics.rpm', label: 'Speed (RPM)', type: 'range', min: 5, max: 120, step: 0.5, format: (v) => `${v.toFixed(1)}` },
        { path: 'physics.spinUp', label: 'Spin-up (s)', type: 'range', min: 0.1, max: 8, step: 0.1, format: (v) => `${v.toFixed(1)}s` },
        { path: 'physics.spinDown', label: 'Coast-down (s)', type: 'range', min: 0.1, max: 12, step: 0.1, format: (v) => `${v.toFixed(1)}s` },
        { path: 'physics.blur', label: 'Motion blur', type: 'range', min: 0, max: 2, step: 0.02, format: (v) => `${(v * 100).toFixed(0)}%` },
        { path: 'physics.shutter', label: 'Shutter angle', type: 'range', min: 0, max: 1.5, step: 0.01, format: (v) => `${Math.round(v * 360)}°` },
        { path: 'physics.blurQuality', label: 'Blur samples', type: 'range', min: 0.25, max: 3, step: 0.05, format: (v) => `${v.toFixed(2)}×` },
        { path: 'physics.wobble', label: 'Wobble (eccentricity)', type: 'range', min: 0, max: 1, step: 0.01 },
      ],
    },
  ];
}
