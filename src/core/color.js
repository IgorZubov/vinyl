import { clamp, createCanvas } from './util.js';

/**
 * A paint is `{ mode: 'solid' | 'gradient', color, from, to, angle }`.
 * Gradients are two-stop linear gradients described by an angle in degrees
 * (0 = left→right, 90 = top→bottom).
 */

export function normalizePaint(paint) {
  const mode = paint && paint.mode === 'gradient' ? 'gradient' : 'solid';
  return {
    mode,
    color: (paint && paint.color) || '#ffffff',
    from: (paint && paint.from) || '#ffffff',
    to: (paint && paint.to) || '#888888',
    angle: clamp(Number(paint && paint.angle) || 0, -360, 360),
  };
}

/**
 * Endpoints of a linear gradient covering `box` at `angleDeg`.
 * The gradient line is long enough that both stops reach the box corners.
 */
export function gradientEndpoints(box, angleDeg) {
  const angle = (angleDeg * Math.PI) / 180;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const length = Math.abs(box.w * cos) + Math.abs(box.h * sin);
  const dx = (cos * length) / 2;
  const dy = (sin * length) / 2;
  return { x0: cx - dx, y0: cy - dy, x1: cx + dx, y1: cy + dy };
}

export function createGradient(ctx, paint, box) {
  const { x0, y0, x1, y1 } = gradientEndpoints(box, paint.angle || 0);
  const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
  gradient.addColorStop(0, paint.from);
  gradient.addColorStop(1, paint.to);
  return gradient;
}

/** Resolve a paint to a canvas fillStyle in the *current* user space. */
export function resolvePaint(ctx, paint, box) {
  if (!paint || paint.mode !== 'gradient') return (paint && paint.color) || '#ffffff';
  return createGradient(ctx, paint, box);
}

/**
 * Fill an arbitrary shape with a paint.
 *
 * Solid paints go straight through. Gradient paints are drawn as a white mask
 * on a scratch canvas and then tinted with `source-in`, which keeps the
 * gradient anchored to the label instead of rotating with every glyph of arc
 * text (canvas gradients are otherwise baked with the CTM at fill time).
 */
export function paintShape(ctx, canvasSize, paint, box, drawFn) {
  if (!paint || paint.mode !== 'gradient') {
    ctx.fillStyle = (paint && paint.color) || '#ffffff';
    drawFn(ctx);
    return;
  }
  const scratch = createCanvas(canvasSize, canvasSize);
  const sctx = scratch.getContext('2d');
  const m = ctx.getTransform();
  sctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
  sctx.fillStyle = '#ffffff';
  drawFn(sctx);
  sctx.setTransform(1, 0, 0, 1, 0, 0);
  sctx.globalCompositeOperation = 'source-in';
  sctx.fillStyle = createGradient(sctx, paint, box);
  sctx.fillRect(0, 0, canvasSize, canvasSize);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(scratch, 0, 0);
  ctx.restore();
}

export function hexToRgb(hex) {
  let value = String(hex || '').trim().replace('#', '');
  if (value.length === 3) value = value.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(value)) return { r: 0, g: 0, b: 0 };
  const int = parseInt(value, 16);
  return { r: (int >> 16) & 255, g: (int >> 8) & 255, b: int & 255 };
}

export function rgbToHex(r, g, b) {
  const to = (v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

/** Relative luminance (0..1), used to pick readable defaults. */
export function luminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

export function mixHex(a, b, t) {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  return rgbToHex(
    ca.r + (cb.r - ca.r) * t,
    ca.g + (cb.g - ca.g) * t,
    ca.b + (cb.b - ca.b) * t,
  );
}

export function withAlpha(hex, alpha) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${clamp(alpha, 0, 1)})`;
}
