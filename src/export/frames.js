import { TAU } from '../core/physics.js';
import { clamp } from '../core/util.js';

/**
 * Plan a seamlessly looping capture.
 *
 * Every exported clip covers a whole number of revolutions, so the last frame
 * hands off to the first with no visible jump. The requested duration is
 * therefore snapped to the nearest exact revolution count.
 */
export function planLoop(options = {}) {
  const rpm = clamp(Number(options.rpm) || 100 / 3, 1, 300);
  const fps = clamp(Math.round(Number(options.fps) || 30), 1, 120);
  const revolutionsPerSecond = rpm / 60;

  let revolutions = Math.round(Number(options.revolutions) || 0);
  if (!(revolutions > 0)) {
    const duration = clamp(Number(options.duration) || 3, 0.2, 120);
    revolutions = Math.max(1, Math.round(duration * revolutionsPerSecond));
  }

  const exactDuration = revolutions / revolutionsPerSecond;
  const frames = Math.max(2, Math.round(exactDuration * fps));
  const angleStep = (revolutions * TAU) / frames;

  return {
    rpm,
    fps,
    frames,
    revolutions,
    angleStep,
    // Angular velocity the motion blur should assume for this cadence.
    omega: angleStep * fps,
    duration: frames / fps,
    frameDelaySeconds: 1 / fps,
    effectiveRpm: ((angleStep * fps) / TAU) * 60,
  };
}

export function frameAngle(plan, index) {
  return (index * plan.angleStep) % TAU;
}

/**
 * Render every frame of the plan, handing each one to `onFrame`. Yields to the
 * event loop between frames so the editor stays responsive during long jobs.
 */
export async function renderLoop({ engine, plan, onFrame, onProgress, signal }) {
  for (let i = 0; i < plan.frames; i += 1) {
    if (signal && signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
    engine.drawAt(frameAngle(plan, i), plan.omega, plan.fps);
    await onFrame(engine.canvas, i);
    if (onProgress) onProgress((i + 1) / plan.frames, i + 1, plan.frames);
    if (i % 4 === 3) await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function slugify(value, fallback = 'vinyl') {
  const slug = String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_-]+/g, '-')
    .slice(0, 48);
  return slug || fallback;
}
