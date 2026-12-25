import { PixelBuffer, mixRGB, packRGB } from './pixelBuffer';
import { clamp, lerp } from './spring';
import { RGB, Vec2 } from './types';

interface SpineNode {
  x: number;
  y: number;
  px: number;
  py: number;
}

// Floor-length heroic cape (~19.4px long for ~25px hero: shoulders right down to boots!)
const SEGMENTS = 10;

const CAPE_LIT: RGB = { r: 222, g: 56, b: 68 };
const CAPE_MID: RGB = { r: 172, g: 24, b: 38 };
const CAPE_DARK: RGB = { r: 108, g: 14, b: 26 };
const CAPE_LINING: RGB = { r: 80, g: 12, b: 24 };
const CAPE_GOLD_TRIM: RGB = { r: 240, g: 192, b: 78 };
const LASER_RIM: RGB = { r: 255, g: 132, b: 78 };

/**
 * Compact, silky-smooth Verlet cloth cape anchored tightly behind the hero's shoulder clasps.
 * Uses continuous smooth forces (no speed-threshold teleporting or jerky flipping!)
 * so transitions between hovering, slow drifting, fast flight, and turbo feel fluid.
 */
export class CapeSimulation {
  private spine: SpineNode[] = [];
  private segLen = 2.15;
  private boostBlend = 0;
  private wavePhase = 0;
  private waveStrength = 1;
  private smoothWaveSpeed = 2.0;
  private prevFacing = 1;
  private debugLeft: Vec2[] = [];
  private debugRight: Vec2[] = [];

  constructor(startX = 0, startY = 0) {
    this.reset(startX, startY);
  }

  reset(originX: number, originY: number): void {
    this.spine = [];
    this.boostBlend = 0;
    this.wavePhase = 0;
    this.waveStrength = 1;
    this.smoothWaveSpeed = 2.0;
    for (let i = 0; i < SEGMENTS; i++) {
      const x = originX - i * 0.7;
      const y = originY + i * this.segLen * 0.92;
      this.spine.push({ x, y, px: x, py: y });
    }
  }

  update(
    dt: number,
    time: number,
    collarLeft: Vec2,
    collarRight: Vec2,
    heroVel: Vec2,
    heroFacing: number,
    windX: number,
    torsoCenter: Vec2,
    _torsoBottom: Vec2,
    isBoosting: boolean,
    isFiring: boolean
  ): void {
    const safeDt = Math.max(0.001, Math.min(dt, 0.033));
    const dt2 = safeDt * safeDt;
    const speed = Math.hypot(heroVel.x, heroVel.y);
    const speedNorm = clamp(speed / 120, 0, 1);
    const smoothSpeed = speedNorm * speedNorm * (3 - 2 * speedNorm);

    // Smoothly blend boost state instead of abrupt step jump
    this.boostBlend = lerp(this.boostBlend, isBoosting ? 1 : 0, 1 - Math.exp(-safeDt * 5.5));

    // Anchor node 0 EXACTLY at the upper-back shoulder seam (zero gap behind neck!)
    const anchorX = (collarLeft.x + collarRight.x) * 0.5;
    const anchorY = (collarLeft.y + collarRight.y) * 0.5;

    // Gentle velocity damping when flipping facing so cape glides around smoothly instead of snapping
    if (heroFacing !== this.prevFacing) {
      this.prevFacing = heroFacing;
      for (let i = 1; i < SEGMENTS; i++) {
        const n = this.spine[i];
        n.px = lerp(n.px, n.x, 0.55);
        n.py = lerp(n.py, n.y, 0.55);
      }
    }

    this.spine[0].x = anchorX;
    this.spine[0].y = anchorY;
    this.spine[0].px = anchorX;
    this.spine[0].py = anchorY;

    // Smooth continuous blend from hover drape -> flight stream opposite velocity
    const hoverDirX = -heroFacing * 0.56;
    const hoverDirY = 0.83;
    const flyDirX = speed > 1 ? -heroVel.x / speed : hoverDirX;
    const flyDirY = speed > 1 ? -heroVel.y / speed : hoverDirY;

    let streamX = lerp(hoverDirX, flyDirX, smoothSpeed);
    let streamY = lerp(hoverDirY, flyDirY, smoothSpeed);
    // Gentle breeze ripple (never flips over front of face)
    streamX += clamp(windX * 0.0018, -0.14, 0.14) * (1 - smoothSpeed * 0.72);
    const sLen = Math.hypot(streamX, streamY) || 1;
    streamX /= sLen;
    streamY /= sLen;

    const perpX = -streamY;
    const perpY = streamX;

    // Continuous speed-driven wave speed across the full flight range (0 = calm, 195 = cruise, 360 = turbo!)
    const fullSpeedRatio = clamp(speed / 360, 0, 1.15);
    const targetWaveSpeed = 2.0 + Math.pow(fullSpeedRatio, 0.92) * 8.2 + (isFiring ? 0.8 : 0);
    this.smoothWaveSpeed = lerp(this.smoothWaveSpeed, targetWaveSpeed, 1 - Math.exp(-safeDt * 3.8));
    this.wavePhase += safeDt * this.smoothWaveSpeed;
    this.waveStrength = lerp(
      this.waveStrength,
      0.88 + fullSpeedRatio * 0.56 + (isFiring ? 0.1 : 0),
      1 - Math.exp(-safeDt * 4.2)
    );

    // Calm, heavy-fabric Verlet pull so the spine glides smoothly with zero whipping
    const pullForce = lerp(480 + speed * 2.4, 940 + speed * 2.0, this.boostBlend);
    const waveAmpForce = lerp(190 + smoothSpeed * 240, 440, this.boostBlend) + (isFiring ? 110 : 0);
    const damping = lerp(0.88, 0.85, this.boostBlend);

    for (let i = 1; i < SEGMENTS; i++) {
      const t = i / (SEGMENTS - 1);
      const n = this.spine[i];
      const vx = clamp((n.x - n.px) * damping, -2.8, 2.8);
      const vy = clamp((n.y - n.py) * damping, -2.8, 2.8);
      n.px = n.x;
      n.py = n.y;

      const gentleWave = Math.sin(this.wavePhase - i * 0.52);
      const flutter = gentleWave * waveAmpForce * Math.pow(t, 1.15);

      // Soft repulsion force keeps cape behind torso smoothly (no hard teleport!)
      const inFront = (n.x - torsoCenter.x) * heroFacing;
      const backPush = inFront > -0.5 ? -heroFacing * (inFront + 0.5) * 440 * (1 - smoothSpeed * 0.8) : 0;

      const fx = streamX * pullForce * (0.74 + t * 0.38) + perpX * flutter + backPush;
      const fy = streamY * pullForce * (0.74 + t * 0.38) + perpY * flutter + (1 - smoothSpeed) * 165;

      n.x += vx + fx * dt2;
      n.y += vy + fy * dt2;
    }

    // Distance constraint relaxation preserves crisp constant drape length
    for (let it = 0; it < 9; it++) {
      this.spine[0].x = anchorX;
      this.spine[0].y = anchorY;
      for (let i = 0; i < SEGMENTS - 1; i++) {
        const a = this.spine[i];
        const b = this.spine[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 0.001;
        const diff = (d - this.segLen) / d;
        if (i === 0) {
          b.x -= dx * diff;
          b.y -= dy * diff;
        } else {
          a.x += dx * diff * 0.3;
          a.y += dy * diff * 0.3;
          b.x -= dx * diff * 0.7;
          b.y -= dy * diff * 0.7;
        }
      }
    }
  }

  render(
    buf: PixelBuffer,
    originWorldX: number,
    originWorldY: number,
    sunDir: Vec2,
    ambient: RGB,
    heroFacing: number,
    laserDir: Vec2,
    laserPower: number,
    _layer: 'back' | 'all' = 'all'
  ): void {
    this.debugLeft = [];
    this.debugRight = [];

    const topEdge: Vec2[] = [];
    const botEdge: Vec2[] = [];

    for (let i = 0; i < SEGMENTS; i++) {
      const t = i / (SEGMENTS - 1);
      const curr = this.spine[i];
      // Wider tangent window prevents kinks or pinched triangles between adjacent segments
      const prev = this.spine[Math.max(0, i - 2)];
      const next = this.spine[Math.min(SEGMENTS - 1, i + 2)];

      let tx = next.x - prev.x;
      let ty = next.y - prev.y;
      const tLen = Math.hypot(tx, ty) || 1;
      tx /= tLen;
      ty /= tLen;

      const nx = -ty;
      const ny = tx;

      // Trim shoulder attachment (1.35) flaring gracefully to ankle-length royal hem (3.15)
      const halfW = 1.35 + Math.pow(t, 1.08) * 1.8;
      // ONE smooth sweeping S-curve wave (sleek at shoulder, gentle graceful billow at lower cloak)
      const billowOffset = Math.sin(this.wavePhase - i * 0.52) * 0.92 * Math.pow(t, 1.32) * this.waveStrength;

      const cx = curr.x + nx * billowOffset;
      const cy = curr.y + ny * billowOffset;
      const lx = cx + nx * halfW;
      const ly = cy + ny * halfW;
      const rx = cx - nx * halfW;
      const ry = cy - ny * halfW;

      topEdge.push({ x: lx - originWorldX, y: ly - originWorldY });
      botEdge.push({ x: rx - originWorldX, y: ry - originWorldY });
      this.debugLeft.push({ x: lx, y: ly });
      this.debugRight.push({ x: rx, y: ry });
    }

    for (let i = 0; i < SEGMENTS - 1; i++) {
      const a = topEdge[i];
      const b = botEdge[i];
      const c = botEdge[i + 1];
      const d = topEdge[i + 1];

      const dx = (c.x + d.x - a.x - b.x) * 0.5;
      const dy = (c.y + d.y - a.y - b.y) * 0.5;
      const sLen = Math.hypot(dx, dy) || 1;
      let nx = -dy / sLen;
      let ny = dx / sLen;
      if (ny > 0.2) {
        nx = -nx;
        ny = -ny;
      }
      const ndl = nx * sunDir.x + ny * sunDir.y;

      const midA = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
      const midB = { x: (c.x + d.x) * 0.5, y: (c.y + d.y) * 0.5 };

      const isTrim = i === SEGMENTS - 2;
      let upperCol: RGB;
      let lowerCol: RGB;

      if (isTrim) {
        // Clean royal gold hem stripe
        upperCol = CAPE_GOLD_TRIM;
        lowerCol = CAPE_MID;
      } else {
        // Silky continuous fold shading (softly blended — zero harsh flickering!)
        const waveShade = (Math.sin(this.wavePhase - i * 0.52) + 1) * 0.5;
        const litAmt = clamp(0.32 + ndl * 0.25 + waveShade * 0.42, 0, 1);
        upperCol = mixRGB(CAPE_MID, CAPE_LIT, litAmt);
        const lowAmt = clamp(0.2 + waveShade * 0.36, 0, 1);
        lowerCol = mixRGB(i > 5 ? CAPE_LINING : CAPE_DARK, CAPE_MID, lowAmt);
      }

      if (ambient.r < 170) {
        upperCol = mixRGB(upperCol, ambient, 0.08);
        lowerCol = mixRGB(lowerCol, ambient, 0.08);
      }

      if (laserPower > 0.28 && i < 3) {
        const align = nx * laserDir.x + ny * laserDir.y;
        if (align > 0.15 || (i < 2 && heroFacing !== 0)) {
          upperCol = mixRGB(upperCol, LASER_RIM, 0.45 * laserPower);
        }
      }

      const pUp = packRGB(upperCol);
      const pLo = packRGB(lowerCol);

      buf.fillTriangle(a.x, a.y, midA.x, midA.y, midB.x, midB.y, pUp);
      buf.fillTriangle(a.x, a.y, midB.x, midB.y, d.x, d.y, pUp);

      buf.fillTriangle(midA.x, midA.y, b.x, b.y, c.x, c.y, pLo);
      buf.fillTriangle(midA.x, midA.y, c.x, c.y, midB.x, midB.y, pLo);
    }
  }

  renderMeshDebug(buf: PixelBuffer, camX: number, camY: number): void {
    const edgeColor = packRGB({ r: 255, g: 224, b: 102 }, 255);
    const nodeColor = packRGB({ r: 255, g: 112, b: 112 }, 255);
    for (let i = 0; i < this.spine.length; i++) {
      const n = this.spine[i];
      if (i < this.spine.length - 1) {
        const nxt = this.spine[i + 1];
        buf.drawLine(n.x - camX, n.y - camY, nxt.x - camX, nxt.y - camY, edgeColor, 0);
      }
      if (this.debugLeft[i] && this.debugRight[i]) {
        buf.drawLine(
          this.debugLeft[i].x - camX,
          this.debugLeft[i].y - camY,
          this.debugRight[i].x - camX,
          this.debugRight[i].y - camY,
          edgeColor,
          0
        );
      }
      buf.setPixel(n.x - camX, n.y - camY, nodeColor, 0);
    }
  }
}
