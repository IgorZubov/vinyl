import { clamp, createCanvas, mulberry32, hashString, chordHalfWidth, splitLines } from './util.js';
import { SLOT_DEFS, TEXT_KEYS, fontStack } from './constants.js';
import { paintShape, resolvePaint, mixHex, withAlpha } from './color.js';
import { buildFont, transformText, arcTextLayout, fitFontSize, measureTracked, drawTrackedText, stackOffsets, numberTracks } from './text.js';
import { VinylPhysics, wobbleState, motionBlurArc, blurSampleCount, blurSampleAngles, TAU } from './physics.js';

/**
 * Geometry of a square frame. Everything downstream is expressed as a fraction
 * of `labelRadius`, so a config renders identically at 360px and at 1080px.
 */
export function computeLayout(size, config) {
  const vinyl = (config && config.vinyl) || {};
  const half = size / 2;
  // Both radii are fractions of the half-frame, so they are independent: the
  // disc can bleed past the square (values > 1) while the label keeps its own
  // size relative to the visible frame.
  const discRadius = half * clamp(vinyl.discScale ?? 1.5, 0.3, 2);
  const labelRadius = Math.min(
    half * clamp(vinyl.labelScale ?? 0.52, 0.12, 0.95),
    discRadius * 0.95,
  );
  const holeRadius = labelRadius * clamp(vinyl.holeRatio ?? 0.08, 0.02, 0.25);

  // A rotating square bitmap only covers a disc of layerSize/2 around its
  // centre; outside that its own corners swing into view and leave gaps. The
  // layer therefore has to reach the disc edge — or the frame's corners, past
  // which nothing is ever visible — whichever comes first. The 3% is slack for
  // the wobble's inward warp.
  const reach = Math.min(discRadius, half * Math.SQRT2);
  const layerSize = Math.ceil(reach * 2 * 1.03) + 8;

  return {
    size,
    cx: half,
    cy: half,
    layerSize,
    lcx: layerSize / 2,
    lcy: layerSize / 2,
    discRadius,
    labelRadius,
    holeRadius,
    ringWidth: Math.max(0, discRadius - labelRadius),
    /** True when the disc covers the whole square at any rotation. */
    fullBleed: discRadius >= half * Math.SQRT2,
  };
}

function ctxOf(canvas) {
  return canvas.getContext('2d', { willReadFrequently: false });
}

/* ------------------------------------------------------------------ *
 * Background
 * ------------------------------------------------------------------ */

export function drawBackground(ctx, config, size) {
  const bg = (config && config.background) || { mode: 'solid', color: '#111111' };
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = resolvePaint(ctx, bg, { x: 0, y: 0, w: size, h: size });
  ctx.fillRect(0, 0, size, size);
  ctx.restore();
}

/**
 * Frame vignette. Drawn in the static overlay rather than on the background:
 * once the disc bleeds off the square there is no background left to shade, and
 * the corner falloff is what sells the "zoomed in on the record" look.
 */
function drawVignette(ctx, config, size) {
  const amount = clamp(config.background?.vignette ?? 0.35, 0, 1);
  if (amount <= 0) return;
  ctx.save();
  const g = ctx.createRadialGradient(size / 2, size / 2, size * 0.2, size / 2, size / 2, size * 0.78);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, `rgba(0,0,0,${amount})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  ctx.restore();
}

/* ------------------------------------------------------------------ *
 * Rotating layer: vinyl ring + label + typography
 * ------------------------------------------------------------------ */

function drawVinylRing(ctx, layout, config) {
  // The rotating layer is bigger than the frame, so everything here is drawn
  // around the *layer* centre.
  const { lcx: cx, lcy: cy, discRadius, labelRadius, ringWidth, size } = layout;
  const vinyl = config.vinyl || {};
  const base = vinyl.color || '#0b0b0d';
  const contrast = clamp(vinyl.grooveContrast ?? 0.55, 0, 1);
  const rng = mulberry32(hashString(`${base}|${config.seed ?? 1}|${ringWidth.toFixed(2)}`));

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, discRadius, 0, TAU);
  const body = ctx.createRadialGradient(cx, cy, labelRadius * 0.9, cx, cy, discRadius);
  body.addColorStop(0, mixHex(base, '#ffffff', 0.09));
  body.addColorStop(0.55, base);
  body.addColorStop(0.93, mixHex(base, '#ffffff', 0.05));
  body.addColorStop(1, mixHex(base, '#000000', 0.55));
  ctx.fillStyle = body;
  ctx.fill();
  ctx.restore();

  if (ringWidth <= 2) return;

  // Clip to the annulus so grooves never bleed onto the label.
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, discRadius, 0, TAU);
  ctx.arc(cx, cy, labelRadius, 0, TAU, true);
  ctx.clip('evenodd');

  const step = Math.max(1.4, size * 0.0026);
  for (let r = labelRadius + step; r < discRadius; r += step) {
    const shimmer = 0.04 + rng() * 0.14;
    ctx.lineWidth = Math.max(0.5, step * 0.34);
    ctx.strokeStyle = `rgba(255,255,255,${(shimmer * contrast).toFixed(4)})`;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = `rgba(0,0,0,${(shimmer * contrast * 1.3).toFixed(4)})`;
    ctx.beginPath();
    ctx.arc(cx, cy, r + step * 0.5, 0, TAU);
    ctx.stroke();
  }

  // Wider "silent" bands between tracks — they read as real pressing detail.
  const bands = 2 + Math.floor(rng() * 3);
  for (let i = 0; i < bands; i += 1) {
    const r = labelRadius + (0.12 + rng() * 0.8) * ringWidth;
    ctx.lineWidth = Math.max(1, ringWidth * 0.03);
    ctx.strokeStyle = `rgba(255,255,255,${(0.1 + rng() * 0.1) * contrast})`;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.stroke();
  }

  // Run-out spiral + scratches. These break the rotational symmetry, which is
  // what actually makes the spin readable once the ring is in motion.
  const seed = rng() * TAU;
  ctx.lineWidth = Math.max(0.8, size * 0.0016);
  ctx.strokeStyle = `rgba(255,255,255,${0.16 * contrast})`;
  ctx.beginPath();
  for (let i = 0; i <= 180; i += 1) {
    const t = i / 180;
    const a = seed + t * TAU;
    const r = labelRadius + t * ringWidth;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  const scratches = 10 + Math.floor(rng() * 10);
  for (let i = 0; i < scratches; i += 1) {
    const r = labelRadius + rng() * ringWidth;
    const a0 = rng() * TAU;
    const span = 0.04 + rng() * 0.3;
    ctx.lineWidth = Math.max(0.5, size * (0.0008 + rng() * 0.0014));
    ctx.strokeStyle = `rgba(255,255,255,${(0.05 + rng() * 0.14) * contrast})`;
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a0 + span);
    ctx.stroke();
  }
  ctx.restore();

  // Inner lip shadow where the label is glued on.
  ctx.save();
  const lip = ctx.createRadialGradient(cx, cy, labelRadius, cx, cy, labelRadius + ringWidth * 0.16);
  lip.addColorStop(0, 'rgba(0,0,0,0.55)');
  lip.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = lip;
  ctx.beginPath();
  ctx.arc(cx, cy, labelRadius + ringWidth * 0.16, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function labelBox(layout, y0, y1) {
  const r = layout.labelRadius;
  return {
    x: layout.lcx - r,
    y: layout.lcy + y0 * r,
    w: r * 2,
    h: Math.max(1, (y1 - y0) * r),
  };
}

function elementFont(target, el, sizePx) {
  target.font = buildFont(sizePx, el.weight, el.italic, fontStack(el.font));
  target.textBaseline = 'middle';
  target.textAlign = 'center';
}

/** Uniform font size for a block of lines, each with its own width budget. */
function fitLines(ctx, el, lines, basePx, maxWidths) {
  let size = basePx;
  for (let i = 0; i < lines.length; i += 1) {
    const measure = (px) => {
      elementFont(ctx, el, px);
      return measureTracked(ctx, lines[i], (el.tracking || 0) * px);
    };
    size = Math.min(size, fitFontSize(measure, maxWidths[i], basePx, basePx * 0.3));
  }
  return size;
}

function drawArcElement(ctx, el, slot, layout, size) {
  const R = layout.labelRadius;
  const text = transformText(el.text, el.uppercase);
  if (!text.trim()) return;
  const arcRadius = (el.radius ?? slot.radius) * R + (el.dy || 0) * R;
  const basePx = Math.max(2, (el.size || 0.1) * R);
  const maxSweep = el.maxSweep ?? slot.maxSweep ?? 3.4;
  const chars = Array.from(text);

  const measure = (px) => {
    elementFont(ctx, el, px);
    return measureTracked(ctx, text, (el.tracking || 0) * px);
  };
  const px = fitFontSize(measure, arcRadius * maxSweep, basePx, basePx * 0.3);
  const tracking = (el.tracking || 0) * px;

  elementFont(ctx, el, px);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const flip = el.flip ?? slot.flip;
  const centerAngle = flip ? Math.PI / 2 : -Math.PI / 2;
  const { items } = arcTextLayout(widths, { radius: arcRadius, tracking, centerAngle, flip });

  const box = labelBox(layout, -1, 1);
  paintShape(ctx, size, el.paint, box, (target) => {
    elementFont(target, el, px);
    for (let i = 0; i < items.length; i += 1) {
      target.save();
      target.translate(items[i].x, items[i].y);
      target.rotate(items[i].rotation);
      target.fillText(chars[i], 0, 0);
      target.restore();
    }
  });
}

function drawLineElement(ctx, el, slot, layout, size) {
  const R = layout.labelRadius;
  const text = transformText(el.text, el.uppercase);
  if (!text.trim()) return;
  const y = (el.y ?? slot.y) + (el.dy || 0);
  const x = (el.dx || 0) * R;
  const basePx = Math.max(2, (el.size || 0.1) * R);
  const maxWidth = 2 * R * chordHalfWidth(clamp(y, -0.98, 0.98)) * 0.9;
  const px = fitLines(ctx, el, [text], basePx, [maxWidth]);
  const box = labelBox(layout, y - (px / R) * 0.7, y + (px / R) * 0.7);
  paintShape(ctx, size, el.paint, box, (target) => {
    elementFont(target, el, px);
    drawTrackedText(target, text, x, y * R, (el.tracking || 0) * px);
  });
}

function drawBlockElement(ctx, el, slot, layout, size) {
  const R = layout.labelRadius;
  let lines = splitLines(el.text, el.maxLines ?? 8);
  lines = numberTracks(lines, { numbered: el.numbered, prefix: el.prefix });
  lines = lines.map((line) => transformText(line, el.uppercase));
  if (!lines.length) return;

  const basePx = Math.max(2, (el.size || 0.08) * R);
  const lh = (el.lineHeight ?? slot.lineHeight ?? 1.45) * basePx;
  const top = (el.y ?? slot.y) * R + (el.dy || 0) * R;
  const maxWidths = lines.map((_, i) => {
    const yNorm = clamp((top + i * lh) / R, -0.98, 0.98);
    return 2 * R * chordHalfWidth(yNorm) * 0.88;
  });
  const px = fitLines(ctx, el, lines, basePx, maxWidths);
  const lineHeight = (el.lineHeight ?? slot.lineHeight ?? 1.45) * px;
  const bottom = top + (lines.length - 1) * lineHeight;
  const box = labelBox(layout, top / R - 0.05, bottom / R + 0.08);
  const x = (el.dx || 0) * R;

  paintShape(ctx, size, el.paint, box, (target) => {
    elementFont(target, el, px);
    for (let i = 0; i < lines.length; i += 1) {
      drawTrackedText(target, lines[i], x, top + i * lineHeight, (el.tracking || 0) * px);
    }
  });
}

function drawSideElement(ctx, el, slot, layout, size) {
  const R = layout.labelRadius;
  const lines = splitLines(el.text, el.maxLines ?? 5).map((line) => transformText(line, el.uppercase));
  if (!lines.length) return;

  const side = slot.side;
  const xNorm = clamp((el.x ?? slot.x) + (el.dx || 0), 0.2, 0.95);
  const basePx = Math.max(2, (el.size || 0.07) * R);
  const maxWidth = 2 * R * chordHalfWidth(xNorm) * 0.82;
  const px = fitLines(ctx, el, lines, basePx, lines.map(() => maxWidth));
  const lineHeight = (el.lineHeight ?? 1.3) * px;
  const offsets = stackOffsets(lines.length, lineHeight);
  const box = {
    x: side < 0 ? layout.lcx - xNorm * R - px : layout.lcx + xNorm * R - lineHeight * lines.length,
    y: layout.lcy - R * 0.7,
    w: Math.max(1, px + lineHeight * lines.length),
    h: R * 1.4,
  };

  paintShape(ctx, size, el.paint, box, (target) => {
    target.save();
    target.translate(side * xNorm * R, (el.dy || 0) * R);
    target.rotate((side * Math.PI) / 2);
    elementFont(target, el, px);
    for (let i = 0; i < lines.length; i += 1) {
      drawTrackedText(target, lines[i], 0, offsets[i], (el.tracking || 0) * px);
    }
    target.restore();
  });
}

function drawLabelText(ctx, config, layout) {
  const size = layout.layerSize;
  ctx.save();
  ctx.translate(layout.lcx, layout.lcy);
  for (const key of TEXT_KEYS) {
    const el = config.text && config.text[key];
    const slot = SLOT_DEFS[key];
    if (!el || !slot || el.hidden) continue;
    if (slot.kind === 'arc') drawArcElement(ctx, el, slot, layout, size);
    else if (slot.kind === 'line') drawLineElement(ctx, el, slot, layout, size);
    else if (slot.kind === 'block') drawBlockElement(ctx, el, slot, layout, size);
    else if (slot.kind === 'side') drawSideElement(ctx, el, slot, layout, size);
  }
  ctx.restore();
}

function drawLabelDisc(ctx, config, layout) {
  const { lcx: cx, lcy: cy, labelRadius, layerSize: size } = layout;
  const paint = (config.vinyl && config.vinyl.label) || { mode: 'solid', color: '#e8dcc3' };
  const box = { x: cx - labelRadius, y: cy - labelRadius, w: labelRadius * 2, h: labelRadius * 2 };

  paintShape(ctx, size, paint, box, (target) => {
    target.beginPath();
    target.arc(cx, cy, labelRadius, 0, TAU);
    target.fill();
  });

  // Paper grain + a soft dome so the label does not read as flat vector art.
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, labelRadius, 0, TAU);
  ctx.clip();
  const dome = ctx.createRadialGradient(
    cx - labelRadius * 0.3, cy - labelRadius * 0.35, labelRadius * 0.1,
    cx, cy, labelRadius,
  );
  dome.addColorStop(0, 'rgba(255,255,255,0.14)');
  dome.addColorStop(0.65, 'rgba(255,255,255,0)');
  dome.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = dome;
  ctx.fillRect(cx - labelRadius, cy - labelRadius, labelRadius * 2, labelRadius * 2);
  ctx.restore();

  const ringAlpha = clamp(config.vinyl?.labelRing ?? 0.35, 0, 1);
  if (ringAlpha > 0) {
    ctx.save();
    ctx.strokeStyle = withAlpha('#000000', ringAlpha * 0.5);
    ctx.lineWidth = Math.max(1, layout.size * 0.0022);
    ctx.beginPath();
    ctx.arc(cx, cy, labelRadius * 0.94, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }
}

function drawSpindleHole(ctx, config, layout) {
  const { lcx: cx, lcy: cy, holeRadius, labelRadius } = layout;
  ctx.save();
  const impression = ctx.createRadialGradient(cx, cy, holeRadius, cx, cy, holeRadius * 2.4);
  impression.addColorStop(0, 'rgba(0,0,0,0.4)');
  impression.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = impression;
  ctx.beginPath();
  ctx.arc(cx, cy, holeRadius * 2.4, 0, TAU);
  ctx.fill();

  ctx.fillStyle = (config.vinyl && config.vinyl.holeColor) || '#0a0a0a';
  ctx.beginPath();
  ctx.arc(cx, cy, holeRadius, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = Math.max(0.6, labelRadius * 0.006);
  ctx.beginPath();
  ctx.arc(cx, cy, holeRadius, Math.PI * 0.15, Math.PI * 0.95);
  ctx.stroke();
  ctx.restore();
}

export function buildRotatingLayer(config, size, layout = computeLayout(size, config)) {
  const canvas = createCanvas(layout.layerSize, layout.layerSize);
  const ctx = ctxOf(canvas);
  drawVinylRing(ctx, layout, config);
  drawLabelDisc(ctx, config, layout);
  drawLabelText(ctx, config, layout);
  drawSpindleHole(ctx, config, layout);
  return canvas;
}

/* ------------------------------------------------------------------ *
 * Static layer: light that stays put while the record turns
 * ------------------------------------------------------------------ */

export function buildStaticLayer(config, size, layout = computeLayout(size, config)) {
  const canvas = createCanvas(size, size);
  const ctx = ctxOf(canvas);
  const sheen = clamp(config.vinyl?.sheen ?? 0.5, 0, 1);
  if (sheen <= 0) {
    drawVignette(ctx, config, size);
    return canvas;
  }

  const { cx, cy, discRadius } = layout;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, discRadius, 0, TAU);
  ctx.clip();
  ctx.globalCompositeOperation = 'lighter';

  const hot = ctx.createRadialGradient(
    cx - discRadius * 0.45, cy - discRadius * 0.5, 0,
    cx - discRadius * 0.45, cy - discRadius * 0.5, discRadius * 1.15,
  );
  hot.addColorStop(0, `rgba(255,255,255,${0.24 * sheen})`);
  hot.addColorStop(0.45, `rgba(255,255,255,${0.05 * sheen})`);
  hot.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = hot;
  ctx.fillRect(0, 0, size, size);

  const bounce = ctx.createLinearGradient(cx + discRadius * 0.2, cy + discRadius, cx + discRadius, cy);
  bounce.addColorStop(0, `rgba(190,215,255,${0.14 * sheen})`);
  bounce.addColorStop(1, 'rgba(190,215,255,0)');
  ctx.fillStyle = bounce;
  ctx.fillRect(0, 0, size, size);
  ctx.restore();

  // Rim light only exists when the disc edge is actually inside the frame.
  if (!layout.fullBleed) {
    ctx.save();
    ctx.strokeStyle = `rgba(255,255,255,${0.18 * sheen})`;
    ctx.lineWidth = Math.max(1, size * 0.0018);
    ctx.beginPath();
    ctx.arc(cx, cy, discRadius - ctx.lineWidth / 2, Math.PI * 1.05, Math.PI * 1.75);
    ctx.stroke();
    ctx.restore();
  }

  drawVignette(ctx, config, size);
  return canvas;
}

/* ------------------------------------------------------------------ *
 * Frame composition (motion blur)
 * ------------------------------------------------------------------ */

function drawRotatedLayer(target, layer, layout, angle, wob) {
  target.save();
  target.translate(layout.cx + wob.dx, layout.cy + wob.dy);
  target.rotate(angle);
  target.scale(wob.sx, wob.sy);
  target.drawImage(layer, -layout.lcx, -layout.lcy);
  target.restore();
}

function wobbleOptions(config, layout, intensity) {
  const amount = clamp(config.physics?.wobble ?? 0.4, 0, 1);
  return {
    intensity,
    offset: amount * layout.size * 0.006,
    warp: amount * 0.012,
  };
}

function drawDiscShadow(ctx, config, layout) {
  const strength = clamp(config.vinyl?.shadow ?? 0.55, 0, 1);
  // Nothing to cast a shadow onto once the record covers the whole square.
  if (strength <= 0 || layout.fullBleed) return;
  const { cx, cy, discRadius } = layout;
  ctx.save();
  const g = ctx.createRadialGradient(cx, cy + discRadius * 0.06, discRadius * 0.8, cx, cy + discRadius * 0.09, discRadius * 1.2);
  g.addColorStop(0, `rgba(0,0,0,${0.55 * strength})`);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, layout.size, layout.size);
  ctx.restore();
}

/**
 * Compose one frame. Blur samples are accumulated additively (`lighter`) into a
 * scratch buffer with alpha 1/N, which is an exact average of the premultiplied
 * samples — a plain source-over stack would over-weight the last sample.
 */
export function composeFrame(ctx, state) {
  const { rotating, staticLayer, layout, config, angle, omega, fps, size, buffer } = state;
  drawBackground(ctx, config, size);
  drawDiscShadow(ctx, config, layout);

  const target = config.physics?.rpm ? (config.physics.rpm * TAU) / 60 : 0;
  const intensity = target > 0 ? clamp(Math.abs(omega) / target, 0, 1) : 0;
  const wobOpts = wobbleOptions(config, layout, intensity);

  const arc = motionBlurArc(omega, fps, config.physics?.shutter ?? 0.55) * clamp(config.physics?.blur ?? 1, 0, 3);
  const samples = blurSampleCount(arc, config.physics?.blurQuality ?? 1);

  if (samples <= 1) {
    drawRotatedLayer(ctx, rotating, layout, angle, wobbleState(angle, wobOpts));
  } else {
    const bctx = ctxOf(buffer);
    bctx.setTransform(1, 0, 0, 1, 0, 0);
    bctx.globalCompositeOperation = 'source-over';
    bctx.globalAlpha = 1;
    bctx.clearRect(0, 0, size, size);
    bctx.globalCompositeOperation = 'lighter';
    bctx.globalAlpha = 1 / samples;
    const angles = blurSampleAngles(angle, arc, samples);
    for (let i = 0; i < angles.length; i += 1) {
      drawRotatedLayer(bctx, rotating, layout, angles[i], wobbleState(angles[i], wobOpts));
    }
    bctx.globalAlpha = 1;
    bctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(buffer, 0, 0);
  }

  ctx.drawImage(staticLayer, 0, 0);
  return { samples, arc, intensity };
}

/* ------------------------------------------------------------------ *
 * Engine
 * ------------------------------------------------------------------ */

export function createVinylEngine(canvas, initialConfig, options = {}) {
  let config = initialConfig;
  let size = canvas.width || options.size || 1080;
  let layout = computeLayout(size, config);
  let rotating = null;
  let staticLayer = null;
  let buffer = null;
  let raf = 0;
  let last = 0;
  let lastStats = { samples: 1, arc: 0, intensity: 0 };

  const physics = new VinylPhysics({
    rpm: config.physics?.rpm,
    spinUp: config.physics?.spinUp,
    spinDown: config.physics?.spinDown,
  });

  const ctx = ctxOf(canvas);
  const onFrame = options.onFrame || null;
  const fps = options.fps || 60;

  function rebuild() {
    canvas.width = size;
    canvas.height = size;
    layout = computeLayout(size, config);
    rotating = buildRotatingLayer(config, size, layout);
    staticLayer = buildStaticLayer(config, size, layout);
    buffer = createCanvas(size, size);
    physics.configure({
      rpm: config.physics?.rpm,
      spinUp: config.physics?.spinUp,
      spinDown: config.physics?.spinDown,
    });
  }

  /**
   * Draw one frame at an explicit angle.
   *
   * `fps` sets the shutter interval the motion blur is computed against, so an
   * exporter must pass its own frame rate — blurring a 25fps clip as if it were
   * 60fps under-smears it and the result strobes.
   */
  function drawAt(angle, omega, fps = options.fps || 60) {
    lastStats = composeFrame(ctx, {
      rotating, staticLayer, layout, config, size, buffer, angle, omega, fps,
    });
    return lastStats;
  }

  function render() {
    return drawAt(physics.angle, physics.omega);
  }

  function tick(now) {
    raf = requestAnimationFrame(tick);
    const dt = last ? (now - last) / 1000 : 1 / 60;
    last = now;
    physics.update(dt);
    render();
    if (onFrame) onFrame(physics, lastStats);
  }

  rebuild();
  render();

  return {
    physics,
    get canvas() { return canvas; },
    get layout() { return layout; },
    get stats() { return lastStats; },
    get config() { return config; },
    setConfig(next) {
      config = next;
      rebuild();
      render();
    },
    setSize(next) {
      size = Math.max(64, Math.round(next));
      rebuild();
      render();
    },
    drawAt,
    render,
    start() {
      if (raf) return;
      last = 0;
      raf = requestAnimationFrame(tick);
    },
    stop() {
      if (!raf) return;
      cancelAnimationFrame(raf);
      raf = 0;
    },
    destroy() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      rotating = null;
      staticLayer = null;
      buffer = null;
    },
  };
}
