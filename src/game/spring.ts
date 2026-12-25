export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function lerpAngle(a: number, b: number, t: number): number {
  return a + wrapAngle(b - a) * t;
}

/**
 * Second-order damped harmonic oscillator for angular joints.
 * Keeps every limb under crisp heroic control while adding organic lag,
 * follow-through, and momentum — avoiding ragdoll floppiness.
 */
export class SpringAngle {
  value: number;
  velocity = 0;

  constructor(initial = 0) {
    this.value = initial;
  }

  step(target: number, dt: number, stiffness: number, damping: number, maxVel = 24): number {
    const diff = wrapAngle(target - this.value);
    const accel = diff * stiffness - this.velocity * damping;
    this.velocity = clamp(this.velocity + accel * dt, -maxVel, maxVel);
    this.value = wrapAngle(this.value + this.velocity * dt);
    return this.value;
  }

  impulse(deltaVel: number, maxVel = 24): void {
    this.velocity = clamp(this.velocity + deltaVel, -maxVel, maxVel);
  }
}

export class Spring1D {
  value: number;
  velocity = 0;

  constructor(initial = 0) {
    this.value = initial;
  }

  step(target: number, dt: number, stiffness: number, damping: number, maxVel = 400): number {
    const diff = target - this.value;
    const accel = diff * stiffness - this.velocity * damping;
    this.velocity = clamp(this.velocity + accel * dt, -maxVel, maxVel);
    this.value += this.velocity * dt;
    return this.value;
  }

  impulse(deltaVel: number, maxVel = 400): void {
    this.velocity = clamp(this.velocity + deltaVel, -maxVel, maxVel);
  }
}
