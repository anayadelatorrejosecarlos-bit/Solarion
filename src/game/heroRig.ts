import { CapeSimulation } from './capePhysics';
import { PixelBuffer, mixRGB, packRGB } from './pixelBuffer';
import { SpringAngle, clamp, lerp, smoothstep } from './spring';
import { RGB, Vec2 } from './types';

// Sleek Homelander-inspired 2D comic pixel-art palette:
// Deep armored royal navy, radiant golden pauldrons/belt, crimson gauntlets & boots, slicked blonde hair!
const PALETTE_FRONT: Record<string, number> = {
  B: packRGB({ r: 52, g: 88, b: 162 }),  // navy armor highlight
  b: packRGB({ r: 24, g: 46, b: 104 }),  // deep royal navy midtone
  d: packRGB({ r: 12, g: 24, b: 58 }),   // dark navy shadow
  R: packRGB({ r: 214, g: 44, b: 58 }),  // crimson boot/gauntlet highlight
  r: packRGB({ r: 164, g: 24, b: 38 }),  // crimson midtone
  m: packRGB({ r: 102, g: 14, b: 26 }),  // deep crimson shadow
  G: packRGB({ r: 255, g: 228, b: 112 }),// gold eagle/belt highlight
  g: packRGB({ r: 226, g: 172, b: 44 }), // rich gold midtone
  y: packRGB({ r: 158, g: 108, b: 20 }), // gold shadow
  W: packRGB({ r: 244, g: 240, b: 232 }),// crisp white stripe accent
  S: packRGB({ r: 250, g: 206, b: 170 }),// skin highlight
  s: packRGB({ r: 224, g: 162, b: 126 }),// skin midtone
  c: packRGB({ r: 172, g: 112, b: 86 }), // skin shadow
  H: packRGB({ r: 250, g: 222, b: 118 }),// slicked golden-blonde highlight
  h: packRGB({ r: 216, g: 170, b: 64 }), // blonde midtone
  k: packRGB({ r: 152, g: 106, b: 32 }), // blonde shadow
  e: packRGB({ r: 24, g: 28, b: 46 }),   // stern eye
  E: packRGB({ r: 255, g: 248, b: 206 }),// blazing laser eye
};

// Deeper back-limb palette for instant crisp 2D silhouette readability
const PALETTE_BACK: Record<string, number> = {
  ...PALETTE_FRONT,
  B: packRGB({ r: 30, g: 56, b: 118 }),
  b: packRGB({ r: 16, g: 30, b: 74 }),
  d: packRGB({ r: 9, g: 16, b: 42 }),
  R: packRGB({ r: 164, g: 28, b: 42 }),
  r: packRGB({ r: 122, g: 18, b: 30 }),
  m: packRGB({ r: 78, g: 10, b: 20 }),
  G: packRGB({ r: 220, g: 178, b: 68 }),
  g: packRGB({ r: 174, g: 126, b: 28 }),
  S: packRGB({ r: 214, g: 160, b: 128 }),
  s: packRGB({ r: 178, g: 120, b: 92 }),
  c: packRGB({ r: 132, g: 82, b: 64 }),
};

// ---------------------------------------------------------------------------
// STYLIZED 16-BIT PIXEL-ART HERO (~25-26px tall, slim flat chest!)
// ---------------------------------------------------------------------------

// Slim flat athletic chest (5x6, NO barrel chest!) with gold pauldrons & red/white sash
const SPRITE_CHEST = [
  'GbBGg',
  'bBRWb',
  'bBRWb',
  'dbbBd',
  '.bbb.',
  '.dbd.',
];

// Trim pelvis with gold belt & royal navy hips (5x3)
const SPRITE_PELVIS = [
  'yGGGy',
  'gbbbg',
  '.b.b.',
];

// Compact stylized head with baked slicked-back golden-blonde hair (7x7)
const SPRITE_HEAD = [
  '.HHHHh.',
  'kHHHhh.',
  'khHHHh.',
  'khHHsh.',
  'kcSSes.',
  '.cSSss.',
  '..cSs..',
];

// Slim upper arm (3x5, pivot = shoulder center top)
const SPRITE_UPPER_ARM = [
  'GBG',
  'bBb',
  'bBb',
  'bbd',
  '.d.',
];

// Slim forearm + gold cuff + crimson fist (3x5, pivot = elbow center top)
const SPRITE_FOREARM = [
  'bBb',
  'bBb',
  'gGg',
  'mRr',
  '.r.',
];

// Slim navy thigh (3x6, pivot = hip center top)
const SPRITE_THIGH = [
  'BBb',
  'bBb',
  'bbd',
  'bbd',
  'dbd',
  '.d.',
];

// Crimson boot with gold trim cuff (3x6, pivot = knee center top)
const SPRITE_CALF = [
  'gGg',
  'mRr',
  'mRr',
  'mRr',
  'mrr',
  '.r.',
];

// Pointed crimson hero boot (5x2, pivot = ankle)
const SPRITE_FOOT = [
  'mRRRr',
  'mrrr.',
];

const OUTLINE_COLOR = packRGB({ r: 14, g: 12, b: 26 }, 255);
const LASER_RIM_COLOR = packRGB({ r: 255, g: 196, b: 118 }, 255);
const LASER_EDGE_FILL = packRGB({ r: 255, g: 146, b: 82 }, 255);

export interface HeroJoints {
  pelvis: Vec2;
  waist: Vec2;
  chest: Vec2;
  neck: Vec2;
  head: Vec2;
  leftEye: Vec2;
  rightEye: Vec2;
  collarL: Vec2;
  collarR: Vec2;
  shL: Vec2;
  elL: Vec2;
  haL: Vec2;
  shR: Vec2;
  elR: Vec2;
  haR: Vec2;
  hiL: Vec2;
  knL: Vec2;
  anL: Vec2;
  toL: Vec2;
  hiR: Vec2;
  knR: Vec2;
  anR: Vec2;
  toR: Vec2;
}

/**
 * Authentic flat 2D pixel-art superhero rig (Homelander-inspired sleek navy/gold/crimson suit).
 * Every body part moves independently via non-ragdoll damped spring oscillators,
 * paired with a bug-free Verlet spine cape.
 */
export class HeroRig {
  x: number;
  y: number;
  vx = 0;
  vy = 0;
  ax = 0;
  ay = 0;
  facing = 1;

  // Core posture springs
  torsoPitch = new SpringAngle(0);
  chestPitch = new SpringAngle(0);
  headAngle = new SpringAngle(0);
  bobOffset = 0;

  // Independent arm springs (0 = straight FORWARD past head, PI = hanging DOWN at sides)
  shFront = new SpringAngle(2.92);
  elFront = new SpringAngle(-0.32);
  shBack = new SpringAngle(3.24);
  elBack = new SpringAngle(-0.28);

  // Independent leg springs
  hipFront = new SpringAngle(-0.06);
  kneeFront = new SpringAngle(0.2);
  hipBack = new SpringAngle(0.14);
  kneeBack = new SpringAngle(0.64);

  // Heat-vision state
  laserPower = 0;
  laserTarget: Vec2 = { x: 200, y: 0 };

  cape: CapeSimulation;

  private scratch: PixelBuffer;
  private scratchSize = 96;
  lastOriginX = 0;
  lastOriginY = 0;

  joints: HeroJoints;

  private prevVx = 0;
  private prevVy = 0;
  private turnCooldown = 0;
  private stopSway = 0;
  private stopSwayVel = 0;
  private peakForwardVel = 0;

  constructor(startX: number, startY: number) {
    this.x = startX;
    this.y = startY;
    this.cape = new CapeSimulation(startX - 2, startY - 6);
    this.scratch = new PixelBuffer(this.scratchSize, this.scratchSize);
    this.joints = this.computeJoints();
  }

  getSilhouetteMask(): { mask: Uint8Array; size: number; ox: number; oy: number } {
    return { mask: this.scratch.mask, size: this.scratchSize, ox: this.lastOriginX, oy: this.lastOriginY };
  }

  reset(startX: number, startY: number): void {
    this.x = startX;
    this.y = startY;
    this.vx = 0;
    this.vy = 0;
    this.prevVx = 0;
    this.prevVy = 0;
    this.ax = 0;
    this.ay = 0;
    this.facing = 1;
    this.torsoPitch.value = 0;
    this.torsoPitch.velocity = 0;
    this.chestPitch.value = 0;
    this.chestPitch.velocity = 0;
    this.headAngle.value = 0;
    this.headAngle.velocity = 0;
    this.shFront.value = 2.92;
    this.elFront.value = -0.32;
    this.shBack.value = 3.24;
    this.elBack.value = -0.28;
    this.hipFront.value = -0.06;
    this.kneeFront.value = 0.2;
    this.hipBack.value = 0.14;
    this.kneeBack.value = 0.64;
    this.laserPower = 0;
    this.stopSway = 0;
    this.stopSwayVel = 0;
    this.peakForwardVel = 0;
    this.cape.reset(startX - 2, startY - 6);
    this.joints = this.computeJoints();
  }

  update(
    dt: number,
    time: number,
    aimWorld: Vec2,
    isBoosting: boolean,
    isFiring: boolean,
    windX: number
  ): void {
    const safeDt = Math.max(0.001, Math.min(dt, 0.033));
    this.laserTarget = aimWorld;
    this.laserPower = lerp(this.laserPower, isFiring ? 1 : 0, 1 - Math.exp(-safeDt * 16));

    const rawAx = (this.vx - this.prevVx) / safeDt;
    const rawAy = (this.vy - this.prevVy) / safeDt;
    const accSmooth = 1 - Math.exp(-safeDt * 6.5);
    this.ax = lerp(this.ax, clamp(rawAx, -1200, 1200), accSmooth);
    this.ay = lerp(this.ay, clamp(rawAy, -1200, 1200), accSmooth);
    this.prevVx = this.vx;
    this.prevVy = this.vy;

    const speed = Math.hypot(this.vx, this.vy);
    const speedNorm = smoothstep(0, 185, speed);
    const boostBlend = isBoosting ? smoothstep(20, 165, speed) : 0;

    // Clean 2D facing flip with hysteresis + cooldown + smooth spring continuity when turning
    if (this.turnCooldown > 0) this.turnCooldown = Math.max(0, this.turnCooldown - safeDt);
    const prevFacing = this.facing;
    const dxAim = aimWorld.x - this.x;
    if (this.turnCooldown <= 0) {
      if (isFiring && Math.abs(dxAim) > 22) {
        this.facing = dxAim >= 0 ? 1 : -1;
      } else if (Math.abs(this.vx) > 42) {
        this.facing = this.vx >= 0 ? 1 : -1;
      } else if (Math.abs(dxAim) > 48 && speed < 22) {
        this.facing = dxAim >= 0 ? 1 : -1;
      }
    }
    if (this.facing !== prevFacing) {
      this.turnCooldown = 0.2;
      // Gently reset torso/limb pitch through neutral so turning left<->right doesn't whip 180° in 1 frame
      this.torsoPitch.value *= -0.25;
      this.torsoPitch.velocity *= 0.2;
      this.chestPitch.value *= -0.25;
      this.chestPitch.velocity *= 0.2;
      this.headAngle.value *= -0.25;
      this.headAngle.velocity *= 0.2;
      this.stopSway *= -0.12;
      this.stopSwayVel *= 0.12;
      this.peakForwardVel *= 0.25;
      this.ax *= 0.25;
    }

    const f = this.facing;
    const forwardVel = this.vx * f;
    const climbVel = -this.vy;

    // Track peak forward speed so braking/stopping from high speed triggers an authentic forward inertial sway!
    if (forwardVel > this.peakForwardVel) {
      this.peakForwardVel = forwardVel;
    } else {
      this.peakForwardVel = Math.max(forwardVel, this.peakForwardVel - safeDt * 130);
    }

    const rawForwardAccel = rawAx * f;
    const brakingStrength =
      this.peakForwardVel > 85 && forwardVel > 8 && rawForwardAccel < -95
        ? smoothstep(95, 580, -rawForwardAccel) * smoothstep(75, 220, this.peakForwardVel)
        : 0;
    if (brakingStrength > 0.01) {
      // Drive upper body FORWARD along momentum (positive pitch = forward lean)
      this.stopSwayVel += brakingStrength * 11.2 * safeDt;
    }
    // Underdamped pendulum spring: pitches noticeably forward, gently overshoots upright, then settles!
    const swayAcc = -30 * this.stopSway - 6.0 * this.stopSwayVel;
    this.stopSwayVel += swayAcc * safeDt;
    this.stopSway = clamp(this.stopSway + this.stopSwayVel * safeDt, -0.28, 0.72);
    if (Math.abs(this.stopSway) < 0.002 && Math.abs(this.stopSwayVel) < 0.002) {
      this.stopSway = 0;
      this.stopSwayVel = 0;
    }

    const hoverAmt = 1 - speedNorm;
    const breathe = Math.sin(time * 2.1);
    const sway = Math.sin(time * 1.25 + 0.8);
    this.bobOffset = breathe * 1.15 * hoverAmt;

    // Continuous smooth torso pitch blending (ZERO abrupt if/else jumps!)
    const hoverTilt = clamp(forwardVel * 0.0045, -0.14, 0.18) + sway * 0.025;
    const horizSpeed = Math.abs(this.vx);
    // Horizontal flight lean + smooth vertical head-first dive ONLY when moving fast/diagonally down or boosting down!
    const rawFlightAngle = Math.atan2(this.vy, Math.max(36, horizSpeed));
    const headfirstDiveBlend =
      this.vy > 20
        ? clamp(
            smoothstep(28, 120, horizSpeed) * smoothstep(20, 140, this.vy) +
              boostBlend * smoothstep(35, 160, this.vy),
            0,
            1
          )
        : 0;
    const pureVerticalDescend =
      this.vy > 18 ? (1 - smoothstep(28, 95, horizSpeed)) * (1 - boostBlend) : 0;

    // For slow vertical descend: stay regal & upright (tiny forward look). For dive: pitch smoothly head-first!
    const cruiseTilt = lerp(
      clamp(Math.PI * 0.42 + rawFlightAngle * 0.62, -0.25, 1.52),
      clamp(Math.PI * 0.46 + rawFlightAngle * 0.96, -0.2, Math.PI * 0.92),
      headfirstDiveBlend
    );
    const boostTilt = clamp(Math.PI * 0.48 + rawFlightAngle * 1.0, -0.22, Math.PI * 0.96);

    const effectiveSpeedTilt = speedNorm * (1 - pureVerticalDescend * 0.88);
    let targetTorso = lerp(hoverTilt, cruiseTilt, effectiveSpeedTilt);
    targetTorso = lerp(targetTorso, boostTilt, boostBlend * 0.88);

    // Subtle forward tuck when accelerating + prominent forward momentum sway when braking/stopping!
    const forwardAccel = this.ax * f;
    targetTorso += clamp(forwardAccel * 0.00018, 0, 0.14) + this.stopSway * (1 - headfirstDiveBlend * 0.6);

    const recoilTilt = -0.08 * this.laserPower;
    const targetChest =
      targetTorso -
      0.05 * hoverAmt +
      breathe * 0.02 * hoverAmt +
      recoilTilt +
      this.stopSway * 0.28 * (1 - headfirstDiveBlend * 0.6);

    // Hover / slow vertical descend: hands at sides; Cruise / head-first dive: arms streamlined forward!
    const flyBlend = smoothstep(0.05, 0.48, effectiveSpeedTilt);
    let tShF = lerp(2.94 - sway * 0.05, 0.06, flyBlend);
    let tElF = lerp(-0.28 + breathe * 0.04, 0.04, flyBlend);
    let tShB = lerp(3.22 + sway * 0.04, 0.24 - boostBlend * 0.14, flyBlend);
    let tElB = lerp(-0.22 - breathe * 0.03, 0.08 - boostBlend * 0.05, flyBlend);

    // During calm vertical descend, slightly flare arms outward for majestic floating balance
    if (pureVerticalDescend > 0.01) {
      const descAmt = pureVerticalDescend * smoothstep(20, 120, this.vy);
      tShF -= 0.42 * descAmt;
      tShB -= 0.3 * descAmt;
      tElF += 0.18 * descAmt;
      tElB += 0.15 * descAmt;
    }

    // Arms counter-swing forward/down slightly while catching balance during a fast stop
    const brake = Math.max(smoothstep(260, 880, -forwardAccel), clamp(this.stopSway * 1.15, 0, 1));
    tShF += 0.32 * brake - this.stopSway * 0.42;
    tShB += 0.26 * brake - this.stopSway * 0.34;
    tElF -= 0.22 * brake;
    tElB -= 0.22 * brake;

    // Smooth continuous legs blending (legs trail slightly back as torso swings forward on stop)
    const flutterLeg = Math.sin(time * (4.8 + speedNorm * 6.5)) * 0.03 * effectiveSpeedTilt;
    let tHipF = lerp(-0.05 + sway * 0.025, -0.04 + flutterLeg, effectiveSpeedTilt * 0.95) - this.stopSway * 0.16;
    let tKneeF = lerp(0.16 + breathe * 0.03, 0.08 + Math.abs(flutterLeg) * 0.4, effectiveSpeedTilt * 0.95) + Math.max(0, this.stopSway) * 0.18;
    let tHipB = lerp(0.14 - sway * 0.03, 0.12 - flutterLeg, effectiveSpeedTilt * 0.95) + this.stopSway * 0.28;
    let tKneeB = lerp(0.56 + breathe * 0.04, Math.max(0.05, 0.22 - boostBlend * 0.16), effectiveSpeedTilt * 0.95) + Math.max(0, this.stopSway) * 0.22;

    const climbAmt = smoothstep(35, 190, climbVel) * (1 - effectiveSpeedTilt * 0.75);
    const diveAmt = smoothstep(45, 200, -climbVel) * (1 - effectiveSpeedTilt * 0.75);
    tKneeB += 0.18 * climbAmt;
    tHipF -= 0.08 * diveAmt;
    tHipB += 0.1 * diveAmt;

    // Smooth head alignment (follows diving chest closely when pitching downward so neck never snaps backwards!)
    const diveNeckAlign = smoothstep(1.05, 2.25, Math.abs(this.chestPitch.value));
    const headBaseFactor = lerp(0.35, 0.94, diveNeckAlign);
    const neckWorldX = this.x + Math.sin(this.chestPitch.value) * f * 5.6;
    const neckWorldY = this.y - Math.cos(this.chestPitch.value) * 5.6 + this.bobOffset;
    const aimAngleWorld = Math.atan2(aimWorld.y - neckWorldY, (aimWorld.x - neckWorldX) * f);
    const desiredHeadLocal = clamp(aimAngleWorld, -0.88, 0.88);
    const diveHeadTarget = this.chestPitch.value * 0.04;
    const headPitchDelta = clamp(
      lerp(
        desiredHeadLocal - this.chestPitch.value * headBaseFactor - this.stopSway * 0.2 + (isFiring ? 0.03 : 0.05),
        diveHeadTarget,
        diveNeckAlign * (isFiring ? 0.25 : 0.85)
      ),
      -0.85,
      0.8
    );

    // Gentle weighty limb inertia (zero jitter spikes!)
    const inertiaF = clamp(-this.ax * f * 0.00075, -0.9, 0.9);
    const inertiaY = clamp(this.ay * 0.00055, -0.75, 0.75);
    this.hipFront.impulse(inertiaF * safeDt * 11);
    this.kneeFront.impulse((Math.abs(inertiaF) * 0.45 + inertiaY * 0.2) * safeDt * 10);
    this.hipBack.impulse(inertiaF * 1.15 * safeDt * 11);
    this.kneeBack.impulse((inertiaF * 0.55 + inertiaY * 0.3) * safeDt * 10);
    this.shFront.impulse(inertiaF * 0.55 * safeDt * 10);
    this.shBack.impulse(inertiaF * 0.65 * safeDt * 10);
    this.elFront.impulse(-inertiaY * 0.35 * safeDt * 8);
    this.elBack.impulse(-inertiaY * 0.4 * safeDt * 8);

    // Subtle smooth harmonic recoil while firing eye lasers
    if (isFiring) {
      this.headAngle.impulse(Math.sin(time * 28) * 0.22);
      this.chestPitch.impulse(Math.sin(time * 19) * 0.08);
    }

    // Supple springs with natural weight and subtle overshoot when stopping from high speed
    this.torsoPitch.step(targetTorso, safeDt, 44, 10.6);
    this.chestPitch.step(targetChest, safeDt, 54, 11.4);
    this.headAngle.step(headPitchDelta, safeDt, 82, 15.8);

    this.shFront.step(tShF, safeDt, 72, 14.8);
    this.elFront.step(tElF, safeDt, 82, 15.8);
    this.shBack.step(tShB, safeDt, 64, 14.0);
    this.elBack.step(tElB, safeDt, 74, 14.8);

    this.hipFront.step(tHipF, safeDt, 54, 12.2);
    this.kneeFront.step(tKneeF, safeDt, 66, 13.6);
    this.hipBack.step(tHipB, safeDt, 48, 11.6);
    this.kneeBack.step(tKneeB, safeDt, 60, 12.8);

    this.joints = this.computeJoints();

    this.cape.update(
      safeDt,
      time,
      this.joints.collarL,
      this.joints.collarR,
      { x: this.vx, y: this.vy },
      this.facing,
      windX,
      this.joints.chest,
      this.joints.pelvis,
      isBoosting,
      isFiring
    );
  }

  private computeJoints(): HeroJoints {
    const f = this.facing;
    const tp = this.torsoPitch.value;
    const cp = this.chestPitch.value;

    const upDir = (a: number): Vec2 => ({ x: Math.sin(a) * f, y: -Math.cos(a) });
    const downDir = (a: number): Vec2 => ({ x: -Math.sin(a) * f, y: Math.cos(a) });
    const fwdDir = (a: number): Vec2 => ({ x: Math.cos(a) * f, y: Math.sin(a) });

    const pelvis: Vec2 = { x: this.x, y: this.y + this.bobOffset };
    const tUp = upDir(tp);
    const waist: Vec2 = { x: pelvis.x + tUp.x * 2.5, y: pelvis.y + tUp.y * 2.5 };

    const cUp = upDir(cp);
    const cFwd = fwdDir(cp);
    const chest: Vec2 = { x: waist.x + cUp.x * 3.2, y: waist.y + cUp.y * 3.2 };
    const neck: Vec2 = { x: chest.x + cUp.x * 2.8, y: chest.y + cUp.y * 2.8 };

    const diveNeckAlign = smoothstep(1.05, 2.25, Math.abs(cp));
    const hAngle = cp * lerp(0.35, 0.94, diveNeckAlign) + this.headAngle.value;
    const hUp = upDir(hAngle);
    const hFwd = fwdDir(hAngle);
    const head: Vec2 = { x: neck.x + hUp.x * 3.4, y: neck.y + hUp.y * 3.4 };

    const eyeBaseX = head.x + hFwd.x * 1.5 + hUp.x * 0.05;
    const eyeBaseY = head.y + hFwd.y * 1.5 + hUp.y * 0.05;
    const leftEye: Vec2 = { x: eyeBaseX - hFwd.x * 0.25, y: eyeBaseY - 0.55 };
    const rightEye: Vec2 = { x: eyeBaseX + hFwd.x * 0.4, y: eyeBaseY + 0.15 };

    // Anchor cape tightly onto the upper-back shoulder seam (rotates accurately with chest!)
    const collarBaseX = chest.x + cUp.x * 2.1 - cFwd.x * 0.75;
    const collarBaseY = chest.y + cUp.y * 2.1 - cFwd.y * 0.75;
    const collarL: Vec2 = { x: collarBaseX - cFwd.x * 0.5, y: collarBaseY - cFwd.y * 0.5 };
    const collarR: Vec2 = { x: collarBaseX + cFwd.x * 0.5, y: collarBaseY + cFwd.y * 0.5 };

    const shL: Vec2 = { x: chest.x + cUp.x * 1.4 + cFwd.x * 1.6, y: chest.y + cUp.y * 1.4 + cFwd.y * 1.6 };
    const shR: Vec2 = { x: chest.x + cUp.x * 1.5 - cFwd.x * 1.4, y: chest.y + cUp.y * 1.5 - cFwd.y * 1.4 };

    const uaFAng = cp + this.shFront.value;
    const uaF = upDir(uaFAng);
    const elR: Vec2 = { x: shR.x + uaF.x * 4.2, y: shR.y + uaF.y * 4.2 };
    const faF = upDir(uaFAng + this.elFront.value);
    const haR: Vec2 = { x: elR.x + faF.x * 4.0, y: elR.y + faF.y * 4.0 };

    const uaBAng = cp + this.shBack.value;
    const uaB = upDir(uaBAng);
    const elL: Vec2 = { x: shL.x + uaB.x * 4.0, y: shL.y + uaB.y * 4.0 };
    const faB = upDir(uaBAng + this.elBack.value);
    const haL: Vec2 = { x: elL.x + faB.x * 3.8, y: elL.y + faB.y * 3.8 };

    const pFwd = fwdDir(tp);
    const hiR: Vec2 = { x: pelvis.x - pFwd.x * 0.8, y: pelvis.y - pFwd.y * 0.8 + 0.9 };
    const hiL: Vec2 = { x: pelvis.x + pFwd.x * 1.0, y: pelvis.y + pFwd.y * 1.0 + 0.7 };

    const speedNorm = clamp(Math.hypot(this.vx, this.vy) / 180, 0, 1);

    // Keep boots pointing cleanly downward in hover/descend, and smoothly aligned with shins during steep head-first dive!
    const diveFootAlign = smoothstep(1.15, 2.2, Math.abs(tp));
    const downToeX = f * 0.2;
    const downToeY = 0.98;
    const thFAng = tp + this.hipFront.value;
    const thF = downDir(thFAng);
    const knR: Vec2 = { x: hiR.x + thF.x * 4.8, y: hiR.y + thF.y * 4.8 };
    const caFAng = thFAng + this.kneeFront.value;
    const caF = downDir(caFAng);
    const anR: Vec2 = { x: knR.x + caF.x * 5.0, y: knR.y + caF.y * 5.0 };
    const hoverToeRX = lerp(downToeX, caF.x * 0.55 + f * 0.12, speedNorm * 0.55);
    const hoverToeRY = lerp(downToeY, Math.max(0.75, caF.y + 0.55), speedNorm * 0.55);
    const toR: Vec2 = {
      x: anR.x + lerp(hoverToeRX, caF.x, diveFootAlign) * 2.6,
      y: anR.y + lerp(hoverToeRY, caF.y, diveFootAlign) * 2.6,
    };

    const thBAng = tp + this.hipBack.value;
    const thB = downDir(thBAng);
    const knL: Vec2 = { x: hiL.x + thB.x * 4.6, y: hiL.y + thB.y * 4.6 };
    const caBAng = thBAng + this.kneeBack.value;
    const caB = downDir(caBAng);
    const anL: Vec2 = { x: knL.x + caB.x * 4.8, y: knL.y + caB.y * 4.8 };
    const hoverToeLX = lerp(downToeX, caB.x * 0.55 + f * 0.12, speedNorm * 0.55);
    const hoverToeLY = lerp(downToeY, Math.max(0.75, caB.y + 0.55), speedNorm * 0.55);
    const toL: Vec2 = {
      x: anL.x + lerp(hoverToeLX, caB.x, diveFootAlign) * 2.5,
      y: anL.y + lerp(hoverToeLY, caB.y, diveFootAlign) * 2.5,
    };

    return {
      pelvis, waist, chest, neck, head,
      leftEye, rightEye,
      collarL, collarR,
      shL, elL, haL,
      shR, elR, haR,
      hiL, knL, anL, toL,
      hiR, knR, anR, toR,
    };
  }

  render(
    dest: PixelBuffer,
    camX: number,
    camY: number,
    sunDir: Vec2,
    ambient: RGB,
    ionizePower = 0
  ): void {
    const half = this.scratchSize * 0.5;
    const originX = Math.round(this.x - half);
    const originY = Math.round(this.y - half);
    this.lastOriginX = originX;
    this.lastOriginY = originY;
    const buf = this.scratch;
    buf.clear(0);

    const j = this.joints;
    const p = (v: Vec2): Vec2 => ({ x: v.x - originX, y: v.y - originY });
    const f = this.facing;
    const flip = f < 0;

    const segAngleDown = (a: Vec2, b: Vec2): number => Math.atan2(b.y - a.y, b.x - a.x) - Math.PI * 0.5;
    const segAngleUp = (a: Vec2, b: Vec2): number => Math.atan2(b.y - a.y, b.x - a.x) + Math.PI * 0.5;

    const ldx = this.laserTarget.x - this.x;
    const ldy = this.laserTarget.y - this.y;
    const lLen = Math.hypot(ldx, ldy) || 1;
    const laserDir: Vec2 = { x: ldx / lLen, y: ldy / lLen };
    const lp = this.laserPower;

    // 1. Cape rendered cleanly behind hero (zero cracks, zero clipping over face!)
    this.cape.render(buf, originX, originY, sunDir, ambient, this.facing, laserDir, lp, 'all');

    // 2. Back Arm & Back Leg
    const shL = p(j.shL); const elL = p(j.elL);
    buf.blitSpriteRotated(SPRITE_UPPER_ARM, PALETTE_BACK, 1.5, 0.5, shL.x, shL.y, segAngleDown(j.shL, j.elL), flip, LASER_EDGE_FILL, lp * 0.65);
    buf.blitSpriteRotated(SPRITE_FOREARM, PALETTE_BACK, 1.5, 0.5, elL.x, elL.y, segAngleDown(j.elL, j.haL), flip, LASER_EDGE_FILL, lp * 0.65);

    const hiL = p(j.hiL); const knL = p(j.knL); const anL = p(j.anL);
    buf.blitSpriteRotated(SPRITE_THIGH, PALETTE_BACK, 1.5, 0.5, hiL.x, hiL.y, segAngleDown(j.hiL, j.knL), flip);
    buf.blitSpriteRotated(SPRITE_CALF, PALETTE_BACK, 1.5, 0.5, knL.x, knL.y, segAngleDown(j.knL, j.anL), flip);
    buf.blitSpriteRotated(SPRITE_FOOT, PALETTE_BACK, 1.0, 1.0, anL.x, anL.y, Math.atan2(j.toL.y - j.anL.y, (j.toL.x - j.anL.x) * f) * f, flip);

    // 3. Slim Pelvis & Flat Stylized Chest
    const pel = p(j.pelvis);
    const wai = p(j.waist);
    const nec = p(j.neck);

    buf.blitSpriteRotated(SPRITE_PELVIS, PALETTE_FRONT, 2.5, 1.0, pel.x, pel.y, segAngleUp(j.pelvis, j.waist), flip, LASER_EDGE_FILL, lp * 0.65);
    buf.blitSpriteRotated(SPRITE_CHEST, PALETTE_FRONT, 2.5, 5.5, wai.x, wai.y, segAngleUp(j.waist, j.neck), flip, LASER_EDGE_FILL, lp);

    // 4. Front Leg
    const hiR = p(j.hiR); const knR = p(j.knR); const anR = p(j.anR);
    buf.blitSpriteRotated(SPRITE_THIGH, PALETTE_FRONT, 1.5, 0.5, hiR.x, hiR.y, segAngleDown(j.hiR, j.knR), flip, LASER_EDGE_FILL, lp * 0.75);
    buf.blitSpriteRotated(SPRITE_CALF, PALETTE_FRONT, 1.5, 0.5, knR.x, knR.y, segAngleDown(j.knR, j.anR), flip, LASER_EDGE_FILL, lp * 0.75);
    buf.blitSpriteRotated(SPRITE_FOOT, PALETTE_FRONT, 1.0, 1.0, anR.x, anR.y, Math.atan2(j.toR.y - j.anR.y, (j.toR.x - j.anR.x) * f) * f, flip);

    // 5. Compact Slicked-Back Blonde Head (stays aligned with diving torso!)
    const diveHeadAlign = smoothstep(1.05, 2.25, Math.abs(this.chestPitch.value));
    const headRot = (this.chestPitch.value * lerp(0.35, 0.94, diveHeadAlign) + this.headAngle.value) * f;
    buf.blitSpriteRotated(SPRITE_HEAD, PALETTE_FRONT, 3.5, 6.0, nec.x, nec.y, headRot, flip, LASER_EDGE_FILL, lp);

    // 6. Front Arm
    const shR = p(j.shR); const elR = p(j.elR);
    buf.blitSpriteRotated(SPRITE_UPPER_ARM, PALETTE_FRONT, 1.5, 0.5, shR.x, shR.y, segAngleDown(j.shR, j.elR), flip, LASER_EDGE_FILL, lp * 0.9);
    buf.blitSpriteRotated(SPRITE_FOREARM, PALETTE_FRONT, 1.5, 0.5, elR.x, elR.y, segAngleDown(j.elR, j.haR), flip, LASER_EDGE_FILL, lp * 0.9);

    if (lp > 0.1) {
      const eL = p(j.leftEye);
      const eR = p(j.rightEye);
      const eyeCol = packRGB(mixRGB({ r: 255, g: 82, b: 64 }, { r: 255, g: 248, b: 205 }, Math.min(1, lp * 1.15)));
      buf.setPixel(eL.x, eL.y, eyeCol, 2);
      buf.setPixel(eR.x, eR.y, eyeCol, 2);
    }

    const vLen = Math.hypot(this.vx, this.vy) || 1;
    const hdx = this.vx / vLen;
    const hdy = this.vy / vLen;

    dest.blitWithOutline(
      buf,
      originX - camX,
      originY - camY,
      OUTLINE_COLOR,
      LASER_RIM_COLOR,
      laserDir.x,
      laserDir.y,
      lp,
      hdx,
      hdy,
      ionizePower
    );

    // Strong dynamic fiery eye glow & face illumination when firing!
    if (lp > 0.08) {
      const fEyeL = { x: j.leftEye.x - camX, y: j.leftEye.y - camY };
      const fEyeR = { x: j.rightEye.x - camX, y: j.rightEye.y - camY };
      dest.drawGlow((fEyeL.x + fEyeR.x) * 0.5, (fEyeL.y + fEyeR.y) * 0.5, 22 * lp, { r: 255, g: 72, b: 36 }, 0.42 * lp);
      dest.drawGlow(fEyeL.x, fEyeL.y, 5 + lp * 6, { r: 255, g: 82, b: 44 }, 0.9 * lp);
      dest.drawGlow(fEyeR.x, fEyeR.y, 5 + lp * 6, { r: 255, g: 82, b: 44 }, 0.9 * lp);
      dest.setPixel(fEyeL.x, fEyeL.y, packRGB({ r: 255, g: 252, b: 230 }));
      dest.setPixel(fEyeR.x, fEyeR.y, packRGB({ r: 255, g: 252, b: 230 }));
    }
  }

  renderSkeletonDebug(dest: PixelBuffer, camX: number, camY: number): void {
    this.cape.renderMeshDebug(dest, camX, camY);
    const j = this.joints;
    const boneCol = packRGB({ r: 108, g: 245, b: 206 }, 255);
    const jointCol = packRGB({ r: 255, g: 255, b: 255 }, 255);
    const seg = (a: Vec2, b: Vec2): void => {
      dest.drawLine(a.x - camX, a.y - camY, b.x - camX, b.y - camY, boneCol, 0);
    };
    seg(j.pelvis, j.waist);
    seg(j.waist, j.chest);
    seg(j.chest, j.neck);
    seg(j.neck, j.head);
    seg(j.shL, j.elL); seg(j.elL, j.haL);
    seg(j.shR, j.elR); seg(j.elR, j.haR);
    seg(j.hiL, j.knL); seg(j.knL, j.anL); seg(j.anL, j.toL);
    seg(j.hiR, j.knR); seg(j.knR, j.anR); seg(j.anR, j.toR);
    const pts = [
      j.pelvis, j.waist, j.chest, j.neck, j.head,
      j.shL, j.elL, j.haL, j.shR, j.elR, j.haR,
      j.hiL, j.knL, j.anL, j.hiR, j.knR, j.anR,
    ];
    for (const pt of pts) {
      dest.setPixel(pt.x - camX, pt.y - camY, jointCol, 0);
    }
  }
}
