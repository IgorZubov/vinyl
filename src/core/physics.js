import { clamp } from './util.js';

export const TAU = Math.PI * 2;

export function rpmToOmega(rpm) {
  return (rpm * TAU) / 60;
}

export function omegaToRpm(omega) {
  return (omega * 60) / TAU;
}

/**
 * Turntable spin-up / coast-down.
 *
 * The platter is modelled as a first-order system: the motor pulls the angular
 * velocity toward the target with time constant `spinUp`, and friction pulls it
 * back to zero with time constant `spinDown`. Both times are "time to ~95% of
 * the way there", which is what a user actually dials in.
 */
export class VinylPhysics {
  constructor(options = {}) {
    this.rpm = options.rpm ?? 100 / 3;
    this.spinUp = options.spinUp ?? 1.2;
    this.spinDown = options.spinDown ?? 2.6;
    this.angle = 0;
    this.omega = 0;
    this.powered = false;
  }

  configure(options = {}) {
    if (options.rpm !== undefined) this.rpm = options.rpm;
    if (options.spinUp !== undefined) this.spinUp = options.spinUp;
    if (options.spinDown !== undefined) this.spinDown = options.spinDown;
    return this;
  }

  get targetOmega() {
    return rpmToOmega(this.rpm);
  }

  /** 0 while stopped, 1 at nominal speed. Drives wobble + blur intensity. */
  get intensity() {
    const target = this.targetOmega;
    return target > 0 ? clamp(this.omega / target, 0, 1) : 0;
  }

  setPower(on) {
    this.powered = Boolean(on);
    return this;
  }

  toggle() {
    return this.setPower(!this.powered);
  }

  /** Jump straight to nominal speed (used by the deterministic exporters). */
  lock() {
    this.powered = true;
    this.omega = this.targetOmega;
    return this;
  }

  reset() {
    this.powered = false;
    this.omega = 0;
    this.angle = 0;
    return this;
  }

  update(dt) {
    const step = clamp(dt, 0, 0.1);
    const target = this.powered ? this.targetOmega : 0;
    const tau = this.powered ? this.spinUp : this.spinDown;
    // 3 time-constants ≈ 95%, so `tau` reads as "seconds to reach speed".
    const k = tau > 0 ? 1 - Math.exp((-step * 3) / tau) : 1;
    this.omega += (target - this.omega) * k;
    if (!this.powered && Math.abs(this.omega) < 1e-3) this.omega = 0;
    this.angle = (this.angle + this.omega * step) % TAU;
    if (this.angle < 0) this.angle += TAU;
    return this;
  }
}

/**
 * Once-per-revolution wobble from an off-centre spindle hole plus a dished
 * record. Both terms are pure functions of the rotation angle, so a full
 * revolution always loops seamlessly — which is what the GIF/MP4 exporters
 * rely on.
 */
export function wobbleState(angle, options = {}) {
  const intensity = clamp(options.intensity ?? 1, 0, 1);
  const offset = (options.offset || 0) * intensity;
  const warp = (options.warp || 0) * intensity;
  return {
    dx: Math.cos(angle) * offset,
    dy: Math.sin(angle) * offset * 0.45,
    sx: 1 + Math.sin(angle) * warp,
    sy: 1 + Math.cos(angle) * warp * 0.6,
  };
}

/** Angular smear of a single frame, i.e. the shutter arc, in radians. */
export function motionBlurArc(omega, fps, shutter = 0.5) {
  if (!(fps > 0)) return 0;
  return Math.abs(omega) * (clamp(shutter, 0, 4) / fps);
}

/**
 * How many samples to accumulate for a given smear. One sample below ~0.35°
 * keeps a stopped record perfectly crisp and readable.
 */
export function blurSampleCount(arcRad, quality = 1) {
  const degrees = (Math.abs(arcRad) * 180) / Math.PI;
  if (degrees < 0.35) return 1;
  const perSample = clamp(0.75 / clamp(quality, 0.25, 4), 0.12, 3);
  return clamp(Math.ceil(degrees / perSample), 2, 64);
}

/** Evenly spaced sample angles centred on `angle` covering the shutter arc. */
export function blurSampleAngles(angle, arcRad, samples) {
  if (samples <= 1) return [angle];
  const out = new Array(samples);
  const start = angle - arcRad / 2;
  const step = arcRad / (samples - 1);
  for (let i = 0; i < samples; i += 1) out[i] = start + step * i;
  return out;
}
