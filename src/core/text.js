import { clamp } from './util.js';

/**
 * Typography helpers. The layout maths is kept pure (no canvas) so it can be
 * unit-tested with a stubbed measuring function.
 */

export function buildFont(sizePx, weight, italic, stack) {
  return `${italic ? 'italic ' : ''}${weight || 400} ${Math.max(1, sizePx)}px ${stack}`;
}

export function transformText(text, uppercase) {
  const value = String(text ?? '');
  return uppercase ? value.toLocaleUpperCase() : value;
}

/**
 * Place glyphs along a circular arc.
 *
 * `centerAngle` is in radians; -PI/2 is the top of the circle, PI/2 the bottom.
 * `flip` reverses the sweep so bottom-arc text still reads left→right with the
 * glyph tops pointing at the centre.
 */
export function arcTextLayout(widths, options = {}) {
  const radius = options.radius || 1;
  const tracking = options.tracking || 0;
  const centerAngle = options.centerAngle ?? -Math.PI / 2;
  const dir = options.flip ? -1 : 1;
  const count = widths.length;
  const totalWidth = widths.reduce((sum, w) => sum + w, 0) + tracking * Math.max(0, count - 1);
  const totalAngle = totalWidth / radius;
  const items = [];
  let cursor = centerAngle - (dir * totalAngle) / 2;
  for (let i = 0; i < count; i += 1) {
    const sweep = widths[i] / radius;
    const angle = cursor + (dir * sweep) / 2;
    items.push({
      angle,
      rotation: options.flip ? angle - Math.PI / 2 : angle + Math.PI / 2,
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
    });
    cursor += dir * (sweep + tracking / radius);
  }
  return { items, totalAngle, totalWidth };
}

/**
 * Largest font size (<= startSize) whose measured width fits `maxWidth`.
 * `measureAt(size)` must be monotonically increasing in `size`.
 */
export function fitFontSize(measureAt, maxWidth, startSize, minSize = 1) {
  if (!(maxWidth > 0) || !(startSize > 0)) return minSize;
  if (measureAt(startSize) <= maxWidth) return startSize;
  let lo = minSize;
  let hi = startSize;
  for (let i = 0; i < 26; i += 1) {
    const mid = (lo + hi) / 2;
    if (measureAt(mid) <= maxWidth) lo = mid;
    else hi = mid;
  }
  return Math.max(minSize, lo);
}

/** Measure a string, honouring manual letter tracking in px. */
export function measureTracked(ctx, text, tracking) {
  const chars = Array.from(text);
  if (!chars.length) return 0;
  if (!tracking) return ctx.measureText(text).width;
  let total = tracking * (chars.length - 1);
  for (const ch of chars) total += ctx.measureText(ch).width;
  return total;
}

/** Draw a single line centred on (x, y), applying manual tracking if needed. */
export function drawTrackedText(ctx, text, x, y, tracking) {
  if (!tracking) {
    ctx.textAlign = 'center';
    ctx.fillText(text, x, y);
    return;
  }
  const chars = Array.from(text);
  const total = measureTracked(ctx, text, tracking);
  ctx.textAlign = 'left';
  let cursor = x - total / 2;
  for (const ch of chars) {
    ctx.fillText(ch, cursor, y);
    cursor += ctx.measureText(ch).width + tracking;
  }
  ctx.textAlign = 'center';
}

/** Vertical offsets for a block of `count` lines centred on 0. */
export function stackOffsets(count, lineHeight, anchor = 'center') {
  const offsets = [];
  const start = anchor === 'top' ? 0 : -((count - 1) * lineHeight) / 2;
  for (let i = 0; i < count; i += 1) offsets.push(start + i * lineHeight);
  return offsets;
}

export function numberTracks(lines, options = {}) {
  if (!options.numbered) return lines.slice();
  const prefix = options.prefix ? String(options.prefix) : '';
  const pad = lines.length > 9 ? 2 : 1;
  return lines.map((line, i) => `${prefix}${String(i + 1).padStart(pad, '0')}. ${line}`);
}

export function clampTracking(value) {
  return clamp(Number(value) || 0, -0.2, 1);
}
