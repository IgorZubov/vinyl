import { describe, it, expect } from 'vitest';
import { planLoop, frameAngle, slugify } from '../src/export/frames.js';
import { TAU } from '../src/core/physics.js';

describe('planLoop', () => {
  it('covers a whole number of revolutions', () => {
    for (const duration of [1, 2, 3.4, 6, 10]) {
      const plan = planLoop({ rpm: 100 / 3, fps: 30, duration });
      expect(Number.isInteger(plan.revolutions)).toBe(true);
      expect(plan.revolutions).toBeGreaterThanOrEqual(1);
    }
  });

  it('closes the loop exactly: frames × step is a multiple of 2π', () => {
    const plan = planLoop({ rpm: 45, fps: 25, duration: 4 });
    const total = plan.frames * plan.angleStep;
    expect(total / TAU).toBeCloseTo(plan.revolutions, 9);
  });

  it('never repeats the first frame at the end', () => {
    const plan = planLoop({ rpm: 100 / 3, fps: 20, revolutions: 1 });
    const first = frameAngle(plan, 0);
    const last = frameAngle(plan, plan.frames - 1);
    expect(first).toBe(0);
    expect(last).toBeGreaterThan(0);
    expect(last).toBeLessThan(TAU);
    // The frame after the last one wraps back onto the first.
    expect(frameAngle(plan, plan.frames) % TAU).toBeCloseTo(0, 9);
  });

  it('snaps the duration to the nearest whole revolution', () => {
    const plan = planLoop({ rpm: 100 / 3, fps: 30, duration: 6 });
    // 33⅓ RPM → 1.8s per turn; 6s ≈ 3.33 turns → 3 turns → 5.4s
    expect(plan.revolutions).toBe(3);
    expect(plan.duration).toBeCloseTo(5.4, 2);
  });

  it('prefers an explicit revolution count over duration', () => {
    const plan = planLoop({ rpm: 100 / 3, fps: 20, revolutions: 2, duration: 30 });
    expect(plan.revolutions).toBe(2);
    expect(plan.duration).toBeCloseTo(3.6, 2);
  });

  it('reports an effective RPM close to the requested one', () => {
    const plan = planLoop({ rpm: 45, fps: 30, duration: 4 });
    expect(plan.effectiveRpm).toBeCloseTo(45, 0);
  });

  it('derives omega consistently with the frame cadence', () => {
    const plan = planLoop({ rpm: 78, fps: 24, revolutions: 1 });
    expect(plan.omega).toBeCloseTo(plan.angleStep * plan.fps, 9);
    expect(plan.omega).toBeGreaterThan(0);
  });

  it('always yields at least two frames', () => {
    const plan = planLoop({ rpm: 300, fps: 1, revolutions: 1 });
    expect(plan.frames).toBeGreaterThanOrEqual(2);
  });

  it('clamps hostile input', () => {
    const plan = planLoop({ rpm: -100, fps: 1e6, duration: 1e6 });
    expect(plan.rpm).toBeGreaterThanOrEqual(1);
    expect(plan.fps).toBeLessThanOrEqual(120);
    expect(Number.isFinite(plan.frames)).toBe(true);
  });

  it('defaults sensibly with no arguments', () => {
    const plan = planLoop();
    expect(plan.frames).toBeGreaterThan(1);
    expect(plan.revolutions).toBeGreaterThanOrEqual(1);
  });
});

describe('frameAngle', () => {
  it('advances monotonically inside one revolution', () => {
    const plan = planLoop({ rpm: 100 / 3, fps: 12, revolutions: 1 });
    for (let i = 1; i < plan.frames; i += 1) {
      expect(frameAngle(plan, i)).toBeGreaterThan(frameAngle(plan, i - 1));
    }
  });

  it('stays wrapped into [0, 2π)', () => {
    const plan = planLoop({ rpm: 45, fps: 30, revolutions: 3 });
    for (let i = 0; i < plan.frames; i += 1) {
      const angle = frameAngle(plan, i);
      expect(angle).toBeGreaterThanOrEqual(0);
      expect(angle).toBeLessThan(TAU);
    }
  });
});

describe('slugify', () => {
  it('produces a safe file name', () => {
    expect(slugify('Elena Voss — Midnight Signal')).toBe('elena-voss-midnight-signal');
    expect(slugify('  A/B  ')).toBe('ab');
  });

  it('falls back when nothing survives', () => {
    expect(slugify('///')).toBe('vinyl');
    expect(slugify('')).toBe('vinyl');
    expect(slugify(null, 'record')).toBe('record');
  });

  it('caps the length', () => {
    expect(slugify('x'.repeat(200)).length).toBeLessThanOrEqual(48);
  });
});
