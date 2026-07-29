import { describe, it, expect } from 'vitest';
import { VinylPhysics, wobbleState, motionBlurArc, blurSampleCount, blurSampleAngles, rpmToOmega, omegaToRpm, TAU } from '../src/core/physics.js';

function run(physics, seconds, dt = 1 / 120) {
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i += 1) physics.update(dt);
  return physics;
}

describe('rpm conversion', () => {
  it('round-trips', () => {
    expect(omegaToRpm(rpmToOmega(33.333))).toBeCloseTo(33.333, 9);
  });

  it('maps 33⅓ RPM to one revolution per 1.8s', () => {
    expect(TAU / rpmToOmega(100 / 3)).toBeCloseTo(1.8, 9);
  });
});

describe('VinylPhysics spin-up', () => {
  it('starts stopped', () => {
    const p = new VinylPhysics();
    expect(p.omega).toBe(0);
    expect(p.intensity).toBe(0);
  });

  it('reaches ~95% of target after the configured spin-up time', () => {
    const p = new VinylPhysics({ rpm: 100 / 3, spinUp: 1.5 }).setPower(true);
    run(p, 1.5);
    expect(p.omega / p.targetOmega).toBeGreaterThan(0.94);
    expect(p.omega / p.targetOmega).toBeLessThan(1.0);
  });

  it('converges to the target and never overshoots', () => {
    const p = new VinylPhysics({ rpm: 45, spinUp: 0.8 }).setPower(true);
    run(p, 6);
    expect(p.omega).toBeCloseTo(p.targetOmega, 4);
    expect(p.omega).toBeLessThanOrEqual(p.targetOmega + 1e-9);
  });

  it('reports intensity between 0 and 1 throughout', () => {
    const p = new VinylPhysics({ spinUp: 1 }).setPower(true);
    for (let i = 0; i < 400; i += 1) {
      p.update(1 / 60);
      expect(p.intensity).toBeGreaterThanOrEqual(0);
      expect(p.intensity).toBeLessThanOrEqual(1);
    }
  });
});

describe('VinylPhysics coast-down', () => {
  it('settles at exactly zero so the still frame is crisp', () => {
    const p = new VinylPhysics({ spinDown: 2 }).lock();
    p.setPower(false);
    run(p, 8);
    expect(p.omega).toBe(0);
    expect(p.intensity).toBe(0);
  });

  it('takes longer to stop with a longer coast-down', () => {
    const fast = new VinylPhysics({ spinDown: 0.5 }).lock().setPower(false);
    const slow = new VinylPhysics({ spinDown: 5 }).lock().setPower(false);
    run(fast, 1);
    run(slow, 1);
    expect(slow.omega).toBeGreaterThan(fast.omega);
  });
});

describe('VinylPhysics angle', () => {
  it('stays wrapped into [0, TAU)', () => {
    const p = new VinylPhysics({ rpm: 78 }).lock();
    for (let i = 0; i < 2000; i += 1) {
      p.update(1 / 60);
      expect(p.angle).toBeGreaterThanOrEqual(0);
      expect(p.angle).toBeLessThan(TAU);
    }
  });

  it('advances exactly one revolution per 1.8s at 33⅓ RPM', () => {
    const p = new VinylPhysics({ rpm: 100 / 3 }).lock();
    run(p, 1.8, 1 / 1000);
    // Back at the top of the turn: either just under TAU or just past 0.
    expect(Math.min(p.angle, TAU - p.angle)).toBeLessThan(1e-6);
  });

  it('clamps absurd timesteps instead of teleporting', () => {
    const p = new VinylPhysics({ rpm: 100 / 3 }).lock();
    p.update(30);
    expect(p.angle).toBeLessThan(TAU);
  });

  it('reset() returns to a stopped, cued state', () => {
    const p = new VinylPhysics().lock();
    run(p, 1);
    p.reset();
    expect(p.angle).toBe(0);
    expect(p.omega).toBe(0);
    expect(p.powered).toBe(false);
  });
});

describe('wobbleState', () => {
  it('is exactly periodic over one revolution so loops are seamless', () => {
    const opts = { offset: 4, warp: 0.02, intensity: 1 };
    const a = wobbleState(0.7, opts);
    const b = wobbleState(0.7 + TAU, opts);
    expect(b.dx).toBeCloseTo(a.dx, 10);
    expect(b.dy).toBeCloseTo(a.dy, 10);
    expect(b.sx).toBeCloseTo(a.sx, 10);
    expect(b.sy).toBeCloseTo(a.sy, 10);
  });

  it('is neutral at zero intensity, keeping a stopped record centred', () => {
    const w = wobbleState(1.2, { offset: 10, warp: 0.5, intensity: 0 });
    expect(w.dx).toBe(0);
    expect(w.dy).toBe(0);
    expect(w.sx).toBe(1);
    expect(w.sy).toBe(1);
  });

  it('scales with intensity', () => {
    const half = wobbleState(0, { offset: 10, warp: 0, intensity: 0.5 });
    expect(half.dx).toBeCloseTo(5, 10);
  });
});

describe('motionBlurArc', () => {
  it('is zero when stopped', () => {
    expect(motionBlurArc(0, 30, 0.5)).toBe(0);
  });

  it('scales with angular velocity and shutter, inversely with fps', () => {
    expect(motionBlurArc(TAU, 30, 0.5)).toBeCloseTo(TAU / 60, 10);
    expect(motionBlurArc(TAU, 60, 0.5)).toBeCloseTo(TAU / 120, 10);
    expect(motionBlurArc(TAU, 30, 1)).toBeCloseTo(TAU / 30, 10);
  });

  it('guards against fps <= 0', () => {
    expect(motionBlurArc(TAU, 0, 0.5)).toBe(0);
  });
});

describe('blurSampleCount', () => {
  it('returns a single sample when stopped — the still must be readable', () => {
    expect(blurSampleCount(0)).toBe(1);
    expect(blurSampleCount(0.001)).toBe(1);
  });

  it('grows with the smear and is capped', () => {
    const small = blurSampleCount(0.05);
    const big = blurSampleCount(1.5);
    expect(big).toBeGreaterThan(small);
    expect(big).toBeLessThanOrEqual(64);
  });

  it('uses more samples at higher quality', () => {
    expect(blurSampleCount(0.5, 2)).toBeGreaterThan(blurSampleCount(0.5, 0.5));
  });
});

describe('blurSampleAngles', () => {
  it('returns the exact angle for a single sample', () => {
    expect(blurSampleAngles(1.23, 0.4, 1)).toEqual([1.23]);
  });

  it('spans the shutter arc and stays centred', () => {
    const angles = blurSampleAngles(0, 1, 5);
    expect(angles).toHaveLength(5);
    expect(angles[0]).toBeCloseTo(-0.5, 10);
    expect(angles[4]).toBeCloseTo(0.5, 10);
    const mean = angles.reduce((s, a) => s + a, 0) / angles.length;
    expect(mean).toBeCloseTo(0, 10);
  });
});
