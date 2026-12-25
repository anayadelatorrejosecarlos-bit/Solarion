import { SoundEngine } from './audio';
import { HeroRig } from './heroRig';
import { PixelBuffer, mixRGB, packRGB } from './pixelBuffer';
import { clamp, lerp, smoothstep } from './spring';
import {
  CEILING_Y,
  GameConfig,
  GameMode,
  GROUND_Y,
  HeroStats,
  RGB,
  SKY_PRESETS,
  TouchInput,
  Vec2,
  WIND_SPEEDS,
  WORLD_WIDTH,
} from './types';
import { DestructibleProp, SandboxWorld } from './world';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: RGB;
  kind: 'spark' | 'smoke' | 'debris' | 'dust' | 'ember' | 'fire' | 'trail' | 'boost_smoke';
  gravity: number;
}

interface Shockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
  color: RGB;
  kind?: 'circle' | 'sonic';
  dirX?: number;
  dirY?: number;
  thickness?: number;
}

interface Afterimage {
  mask: Uint8Array;
  size: number;
  ox: number;
  oy: number;
  life: number;
  maxLife: number;
  color: RGB;
}

interface BlastLobe {
  ox: number;
  oy: number;
  r: number;
  rise: number;
  delay: number;
}

interface PixelBlast {
  x: number;
  y: number;
  scale: number;
  life: number;
  maxLife: number;
  lobes: BlastLobe[];
}

export class GameEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private buffer: PixelBuffer;
  private offscreen: HTMLCanvasElement;
  private offCtx: CanvasRenderingContext2D;

  private hero: HeroRig;
  private world: SandboxWorld;
  private sound = new SoundEngine();

  private mode: GameMode = 'TITLE_MENU';
  private config: GameConfig;
  private onStats?: (stats: HeroStats) => void;

  private rafId = 0;
  private lastTs = 0;
  private time = 0;
  private statsTimer = 0;
  private hitStop = 0;
  private flashAlpha = 0;
  private flashColor: RGB = { r: 255, g: 224, b: 162 };

  // Camera state
  private camX = 0;
  private camY = 0;
  private camLookX = 0;
  private camLookY = 0;
  private bgWrapOffset = 0;
  private smoothIx = 0;
  private smoothIy = 0;
  private shake = 0;

  // Particles & VFX pools
  private particles: Particle[] = [];
  private shockwaves: Shockwave[] = [];
  private afterimages: Afterimage[] = [];
  private blasts: PixelBlast[] = [];
  private wasBoosting = false;
  private turboCharge = 0;
  private ionizePower = 0;
  private ionizeEmberTimer = 0;
  private highestAirY = GROUND_Y - 340;
  private maxDiveVy = 0;
  private dustTimer = 0;
  private ghostTimer = 0;
  private trailTimer = 0;
  private accelSmokeTimer = 0;
  private prevHeroSpeed = 0;
  private laserCarveTimer = 0;
  private ramTimer = 0;
  private chimneyTimer = 0;
  private steamTimer = 0;

  // Input state
  private keys = new Set<string>();
  private mouseScreen: Vec2 = { x: 0.72, y: 0.48 };
  private mouseWorld: Vec2 = { x: 320, y: 180 };
  private pointerActive = false;
  private canvasPointerId: number | null = null;
  private touchInput: TouchInput = {
    moveX: 0,
    moveY: 0,
    aimX: 0,
    aimY: 0,
    boosting: false,
    firingButton: false,
  };
  private firingThisFrame = false;

  constructor(
    canvas: HTMLCanvasElement,
    initialConfig: GameConfig,
    onStats?: (stats: HeroStats) => void
  ) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Could not initialize 2D context');
    this.ctx = ctx;

    this.config = { ...initialConfig };
    this.onStats = onStats;

    const { bw, bh } = this.computeBufferSize();
    this.buffer = new PixelBuffer(bw, bh);
    this.offscreen = document.createElement('canvas');
    this.offscreen.width = bw;
    this.offscreen.height = bh;
    const octx = this.offscreen.getContext('2d');
    if (!octx) throw new Error('Could not initialize offscreen pixel context');
    this.offCtx = octx;

    this.world = new SandboxWorld();
    const startX = 520;
    const startY = GROUND_Y - 340;
    this.hero = new HeroRig(startX, startY);
    this.camX = startX - bw * 0.44;
    this.camY = startY - bh * 0.48;

    this.bindEvents();
    this.resizeDisplay();
    this.lastTs = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private computeBufferSize(): { bw: number; bh: number } {
    const w = Math.max(300, window.innerWidth);
    const h = Math.max(240, window.innerHeight);
    const aspect = w / h;
    // Keep crisp readable hero size on both portrait phones and wide desktops
    const bw = aspect < 0.85 ? 270 : aspect < 1.35 ? 360 : 480;
    const bh = Math.round(clamp(bw / aspect, 230, 520));
    return { bw, bh };
  }

  private resizeDisplay = (): void => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = Math.max(1, Math.floor(w * dpr));
    this.canvas.height = Math.max(1, Math.floor(h * dpr));
    this.ctx.imageSmoothingEnabled = false;

    const { bw, bh } = this.computeBufferSize();
    if (bw !== this.buffer.width || bh !== this.buffer.height) {
      this.buffer = new PixelBuffer(bw, bh);
      this.offscreen.width = bw;
      this.offscreen.height = bh;
    }
  };

  setMode(mode: GameMode): void {
    this.mode = mode;
    if (mode === 'PLAYING') {
      this.sound.unlock();
    }
  }

  setConfig(partial: Partial<GameConfig>): void {
    this.config = { ...this.config, ...partial };
    if (partial.muted !== undefined) {
      this.sound.setMuted(partial.muted);
    }
  }

  setTouchInput(next: Partial<TouchInput>): void {
    this.touchInput = { ...this.touchInput, ...next };
    if (next.firingButton || next.boosting || Math.abs(next.moveX ?? 0) > 0.1 || Math.abs(next.moveY ?? 0) > 0.1) {
      this.sound.unlock();
    }
  }

  resetSandbox(): void {
    this.world.resetProps();
    this.particles = [];
    this.shockwaves = [];
    this.afterimages = [];
    this.blasts = [];
    this.flashAlpha = 0;
    this.hero.reset(520, GROUND_Y - 340);
    this.camX = this.hero.x - this.buffer.width * 0.44;
    this.camY = this.hero.y - this.buffer.height * 0.48;
    this.camLookX = 0;
    this.camLookY = 0;
    this.bgWrapOffset = 0;
    this.smoothIx = 0;
    this.smoothIy = 0;
    this.prevHeroSpeed = 0;
    this.accelSmokeTimer = 0;
    this.turboCharge = 0;
    this.ionizePower = 0;
    this.ionizeEmberTimer = 0;
    this.highestAirY = GROUND_Y - 340;
    this.maxDiveVy = 0;
    this.laserCarveTimer = 0;
    this.ramTimer = 0;
  }

  private spawnConcreteDebris(cx: number, cy: number, color: RGB): void {
    const count = 4 + Math.floor(Math.random() * 3);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 35 + Math.random() * 115;
      const shade = Math.random();
      const col: RGB =
        shade > 0.72
          ? { r: 214, g: 196, b: 172 }
          : shade > 0.42
          ? color
          : { r: 78, g: 72, b: 84 };
      this.particles.push({
        x: cx + (Math.random() - 0.5) * 10,
        y: cy + (Math.random() - 0.5) * 6,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 48,
        life: 0.55 + Math.random() * 0.45,
        maxLife: 1.0,
        size: 2 + (Math.random() > 0.45 ? 1 : 0),
        color: col,
        kind: 'debris',
        gravity: 280,
      });
    }
  }

  private handleCollapsedProps(props: DestructibleProp[], chainDepth: number): void {
    for (const p of props) {
      if (!p.alive) continue;
      if (chainDepth > 2 && p.explosive) {
        p.alive = false;
        this.spawnDustBurst(p.x, p.y - p.h * 0.5, 6);
        continue;
      }
      this.destroyProp(p, chainDepth);
    }
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      e.preventDefault();
    }
    this.keys.add(e.code);
    if (this.mode === 'PLAYING') {
      this.sound.unlock();
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private updateScreenPointer(clientX: number, clientY: number): void {
    const rect = this.canvas.getBoundingClientRect();
    this.mouseScreen.x = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    this.mouseScreen.y = clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1);
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (e.target !== this.canvas) return;
    if (this.mode !== 'PLAYING') return;
    this.canvasPointerId = e.pointerId;
    this.updateScreenPointer(e.clientX, e.clientY);
    this.pointerActive = true;
    this.sound.unlock();
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' || e.pointerId === this.canvasPointerId) {
      this.updateScreenPointer(e.clientX, e.clientY);
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (e.pointerId === this.canvasPointerId || e.pointerType === 'mouse') {
      this.pointerActive = false;
      this.canvasPointerId = null;
    }
  };

  private onBlur = (): void => {
    this.keys.clear();
    this.pointerActive = false;
    this.canvasPointerId = null;
    this.touchInput = { moveX: 0, moveY: 0, aimX: 0, aimY: 0, boosting: false, firingButton: false };
  };

  private bindEvents(): void {
    window.addEventListener('resize', this.resizeDisplay);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    window.addEventListener('blur', this.onBlur);
  }

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.resizeDisplay);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    window.removeEventListener('blur', this.onBlur);
    this.sound.dispose();
  }

  private loop = (ts: number): void => {
    const rawDt = Math.min((ts - this.lastTs) / 1000, 0.05);
    this.lastTs = ts;

    if (this.hitStop > 0) {
      this.hitStop = Math.max(0, this.hitStop - rawDt);
      this.render();
      this.rafId = requestAnimationFrame(this.loop);
      return;
    }

    const timeScale = this.config.slowMo ? 0.36 : 1;
    const dt = rawDt * timeScale;
    this.time += dt;

    this.step(dt);
    this.render();

    this.statsTimer += rawDt;
    if (this.statsTimer >= 0.1 && this.onStats) {
      this.statsTimer = 0;
      const counts = this.world.getPropCounts();
      this.onStats({
        speed: Math.round(Math.hypot(this.hero.vx, this.hero.vy) * 2.2),
        altitude: Math.max(0, Math.round((GROUND_Y - this.hero.y) * 0.6)),
        firing: this.firingThisFrame,
        boosting: this.wasBoosting,
        destroyedProps: counts.destroyed,
        totalProps: counts.total,
      });
    }

    this.rafId = requestAnimationFrame(this.loop);
  };

  private spawnExplosion(wx: number, wy: number, scale = 1, chainDepth = 0): void {
    this.sound.playExplosion();
    this.shake = Math.max(this.shake, 5.2 * scale);
    if (scale >= 1) {
      this.hitStop = Math.max(this.hitStop, 0.028);
      this.flashAlpha = Math.max(this.flashAlpha, 0.18 * scale);
      this.flashColor = { r: 255, g: 204, b: 120 };
    }

    // Authentic chunky 16-bit pixel-art blast cluster (hard stepped palette bands, zero blur!)
    const lobes: BlastLobe[] = [
      { ox: 0, oy: -4 * scale, r: 12 * scale, rise: 14 * scale, delay: 0 },
      { ox: -9 * scale, oy: -2 * scale, r: 9 * scale, rise: 10 * scale, delay: 0.04 },
      { ox: 9 * scale, oy: -2 * scale, r: 9 * scale, rise: 10 * scale, delay: 0.04 },
      { ox: -5 * scale, oy: -10 * scale, r: 8 * scale, rise: 18 * scale, delay: 0.08 },
      { ox: 6 * scale, oy: -9 * scale, r: 8.5 * scale, rise: 19 * scale, delay: 0.08 },
      { ox: -14 * scale, oy: 1 * scale, r: 6.5 * scale, rise: 5 * scale, delay: 0.1 },
      { ox: 14 * scale, oy: 1 * scale, r: 6.5 * scale, rise: 5 * scale, delay: 0.1 },
      { ox: 0, oy: -14 * scale, r: 8.5 * scale, rise: 24 * scale, delay: 0.12 },
    ];
    this.blasts.push({
      x: Math.round(wx),
      y: Math.round(wy),
      scale,
      life: 0.72 + Math.min(0.28, scale * 0.12),
      maxLife: 0.72 + Math.min(0.28, scale * 0.12),
      lobes,
    });

    // Crisp opaque concentric pixel blast rings
    this.shockwaves.push({
      x: wx,
      y: wy,
      radius: 4,
      maxRadius: 34 * scale,
      life: 0.3,
      maxLife: 0.3,
      color: { r: 255, g: 244, b: 192 },
    });
    this.shockwaves.push({
      x: wx,
      y: wy,
      radius: 2,
      maxRadius: 22 * scale,
      life: 0.22,
      maxLife: 0.22,
      color: { r: 255, g: 132, b: 44 },
    });

    // Chunky flying pixel-art fireball embers
    const fireCount = Math.round(10 * scale);
    for (let i = 0; i < fireCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 28 + Math.random() * 88 * scale;
      this.particles.push({
        x: wx + (Math.random() - 0.5) * 6,
        y: wy + (Math.random() - 0.5) * 6,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 36,
        life: 0.32 + Math.random() * 0.24,
        maxLife: 0.56,
        size: 3 + Math.floor(Math.random() * 3),
        color: i % 3 === 0 ? { r: 255, g: 242, b: 146 } : i % 3 === 1 ? { r: 255, g: 138, b: 36 } : { r: 212, g: 44, b: 44 },
        kind: 'fire',
        gravity: 40,
      });
    }

    // Crisp chunky pixel smoke puffs drifting upward
    for (let i = 0; i < Math.round(8 * scale); i++) {
      const a = -Math.PI * 0.15 - Math.random() * Math.PI * 0.7;
      const sp = 18 + Math.random() * 48 * scale;
      this.particles.push({
        x: wx + (Math.random() - 0.5) * 14 * scale,
        y: wy - Math.random() * 8 * scale,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 24,
        life: 0.75 + Math.random() * 0.55,
        maxLife: 1.3,
        size: 4 + Math.floor(Math.random() * 4),
        color: { r: 72, g: 58, b: 80 },
        kind: 'smoke',
        gravity: -28,
      });
    }

    // Fiery bouncing sparks & debris
    for (let i = 0; i < Math.round(18 * scale); i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 55 + Math.random() * 145 * scale;
      this.particles.push({
        x: wx,
        y: wy,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 55,
        life: 0.45 + Math.random() * 0.45,
        maxLife: 0.9,
        size: Math.random() > 0.55 ? 2 : 1,
        color: Math.random() > 0.4 ? { r: 255, g: 224, b: 102 } : { r: 255, g: 92, b: 42 },
        kind: 'spark',
        gravity: 270,
      });
    }

    // Carve jagged pixel-art craters into nearby skyscrapers
    const blasted = this.world.damageBuildingAt(
      wx,
      wy,
      28 * scale,
      18 * scale,
      (cx, cy, col) => this.spawnConcreteDebris(cx, cy, col)
    );
    this.handleCollapsedProps(blasted.droppedProps, chainDepth + 1);

    // Scorch actual rooftop/ground surface underneath explosion (never float in mid-air!)
    const floorAtBlast = this.world.getFloorYAt(wx);
    if (Math.abs(wy - floorAtBlast) < 42) {
      this.world.addScorch(wx, floorAtBlast + 1);
    }

    // Chain-detonate nearby explosive barrels & props!
    if (chainDepth < 2) {
      for (const other of this.world.props) {
        if (!other.alive) continue;
        const py = other.y - other.h * 0.5;
        const dx = this.world.wrappedDelta(wx, other.x);
        const dy = py - wy;
        const d = Math.hypot(dx, dy);
        if (d < 58 * scale) {
          other.hp -= 48 * (1 - d / (64 * scale));
          other.hitFlash = 1;
          if (other.hp <= 0 && other.alive) {
            this.destroyProp(other, chainDepth + 1);
          }
        }
      }
    }
  }

  private destroyProp(p: DestructibleProp, chainDepth = 0): void {
    p.alive = false;
    const py = p.y - p.h * 0.5;

    if (p.explosive) {
      this.spawnExplosion(p.x, py, 1.15, chainDepth);
    } else {
      this.sound.playPropBreak();
      this.shake = Math.max(this.shake, 3.6);
      this.shockwaves.push({
        x: p.x,
        y: py,
        radius: 4,
        maxRadius: 26,
        life: 0.28,
        maxLife: 0.28,
        color: { r: 255, g: 196, b: 102 },
      });
    }

    const debCol: RGB =
      p.type === 'water_tower' || p.type === 'crate'
        ? { r: 162, g: 106, b: 68 }
        : p.type === 'billboard'
        ? { r: 102, g: 212, b: 238 }
        : { r: 120, g: 128, b: 150 };
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 42 + Math.random() * 115;
      this.particles.push({
        x: p.x,
        y: py,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s - 45,
        life: 0.65 + Math.random() * 0.45,
        maxLife: 1.1,
        size: 2 + Math.floor(Math.random() * 2),
        color: Math.random() > 0.35 ? debCol : { r: 255, g: 168, b: 68 },
        kind: 'debris',
        gravity: 280,
      });
    }
  }

  private step(dt: number): void {
    const windBase = WIND_SPEEDS[this.config.windLevel];
    const windX = windBase + Math.sin(this.time * 0.9) * (windBase * 0.45) + Math.sin(this.time * 2.1) * (windBase * 0.2);

    // Compute world-space cursor aim
    this.mouseWorld.x = this.camX + this.mouseScreen.x * this.buffer.width;
    this.mouseWorld.y = this.camY + this.mouseScreen.y * this.buffer.height;

    let ix = 0;
    let iy = 0;
    let boosting = false;
    let firing = false;

    if (this.mode === 'TITLE_MENU') {
      this.hero.vx = Math.cos(this.time * 0.6) * 14;
      this.hero.vy = Math.sin(this.time * 1.2) * 8;
      this.hero.x += this.hero.vx * dt;
      this.hero.y += this.hero.vy * dt;
      this.mouseWorld.x = this.hero.x + 120 + Math.cos(this.time * 0.5) * 40;
      this.mouseWorld.y = this.hero.y - 6 + Math.sin(this.time * 0.8) * 18;
    } else {
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) ix -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) ix += 1;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) iy -= 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) iy += 1;
      if (this.keys.has('Space')) iy -= 0.7;

      // Blend mobile virtual analog joystick smoothly
      ix += this.touchInput.moveX;
      iy += this.touchInput.moveY;

      const inputLen = Math.hypot(ix, iy);
      if (inputLen > 1) {
        ix /= inputLen;
        iy /= inputLen;
      }

      const keyBoost = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
      boosting = (keyBoost || this.touchInput.boosting) && (inputLen > 0.1 || this.touchInput.boosting);
      if (this.touchInput.boosting && inputLen < 0.1) {
        // Turbo button alone launches hero forward in current facing direction!
        ix = this.hero.facing;
      }

      // Pure 100% manual firing: mouse/finger on sky, F key, or dual-stick Rayo pad (ZERO auto-aim)
      const fireBtn = this.touchInput.firingButton;
      firing = this.pointerActive || this.keys.has('KeyF') || fireBtn;

      if (fireBtn && !this.pointerActive) {
        const aimLen = Math.hypot(this.touchInput.aimX, this.touchInput.aimY);
        if (aimLen > 0.14) {
          this.mouseWorld = {
            x: this.hero.x + (this.touchInput.aimX / aimLen) * 210,
            y: this.hero.y + (this.touchInput.aimY / aimLen) * 210,
          };
        } else if (inputLen > 0.2) {
          this.mouseWorld = {
            x: this.hero.x + ix * 210,
            y: this.hero.y + iy * 210,
          };
        } else {
          this.mouseWorld = {
            x: this.hero.x + this.hero.facing * 210,
            y: this.hero.y + 18,
          };
        }
      }

      // Smoothly ramp steering input so reversing left<->right never jerks
      const steerLerp = 1 - Math.exp(-dt * 8.5);
      this.smoothIx = lerp(this.smoothIx, ix, steerLerp);
      this.smoothIy = lerp(this.smoothIy, iy, steerLerp);

      // Progressive turbo charge: holding Turbo keeps accelerating smoothly up to the hypersonic cap (540)!
      if (boosting && inputLen > 0.1) {
        this.turboCharge = Math.min(1, this.turboCharge + dt * 0.34);
      } else {
        this.turboCharge = Math.max(0, this.turboCharge - dt * 0.58);
      }

      const maxSpeed = boosting ? lerp(300, 540, this.turboCharge) : 195;
      const accel = boosting ? lerp(680, 1160, this.turboCharge) : 440;
      const drag =
        inputLen > 0.1 || this.touchInput.boosting
          ? boosting
            ? lerp(1.95, 1.55, this.turboCharge)
            : 2.35
          : 3.2;

      this.hero.vx += (this.smoothIx * accel - this.hero.vx * drag) * dt;
      this.hero.vy += (this.smoothIy * accel - this.hero.vy * drag) * dt;

      const spd = Math.hypot(this.hero.vx, this.hero.vy);
      if (spd > maxSpeed) {
        this.hero.vx = lerp(this.hero.vx, (this.hero.vx / spd) * maxSpeed, 1 - Math.exp(-dt * 10));
        this.hero.vy = lerp(this.hero.vy, (this.hero.vy / spd) * maxSpeed, 1 - Math.exp(-dt * 10));
      }

      // Hypersonic ionization strictly ONLY at very high speed (> 345)!
      const targetIonize = smoothstep(345, 495, spd);
      this.ionizePower = lerp(this.ionizePower, targetIonize, 1 - Math.exp(-dt * 7.5));
      if (this.ionizePower < 0.01) this.ionizePower = 0;

      // Extra glowing ionization shock ring when breaking into re-entry speed!
      if (boosting && this.prevHeroSpeed < 360 && spd >= 360) {
        this.spawnSonicBoom(this.hero.x, this.hero.y, this.hero.vx, this.hero.vy, 1.15);
      }

      // Shed red-orange ionized plasma embers peeling off the bow shock at extreme speed
      if (this.ionizePower > 0.15) {
        this.ionizeEmberTimer += dt;
        const interval = lerp(0.05, 0.018, this.ionizePower);
        while (this.ionizeEmberTimer >= interval) {
          this.ionizeEmberTimer -= interval;
          const dx = this.hero.vx / Math.max(1, spd);
          const dy = this.hero.vy / Math.max(1, spd);
          const nx = -dy;
          const ny = dx;
          const side = Math.random() > 0.5 ? 1 : -1;
          const offSide = side * (6 + Math.random() * 6);
          const col: RGB =
            Math.random() > 0.45
              ? { r: 255, g: 132, b: 48 }
              : Math.random() > 0.35
              ? { r: 255, g: 64, b: 36 }
              : { r: 255, g: 224, b: 132 };
          this.particles.push({
            x: this.hero.x + dx * (8 + Math.random() * 4) + nx * offSide,
            y: this.hero.y + dy * (8 + Math.random() * 4) + ny * offSide,
            vx: -dx * (65 + Math.random() * 85) + nx * side * (18 + Math.random() * 24),
            vy: -dy * (65 + Math.random() * 85) + ny * side * (18 + Math.random() * 24),
            life: 0.22 + Math.random() * 0.14,
            maxLife: 0.36,
            size: Math.random() > 0.5 ? 2 : 1,
            color: col,
            kind: 'ember',
            gravity: 0,
          });
        }
      }

      // Sonic boom layered directional shockwave when engaging turbo boost!
      if (boosting && !this.wasBoosting && spd > 40) {
        this.spawnSonicBoom(this.hero.x, this.hero.y, this.hero.vx, this.hero.vy, 1.0);
      }

      const prevX = this.hero.x;
      const prevY = this.hero.y;
      this.hero.x += this.hero.vx * dt;
      this.hero.y += this.hero.vy * dt;

      // Seamless horizontal city wrapping
      let wrappedPrevX = prevX;
      if (this.hero.x < 0) {
        this.hero.x += WORLD_WIDTH;
        wrappedPrevX += WORLD_WIDTH;
        this.camX += WORLD_WIDTH;
        this.bgWrapOffset += WORLD_WIDTH;
        this.hero.cape.reset(this.hero.x, this.hero.y - 6);
      } else if (this.hero.x >= WORLD_WIDTH) {
        this.hero.x -= WORLD_WIDTH;
        wrappedPrevX -= WORLD_WIDTH;
        this.camX -= WORLD_WIDTH;
        this.bgWrapOffset -= WORLD_WIDTH;
        this.hero.cape.reset(this.hero.x, this.hero.y - 6);
      }

      if (this.hero.y < CEILING_Y) {
        this.hero.y = CEILING_Y;
        this.hero.vy = Math.max(0, this.hero.vy);
      }

      // Smash straight through skyscrapers from ANY direction (left, right, top, bottom, diagonal)!
      this.ramTimer = Math.max(0, this.ramTimer - dt);
      if ((spd > 95 || boosting) && this.ramTimer <= 0) {
        const dirX = spd > 1 ? this.hero.vx / spd : 0;
        const dirY = spd > 1 ? this.hero.vy / spd : 0;
        const probes: [number, number][] = [
          [dirX * 14, dirY * 14],
          [0, 0],
          [dirX * 12, -6],
          [dirX * 12, 6],
          [-10, 0],
          [10, 0],
          [0, -10],
          [0, 10],
        ];
        let totalCarved = 0;
        let impactX = this.hero.x;
        let impactY = this.hero.y;
        const radius = clamp(14 + spd * 0.025, 14, 24);
        for (const [ox, oy] of probes) {
          const px = this.hero.x + ox;
          const py = this.hero.y + oy;
          if (py >= GROUND_Y - 6) continue;
          if (!this.world.isSolidAt(px, py)) continue;
          // Let pure vertical fast drops keep triggering the dramatic meteor dive blast below
          if (Math.abs(dirY) > 0.85 && dirY > 0 && oy >= 0 && !boosting) continue;
          const res = this.world.damageBuildingAt(
            px,
            py,
            radius,
            0,
            (cx, cy, col) => this.spawnConcreteDebris(cx, cy, col)
          );
          if (res.carved > 0) {
            totalCarved += res.carved;
            impactX = px;
            impactY = py;
            this.handleCollapsedProps(res.droppedProps, 0);
          }
        }
        if (totalCarved > 0) {
          this.shake = Math.max(this.shake, clamp(spd * 0.013, 2.5, 5.4));
          this.spawnDustBurst(impactX, impactY, 7);
          if (spd > 240) {
            this.shockwaves.push({
              x: impactX,
              y: impactY,
              radius: 4,
              maxRadius: Math.round(clamp(spd * 0.09, 22, 38)),
              life: 0.24,
              maxLife: 0.24,
              color: { r: 255, g: 218, b: 152 },
              kind: 'circle',
            });
          }
          this.hero.vx *= 0.96;
          this.hero.vy *= 0.96;
          this.ramTimer = 0.04;
        }
      }

      // Solid low-speed side wall & ceiling contact (prevents clipping/teleporting upward!)
      if (spd <= 95 && !boosting) {
        const moveX = this.hero.x - wrappedPrevX;
        if (
          Math.abs(moveX) > 0.001 &&
          (this.world.isSolidAt(this.hero.x + Math.sign(moveX) * 7, prevY) ||
            this.world.isSolidAt(this.hero.x, prevY))
        ) {
          this.hero.x = wrappedPrevX;
          this.hero.vx *= -0.1;
        }
        if (this.hero.vy < 0 && this.world.isSolidAt(this.hero.x, this.hero.y - 10)) {
          this.hero.y = prevY;
          this.hero.vy = 0;
        }
      }

      // Only treat a building block top as a landing surface when approaching from open air ABOVE it!
      const streetFloorY = GROUND_Y - 14;
      const floorY = Math.min(streetFloorY, this.world.getFloorBelow(this.hero.x, this.hero.y + 12) - 14);
      const landingFloorY = Math.min(streetFloorY, this.world.getFloorBelow(this.hero.x, prevY + 12) - 14);
      const hitStreet = this.hero.y > streetFloorY;
      const landedOnRoof =
        !hitStreet &&
        this.hero.vy >= 0 &&
        this.hero.y > landingFloorY &&
        prevY <= landingFloorY + 4 &&
        !this.world.isSolidAt(this.hero.x, prevY);

      if (this.hero.y < floorY - 8) {
        if (this.hero.y < this.highestAirY) this.highestAirY = this.hero.y;
        if (this.hero.vy > this.maxDiveVy) this.maxDiveVy = this.hero.vy;
      }
      if (hitStreet || landedOnRoof) {
        const targetFloorY = hitStreet ? streetFloorY : landingFloorY;
        const dropHeight = targetFloorY - this.highestAirY;
        const impactVy = Math.max(this.hero.vy, this.maxDiveVy * 0.65);
        const isMeteorDive = dropHeight > 210 && impactVy > 260;

        this.hero.y = targetFloorY;
        if (isMeteorDive) {
          const impactScale = clamp(
            1.15 + (dropHeight - 210) / 520 + (impactVy - 260) / 380,
            1.15,
            2.35
          );
          const impactX = this.hero.x;
          const impactY = targetFloorY + 13;
          this.spawnExplosion(impactX, impactY, impactScale, 0);
          // Punch an extra deep meteor crater into the skyscraper rooftop
          const crater = this.world.damageBuildingAt(
            impactX,
            impactY,
            26 * impactScale,
            20 * impactScale,
            (cx, cy, col) => this.spawnConcreteDebris(cx, cy, col)
          );
          this.handleCollapsedProps(crater.droppedProps, 1);
          // Wide horizontal ground-hugging shockwave ring blasting across the rooftop!
          this.shockwaves.push({
            x: impactX,
            y: impactY - 2,
            radius: 6,
            maxRadius: Math.round(52 * impactScale),
            life: 0.42,
            maxLife: 0.42,
            color: { r: 255, g: 242, b: 204 },
            kind: 'sonic',
            dirX: 0,
            dirY: -1,
            thickness: 2,
          });
          // Secondary crisp dust-wave ring
          this.shockwaves.push({
            x: impactX,
            y: impactY - 4,
            radius: 4,
            maxRadius: Math.round(38 * impactScale),
            life: 0.34,
            maxLife: 0.34,
            color: { r: 255, g: 168, b: 84 },
            kind: 'circle',
          });
          this.spawnDustBurst(impactX, targetFloorY + 14, Math.round(14 * impactScale));
          // Extra upward/outward debris chunks from the crater impact
          for (let i = 0; i < Math.round(12 * impactScale); i++) {
            const side = i % 2 === 0 ? 1 : -1;
            this.particles.push({
              x: impactX + side * (2 + Math.random() * 10),
              y: impactY - 2,
              vx: side * (45 + Math.random() * 145 * impactScale * 0.6),
              vy: -(65 + Math.random() * 145 * impactScale * 0.65),
              life: 0.55 + Math.random() * 0.4,
              maxLife: 0.95,
              size: 2 + (Math.random() > 0.45 ? 1 : 0),
              color: Math.random() > 0.4 ? { r: 94, g: 82, b: 102 } : { r: 255, g: 174, b: 78 },
              kind: 'debris',
              gravity: 290,
            });
          }
          // Decisive crater stop (no awkward rubber bounce)
          this.hero.vx *= 0.22;
          this.hero.vy = 0;
          this.turboCharge = 0;
          this.ionizePower = Math.max(this.ionizePower * 0.35, 0);
        } else if (this.hero.vy > 30) {
          this.spawnDustBurst(this.hero.x, targetFloorY + 14, 7);
          this.shake = Math.max(this.shake, clamp(this.hero.vy * 0.012, 0.5, 2.6));
          this.hero.vy = Math.min(0, this.hero.vy * -0.2);
        } else {
          this.hero.vy = Math.min(0, this.hero.vy * -0.2);
        }
        this.highestAirY = targetFloorY;
        this.maxDiveVy = 0;
      }

      // Ramming directly through rooftop props while flying fast
      if (spd > 110) {
        for (const p of this.world.props) {
          if (!p.alive) continue;
          const py = p.y - p.h * 0.5;
          const dx = Math.abs(this.world.wrappedDelta(this.hero.x, p.x));
          if (dx <= p.w * 0.5 + 11 && Math.abs(this.hero.y - py) <= p.h * 0.5 + 11) {
            this.destroyProp(p, 0);
            this.shake = Math.max(this.shake, 3.2);
            this.spawnDustBurst(p.x, py, 6);
          }
        }
      }

      // Low-altitude flying kicks up rooftop dust swirls
      const alt = floorY - this.hero.y;
      if (alt < 40 && spd > 65) {
        this.dustTimer += dt;
        if (this.dustTimer > 0.045) {
          this.dustTimer = 0;
          this.particles.push({
            x: this.hero.x + (Math.random() - 0.5) * 16,
            y: floorY + 14,
            vx: -this.hero.vx * 0.25 + (Math.random() - 0.5) * 32,
            vy: -14 - Math.random() * 22,
            life: 0.48 + Math.random() * 0.25,
            maxLife: 0.72,
            size: 2 + (Math.random() > 0.5 ? 1 : 0),
            color: { r: 214, g: 206, b: 196 },
            kind: 'dust',
            gravity: -18,
          });
        }
      }

      // Crisp white pixel flight trail behind hero whenever flying!
      if (spd > 28) {
        this.trailTimer += dt;
        const interval = boosting ? 0.016 : 0.028;
        while (this.trailTimer >= interval) {
          this.trailTimer -= interval;
          const nx = -this.hero.vy / spd;
          const ny = this.hero.vx / spd;
          const count = boosting ? 3 : 2;
          for (let i = 0; i < count; i++) {
            const spread = (Math.random() - 0.5) * (boosting ? 9 : 6);
            this.particles.push({
              x: this.hero.x - (this.hero.vx / spd) * (4 + Math.random() * 4) + nx * spread,
              y: this.hero.y - (this.hero.vy / spd) * (4 + Math.random() * 4) + ny * spread,
              vx: -this.hero.vx * 0.06 + (Math.random() - 0.5) * 10,
              vy: -this.hero.vy * 0.06 + (Math.random() - 0.5) * 10,
              life: (boosting ? 0.36 : 0.28) + Math.random() * 0.14,
              maxLife: boosting ? 0.5 : 0.42,
              size: Math.random() > (boosting ? 0.38 : 0.6) ? 2 : 1,
              color: { r: 255, g: 255, b: 255 },
              kind: 'trail',
              gravity: 0,
            });
          }
        }
      }

      // Crisp pixel-art acceleration smoke puffs when launching, accelerating hard, or boosting!
      const accelRate = (spd - this.prevHeroSpeed) / Math.max(0.001, dt);
      const wantsMove = inputLen > 0.18 || boosting;
      const launchBurst = (boosting && !this.wasBoosting) || (this.prevHeroSpeed < 28 && spd >= 28 && wantsMove);
      if (launchBurst) {
        this.spawnAccelSmokeBurst(this.hero.x, this.hero.y, this.hero.vx, this.hero.vy, boosting ? 7 : 4);
        if (!boosting && accelRate > 120) {
          this.spawnSonicBoom(this.hero.x, this.hero.y, this.hero.vx, this.hero.vy, 0.58);
        }
      }
      // Extra Mach barrier shock ring when accelerating past high supersonic speed!
      if (wantsMove && this.prevHeroSpeed < 245 && spd >= 245 && boosting) {
        this.spawnSonicBoom(this.hero.x, this.hero.y, this.hero.vx, this.hero.vy, 0.85);
      }
      const isAccelerating =
        wantsMove && (accelRate > 65 || (boosting && spd > 22) || (inputLen > 0.4 && spd < 150));
      if (isAccelerating) {
        this.accelSmokeTimer += dt;
        const smokeInterval = boosting ? 0.026 : 0.052;
        while (this.accelSmokeTimer >= smokeInterval) {
          this.accelSmokeTimer -= smokeInterval;
          const dirLen = Math.max(1, spd);
          const bx = spd > 8 ? this.hero.vx / dirLen : this.hero.facing;
          const by = spd > 8 ? this.hero.vy / dirLen : 0;
          const nx = -by;
          const ny = bx;
          const spread = (Math.random() - 0.5) * (boosting ? 11 : 7);
          const puffShade = Math.random();
          const puffCol: RGB =
            puffShade > 0.45
              ? { r: 252, g: 248, b: 255 }
              : puffShade > 0.18
              ? { r: 230, g: 222, b: 238 }
              : { r: 204, g: 194, b: 218 };
          this.particles.push({
            x: this.hero.x - bx * (6 + Math.random() * 5) + nx * spread,
            y: this.hero.y - by * (6 + Math.random() * 5) + ny * spread,
            vx: -bx * (28 + Math.random() * 34) + nx * (Math.random() - 0.5) * 26,
            vy: -by * (28 + Math.random() * 34) + ny * (Math.random() - 0.5) * 26 - 8,
            life: (boosting ? 0.44 : 0.36) + Math.random() * 0.22,
            maxLife: boosting ? 0.66 : 0.58,
            size: (boosting ? 3 : 2) + (Math.random() > 0.5 ? 1 : 0),
            color: puffCol,
            kind: 'boost_smoke',
            gravity: -16,
          });
        }
      } else {
        this.accelSmokeTimer = Math.min(this.accelSmokeTimer, 0.02);
      }
      this.prevHeroSpeed = spd;

      // Subtle afterimage silhouette during turbo boost
      if (boosting && spd > 150) {
        this.ghostTimer += dt;
        if (this.ghostTimer > 0.055) {
          this.ghostTimer = 0;
          const snap = this.hero.getSilhouetteMask();
          this.afterimages.push({
            mask: new Uint8Array(snap.mask),
            size: snap.size,
            ox: snap.ox,
            oy: snap.oy,
            life: 0.2,
            maxLife: 0.2,
            color: { r: 224, g: 244, b: 255 },
          });
          if (this.afterimages.length > 4) this.afterimages.shift();
        }
      }
    }

    this.wasBoosting = boosting;
    this.firingThisFrame = firing;

    // Update hero articulated procedural animation & Verlet cape!
    this.hero.update(dt, this.time, this.mouseWorld, boosting, firing, windX);

    // Ambient smoke rising from rooftop chimneys
    this.chimneyTimer += dt;
    if (this.chimneyTimer > 0.18) {
      this.chimneyTimer = 0;
      for (const p of this.world.props) {
        if (p.alive && p.type === 'chimney' && Math.random() > 0.4) {
          this.particles.push({
            x: p.x + (Math.random() - 0.5) * 6,
            y: p.y - p.h - 2,
            vx: windX * 0.38 + (Math.random() - 0.5) * 10,
            vy: -16 - Math.random() * 14,
            life: 1.4 + Math.random() * 1.0,
            maxLife: 2.4,
            size: 5 + Math.floor(Math.random() * 3),
            color: { r: 162, g: 158, b: 174 },
            kind: 'smoke',
            gravity: -6,
          });
        }
      }
    }

    // Subtle rising steam from hot scorched rooftops
    this.steamTimer += dt;
    if (this.steamTimer > 0.14) {
      this.steamTimer = 0;
      for (const s of this.world.scorches) {
        if (s.heat > 0.4 && Math.random() > 0.55) {
          this.particles.push({
            x: s.x + (Math.random() - 0.5) * 3,
            y: s.y - 2,
            vx: windX * 0.25,
            vy: -18 - Math.random() * 10,
            life: 0.45,
            maxLife: 0.45,
            size: 2,
            color: { r: 255, g: 168, b: 96 },
            kind: 'ember',
            gravity: -12,
          });
        }
      }
    }

    // Handle eye-laser raycasts, molten scorches, sparks & prop destruction
    let hittingSomething = false;
    if (firing) {
      const origin = this.hero.joints.rightEye;
      const dx = this.mouseWorld.x - origin.x;
      const dy = this.mouseWorld.y - origin.y;
      const len = Math.hypot(dx, dy) || 1;
      const dir = { x: dx / len, y: dy / len };
      const hit = this.world.raycastLaser(origin, dir, 560);

      // Subtle glowing embers shedding straight off the eyes when firing
      if (Math.random() > 0.45) {
        this.particles.push({
          x: origin.x + dir.x * 4,
          y: origin.y + dir.y * 4,
          vx: dir.x * 65 + (Math.random() - 0.5) * 40,
          vy: dir.y * 65 + (Math.random() - 0.5) * 40,
          life: 0.18,
          maxLife: 0.18,
          size: 1,
          color: { r: 255, g: 196, b: 96 },
          kind: 'ember',
          gravity: 0,
        });
      }

      if (hit.hit) {
        hittingSomething = true;
        this.shake = Math.max(this.shake, 1.4);
        if (hit.kind === 'building' || hit.kind === 'ground') {
          this.world.addScorch(hit.x, hit.y);
        }
        if (hit.kind === 'building') {
          this.laserCarveTimer += dt;
          if (this.laserCarveTimer >= 0.16) {
            this.laserCarveTimer = 0;
            const sliced = this.world.damageBuildingAt(
              hit.x,
              hit.y,
              9,
              0,
              (cx, cy, col) => this.spawnConcreteDebris(cx, cy, col)
            );
            if (sliced.carved > 0) {
              this.handleCollapsedProps(sliced.droppedProps, 0);
              this.shake = Math.max(this.shake, 1.8);
            }
          }
        } else {
          this.laserCarveTimer = 0;
        }

        for (let i = 0; i < 4; i++) {
          const ang = Math.atan2(-dir.y, -dir.x) + (Math.random() - 0.5) * 2.0;
          const sp = 50 + Math.random() * 125;
          this.particles.push({
            x: hit.x,
            y: hit.y,
            vx: Math.cos(ang) * sp,
            vy: Math.sin(ang) * sp - 28,
            life: 0.24 + Math.random() * 0.28,
            maxLife: 0.52,
            size: Math.random() > 0.65 ? 2 : 1,
            color: Math.random() > 0.4 ? { r: 255, g: 236, b: 128 } : { r: 255, g: 98, b: 42 },
            kind: 'spark',
            gravity: 260,
          });
        }
        if (Math.random() > 0.25) {
          this.particles.push({
            x: hit.x + (Math.random() - 0.5) * 4,
            y: hit.y - 2,
            vx: windX * 0.35 + (Math.random() - 0.5) * 18,
            vy: -26 - Math.random() * 24,
            life: 0.55 + Math.random() * 0.5,
            maxLife: 1.05,
            size: 3 + Math.floor(Math.random() * 3),
            color: { r: 62, g: 56, b: 68 },
            kind: 'smoke',
            gravity: -18,
          });
        }

        if (hit.kind === 'prop' && hit.prop) {
          const p = hit.prop;
          p.hp -= dt * 42;
          p.hitFlash = 1;
          if (p.hp <= 0 && p.alive) {
            this.destroyProp(p, 0);
          }
        }
      } else {
        this.laserCarveTimer = 0;
      }
    } else {
      this.laserCarveTimer = 0;
    }

    // Update world props & scorches
    const heroSpeed = Math.hypot(this.hero.vx, this.hero.vy);
    this.world.update(dt, windX, this.hero.x, this.hero.y, heroSpeed, firing);

    this.sound.updateContinuous(clamp(heroSpeed / 260, 0, 1.3), firing, hittingSomething, Math.abs(windX));

    // Update afterimages
    for (let i = this.afterimages.length - 1; i >= 0; i--) {
      this.afterimages[i].life -= dt;
      if (this.afterimages[i].life <= 0) this.afterimages.splice(i, 1);
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      pt.vy += pt.gravity * dt;
      if (pt.kind === 'boost_smoke') {
        const drag = Math.exp(-dt * 3.4);
        pt.vx *= drag;
        pt.vy *= drag;
      }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      if (pt.kind === 'spark' || pt.kind === 'debris') {
        const fy = this.world.getFloorYAt(pt.x);
        if (pt.y > fy) {
          pt.y = fy;
          pt.vy *= -0.35;
          pt.vx *= 0.65;
        }
      }
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.life -= dt;
      if (sw.life <= 0) {
        this.shockwaves.splice(i, 1);
        continue;
      }
      const p = 1 - sw.life / sw.maxLife;
      sw.radius = lerp(4, sw.maxRadius, 1 - (1 - p) * (1 - p));
    }

    for (let i = this.blasts.length - 1; i >= 0; i--) {
      this.blasts[i].life -= dt;
      if (this.blasts[i].life <= 0) {
        this.blasts.splice(i, 1);
      }
    }

    this.flashAlpha = Math.max(0, this.flashAlpha - dt * 1.4);

    // Ultra-smooth bounded camera lookahead (eliminates left<->right whip!)
    const maxLookX = Math.min(28, this.buffer.width * 0.08);
    const maxLookY = Math.min(18, this.buffer.height * 0.06);
    const desiredLookX =
      clamp(this.hero.vx * 0.12, -maxLookX, maxLookX) +
      (firing ? clamp((this.mouseWorld.x - this.hero.x) * 0.05, -14, 14) : 0);
    const desiredLookY = clamp(this.hero.vy * 0.08, -maxLookY, maxLookY);
    this.camLookX = lerp(this.camLookX, desiredLookX, 1 - Math.exp(-dt * 2.0));
    this.camLookY = lerp(this.camLookY, desiredLookY, 1 - Math.exp(-dt * 2.2));

    const targetCamX = this.hero.x + this.camLookX - this.buffer.width * 0.5;
    const targetCamY = clamp(
      this.hero.y + this.camLookY - this.buffer.height * 0.48,
      CEILING_Y + 40,
      GROUND_Y - this.buffer.height + 28
    );
    this.camX = lerp(this.camX, targetCamX, 1 - Math.exp(-dt * 4.4));
    this.camY = lerp(this.camY, targetCamY, 1 - Math.exp(-dt * 4.2));
    this.shake = Math.max(0, this.shake - dt * 15);
  }

  private spawnDustBurst(x: number, y: number, count: number): void {
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * 14,
        y: y - 1,
        vx: (Math.random() - 0.5) * 65,
        vy: -18 - Math.random() * 28,
        life: 0.45 + Math.random() * 0.25,
        maxLife: 0.7,
        size: 2 + (Math.random() > 0.5 ? 1 : 0),
        color: { r: 214, g: 206, b: 196 },
        kind: 'dust',
        gravity: 35,
      });
    }
  }

  private spawnSonicBoom(x: number, y: number, vx: number, vy: number, power = 1.0): void {
    const spd = Math.hypot(vx, vy);
    const dx = spd > 6 ? vx / spd : this.hero.facing;
    const dy = spd > 6 ? vy / spd : 0;
    const nx = -dy;
    const ny = dx;

    if (power >= 0.8) {
      this.sound.playSonicBoom();
      this.shake = Math.max(this.shake, 4.4 * power);
      this.flashAlpha = Math.max(this.flashAlpha, 0.11 * power);
      this.flashColor = { r: 232, g: 244, b: 255 };
    }

    // Primary crisp tilted Mach shock ring
    this.shockwaves.push({
      x: x - dx * 2,
      y: y - dy * 2,
      radius: 5,
      maxRadius: Math.round(48 * power),
      life: 0.34,
      maxLife: 0.34,
      color: { r: 255, g: 255, b: 255 },
      kind: 'sonic',
      dirX: dx,
      dirY: dy,
      thickness: power >= 0.8 ? 2 : 1,
    });

    // Secondary delayed outer echo ring trailing slightly behind hero
    this.shockwaves.push({
      x: x - dx * 8,
      y: y - dy * 8,
      radius: 3,
      maxRadius: Math.round(34 * power),
      life: 0.28,
      maxLife: 0.28,
      color: { r: 210, g: 234, b: 255 },
      kind: 'sonic',
      dirX: dx,
      dirY: dy,
      thickness: 1,
    });

    // Radial crisp white vapor streaks shooting straight outward along the shock ring plane
    const puffCount = power >= 0.8 ? 10 : 6;
    for (let i = 0; i < puffCount; i++) {
      const sign = i % 2 === 0 ? 1 : -1;
      const spread = (Math.random() * 0.65 + 0.35) * sign;
      const radialSpd = (55 + Math.random() * 55) * power;
      this.particles.push({
        x: x - dx * 3 + nx * spread * 6,
        y: y - dy * 3 + ny * spread * 6,
        vx: nx * spread * radialSpd - dx * (20 + Math.random() * 24),
        vy: ny * spread * radialSpd - dy * (20 + Math.random() * 24),
        life: 0.24 + Math.random() * 0.14,
        maxLife: 0.38,
        size: i % 3 === 0 ? 2 : 1,
        color: i % 2 === 0 ? { r: 255, g: 255, b: 255 } : { r: 216, g: 236, b: 255 },
        kind: 'trail',
        gravity: 0,
      });
    }
  }

  private spawnAccelSmokeBurst(x: number, y: number, vx: number, vy: number, count: number): void {
    const spd = Math.hypot(vx, vy);
    const bx = spd > 8 ? vx / spd : this.hero.facing;
    const by = spd > 8 ? vy / spd : 0;
    const nx = -by;
    const ny = bx;
    for (let i = 0; i < count; i++) {
      const spread = (Math.random() - 0.5) * 18;
      const shade = Math.random();
      const col: RGB =
        shade > 0.4
          ? { r: 255, g: 252, b: 255 }
          : shade > 0.15
          ? { r: 232, g: 224, b: 240 }
          : { r: 202, g: 192, b: 216 };
      this.particles.push({
        x: x - bx * (5 + Math.random() * 4) + nx * spread * 0.6,
        y: y - by * (5 + Math.random() * 4) + ny * spread * 0.6,
        vx: -bx * (32 + Math.random() * 48) + nx * spread * 2.4,
        vy: -by * (32 + Math.random() * 48) + ny * spread * 2.4 - 6,
        life: 0.42 + Math.random() * 0.24,
        maxLife: 0.66,
        size: 3 + (Math.random() > 0.4 ? 1 : 0),
        color: col,
        kind: 'boost_smoke',
        gravity: -18,
      });
    }
  }

  private render(): void {
    const buf = this.buffer;
    const preset = SKY_PRESETS[this.config.timeOfDay];

    const shX = this.shake > 0.05 ? Math.round((Math.random() - 0.5) * this.shake * 2) : 0;
    const shY = this.shake > 0.05 ? Math.round((Math.random() - 0.5) * this.shake * 2) : 0;
    const rCamX = Math.round(this.camX) + shX;
    const rCamY = Math.round(this.camY) + shY;

    // 1. Background banded sky, clean layered sun & responsive parallax metropolis skyline
    this.world.renderBackground(buf, rCamX - this.bgWrapOffset, rCamY, preset, this.time);

    // 2. Foreground buildings, cables, streetlamps & destructible props
    this.world.renderForeground(buf, rCamX, rCamY, preset, this.time);

    // 3. Smoke, dust, debris, fireballs & crisp white pixel flight trail behind hero
    for (const pt of this.particles) {
      if (pt.kind === 'spark') continue;
      const sx = Math.round(pt.x - rCamX);
      const sy = Math.round(pt.y - rCamY);
      const t = pt.life / pt.maxLife;
      if (pt.kind === 'trail') {
        // Pure crisp white pixel trail (steps from 2x2 white down to 1x1 pixel!)
        const sz = t > 0.45 ? pt.size : 1;
        if (t > 0.25) {
          buf.fillRect(sx, sy, sz, sz, packRGB(pt.color), 0);
        } else {
          buf.blendRect(sx, sy, 1, 1, pt.color.r, pt.color.g, pt.color.b, t * 3.0);
        }
      } else if (pt.kind === 'boost_smoke') {
        // Crisp stepped 16-bit pixel smoke puff (expands then shrinks cleanly while fading)
        const rad =
          t > 0.68
            ? Math.max(2, Math.round(pt.size * (0.75 + (1 - t) * 1.4)))
            : Math.max(1, Math.round(pt.size * (0.45 + t * 0.95)));
        if (t > 0.42) {
          buf.fillCircle(sx, sy, rad, packRGB(pt.color), 0);
        } else {
          const halfR = Math.max(1, Math.round(rad * 0.9));
          buf.blendRect(sx - halfR, sy - halfR, halfR * 2, halfR * 2, pt.color.r, pt.color.g, pt.color.b, t * 2.1);
        }
      } else if (pt.kind === 'smoke' || pt.kind === 'dust') {
        // Chunky crisp 16-bit pixel puff (opaque core, shrinks cleanly into pixels as it fades)
        const rad =
          t > 0.65
            ? Math.max(2, Math.round(pt.size * (0.7 + (1 - t) * 1.0)))
            : Math.max(1, Math.round(pt.size * (0.25 + t * 0.95)));
        if (t > 0.35) {
          buf.fillCircle(sx, sy, Math.max(1, Math.round(rad * 0.65)), packRGB(pt.color), 0);
        } else {
          const halfR = Math.max(1, Math.round(rad * 0.55));
          for (let py = sy - halfR; py <= sy + halfR; py++) {
            for (let px = sx - halfR; px <= sx + halfR; px++) {
              if (((px + py) & 1) === 0) {
                buf.setPixel(px, py, packRGB(pt.color), 0);
              }
            }
          }
        }
      } else if (pt.kind === 'fire') {
        // Crisp 16-bit opaque fire pellet with dark crimson rim (zero blurry glow!)
        const rad = Math.max(1, Math.round(pt.size * (0.45 + t * 0.55)));
        const col =
          t > 0.72
            ? { r: 255, g: 248, b: 204 }
            : t > 0.45
            ? { r: 255, g: 196, b: 56 }
            : t > 0.22
            ? { r: 238, g: 92, b: 36 }
            : { r: 162, g: 34, b: 40 };
        if (rad >= 2) {
          buf.fillCircle(sx, sy, rad + 1, packRGB({ r: 58, g: 22, b: 32 }), 0);
        }
        buf.fillCircle(sx, sy, rad, packRGB(col), 0);
      } else {
        buf.fillRect(sx, sy, pt.size, pt.size, packRGB(pt.color), 0);
      }
    }

    // 3B. Iconic multi-stage opaque 16-bit pixel-art explosion domes!
    this.renderPixelBlasts(buf, rCamX, rCamY);

    // 4. Subtle turbo afterimage silhouettes
    for (const ghost of this.afterimages) {
      const alpha = (ghost.life / ghost.maxLife) * 0.34;
      const dxBase = ghost.ox - rCamX;
      const dyBase = ghost.oy - rCamY;
      for (let sy = 0; sy < ghost.size; sy += 1) {
        const py = dyBase + sy;
        if (py < 0 || py >= buf.height) continue;
        const row = sy * ghost.size;
        for (let sx = 0; sx < ghost.size; sx += 1) {
          if (ghost.mask[row + sx] === 1) {
            const px = dxBase + sx;
            if (px >= 0 && px < buf.width) {
              buf.blendPixel(px, py, ghost.color.r, ghost.color.g, ghost.color.b, alpha);
            }
          }
        }
      }
    }

    // 5. Shockwave rings (oriented elliptical Mach vapor cones for acceleration + circular blasts)
    for (const sw of this.shockwaves) {
      const alpha = sw.life / sw.maxLife;
      const sx = sw.x - rCamX;
      const sy = sw.y - rCamY;
      if (sw.kind === 'sonic') {
        const dx = sw.dirX ?? 1;
        const dy = sw.dirY ?? 0;
        const nx = -dy;
        const ny = dx;
        const rx = sw.radius * 0.42;
        const ry = sw.radius;
        const steps = Math.max(24, Math.ceil(ry * 4.5));
        const rimCol = sw.color;
        const trailCol = { r: 190, g: 224, b: 255 };
        if (alpha > 0.55) {
          buf.drawGlow(sx, sy, Math.min(28, ry * 0.72), { r: 224, g: 242, b: 255 }, (alpha - 0.5) * 0.42, true);
        }
        for (let i = 0; i < steps; i++) {
          const ang = (i / steps) * Math.PI * 2;
          const ca = Math.cos(ang);
          const sa = Math.sin(ang);
          const px = Math.round(sx + dx * ca * rx + nx * sa * ry);
          const py = Math.round(sy + dy * ca * rx + ny * sa * ry);
          buf.blendPixel(px, py, rimCol.r, rimCol.g, rimCol.b, alpha * 0.96);
          if ((sw.thickness ?? 1) >= 2 && alpha > 0.25) {
            const px2 = Math.round(px - dx);
            const py2 = Math.round(py - dy);
            buf.blendPixel(px2, py2, trailCol.r, trailCol.g, trailCol.b, alpha * 0.72);
          }
          if (alpha > 0.4 && (i & 3) === 0) {
            const px3 = Math.round(sx + dx * ca * (rx * 0.78) + nx * sa * (ry * 0.88));
            const py3 = Math.round(sy + dy * ca * (rx * 0.78) + ny * sa * (ry * 0.88));
            buf.blendPixel(px3, py3, 255, 255, 255, alpha * 0.52);
          }
        }
      } else {
        // Crisp stepped 16-bit pixel blast ring (solid opaque early, checkerboard dissolve late!)
        const rx = Math.round(sw.radius);
        const steps = Math.max(20, Math.ceil(rx * 6.5));
        const col = packRGB(sw.color);
        for (let i = 0; i < steps; i++) {
          if (alpha < 0.38 && (i & 1) === 1) continue;
          const ang = (i / steps) * Math.PI * 2;
          const px = Math.round(sx + Math.cos(ang) * rx);
          const py = Math.round(sy + Math.sin(ang) * rx);
          buf.setPixel(px, py, col, 0);
          if (alpha > 0.65) {
            buf.setPixel(px + Math.round(Math.cos(ang)), py + Math.round(Math.sin(ang)), col, 0);
          }
        }
      }
    }

    // 6. Hero + realistic Verlet cape with automatic 1px outline, dynamic lighting & hypersonic red-hot front!
    this.hero.render(buf, rCamX, rCamY, preset.sunDir, preset.ambientLight, this.ionizePower);

    // 6B. Curved hypersonic ionization plasma bow-shock sheath (strictly only at extreme speed!)
    if (this.ionizePower > 0.04) {
      this.renderIonizationBow(buf, rCamX, rCamY, this.ionizePower);
    }

    // 7. Blazing dual eye heat-vision lasers with traveling energy pulses!
    if (this.hero.laserPower > 0.08) {
      this.renderEyeLasers(buf, rCamX, rCamY);
    }

    // 8. Bright sparks on top
    for (const pt of this.particles) {
      if (pt.kind !== 'spark') continue;
      const sx = Math.round(pt.x - rCamX);
      const sy = Math.round(pt.y - rCamY);
      const col = pt.life / pt.maxLife > 0.45 ? { r: 255, g: 248, b: 175 } : pt.color;
      buf.fillRect(sx, sy, pt.size, pt.size, packRGB(col), 0);
    }

    // 11. Subtle explosive screen flash tint
    if (this.flashAlpha > 0.01) {
      buf.blendRect(0, 0, buf.width, buf.height, this.flashColor.r, this.flashColor.g, this.flashColor.b, this.flashAlpha);
    }

    // 12. Optional procedural skeleton & cloth Verlet mesh inspector
    if (this.config.showSkeleton) {
      this.hero.renderSkeletonDebug(buf, rCamX, rCamY);
    }

    this.offCtx.putImageData(buf.imageData, 0, 0);
    this.ctx.imageSmoothingEnabled = false;
    this.ctx.drawImage(this.offscreen, 0, 0, this.canvas.width, this.canvas.height);
  }

  private renderEyeLasers(buf: PixelBuffer, camX: number, camY: number): void {
    const lp = this.hero.laserPower;
    const j = this.hero.joints;
    const eyes = [j.leftEye, j.rightEye];
    const pulse = 0.88 + Math.sin(this.time * 42) * 0.12;
    const flicker = 0.82 + Math.sin(this.time * 57) * 0.18;

    // 1. Subtle dynamic atmospheric crimson wash when firing heat vision
    buf.blendRect(0, 0, buf.width, buf.height, 255, 42, 32, 0.045 * lp * flicker);

    // 2. Dynamic point illumination cast forward from eyes onto hero face, hair, suit & nearby air
    const midEyeX = (j.leftEye.x + j.rightEye.x) * 0.5 - camX;
    const midEyeY = (j.leftEye.y + j.rightEye.y) * 0.5 - camY;
    buf.drawGlow(midEyeX, midEyeY, 34 * lp, { r: 255, g: 56, b: 36 }, 0.34 * lp * flicker);

    for (let eIdx = 0; eIdx < eyes.length; eIdx++) {
      const eye = eyes[eIdx];
      const dx = this.mouseWorld.x - eye.x;
      const dy = this.mouseWorld.y - eye.y;
      const len = Math.hypot(dx, dy) || 1;
      const dir = { x: dx / len, y: dy / len };
      const hit = this.world.raycastLaser(eye, dir, 560);

      const x0 = eye.x - camX;
      const y0 = eye.y - camY;
      const x1 = hit.x - camX;
      const y1 = hit.y - camY;
      const dist = hit.dist;

      // Cast dynamic crimson-orange light pools along the ENTIRE beam path (lights up clouds, drones, walls!)
      if (eIdx === 0) {
        const lightStep = 22;
        for (let d = 14; d < dist; d += lightStep) {
          const lx = x0 + dir.x * d;
          const ly = y0 + dir.y * d;
          if (lx < -40 || lx > buf.width + 40 || ly < -40 || ly > buf.height + 40) continue;
          buf.drawGlow(lx, ly, 26 * lp, { r: 255, g: 48, b: 32 }, 0.24 * lp * flicker);
        }
      }

      // Draw crisp layered beam core (wide red glow -> amber plasma -> blinding white core)
      const steps = Math.max(1, Math.ceil(dist));
      const nx = -dir.y;
      const ny = dir.x;

      for (let i = 0; i <= steps; i++) {
        const px = x0 + dir.x * i;
        const py = y0 + dir.y * i;
        const wave = Math.sin(i * 0.24 - this.time * 38) * 0.5 + 0.5;
        const haloR = (3.2 + wave * 1.6) * lp * pulse;
        for (let k = -Math.ceil(haloR); k <= Math.ceil(haloR); k++) {
          const ak = Math.abs(k);
          if (ak <= haloR) {
            const g = (1 - ak / (haloR + 0.6)) * (0.68 + wave * 0.32) * lp;
            buf.addPixel(px + nx * k, py + ny * k, 255, 42 + wave * 28, 48, g);
          }
        }
        const innerCol = packRGB(mixRGB({ r: 255, g: 76, b: 44 }, { r: 255, g: 222, b: 102 }, lp * (0.78 + wave * 0.22)));
        buf.setPixel(px + nx * 0.85, py + ny * 0.85, innerCol);
        buf.setPixel(px - nx * 0.85, py - ny * 0.85, innerCol);
        buf.setPixel(px, py, packRGB({ r: 255, g: 252, b: 230 }));
      }

      // Massive dynamic fiery crater illumination lighting up surrounding buildings, windows & smoke!
      if (hit.hit) {
        if (eIdx === 0) {
          buf.drawGlow(x1, y1, 64 * lp * flicker, { r: 255, g: 58, b: 28 }, 0.36 * lp * flicker);
          buf.drawGlow(x1, y1, 32 * lp * pulse, { r: 255, g: 132, b: 48 }, 0.55 * lp * pulse);
        }
        buf.drawGlow(x1, y1, (16 + Math.sin(this.time * 30) * 3) * lp, { r: 255, g: 78, b: 38 }, 0.92 * lp);
        buf.drawCircleOutline(x1, y1, 4.5 + ((this.time * 28) % 6), packRGB({ r: 255, g: 204, b: 96 }), 0.72 * lp);
        buf.fillCircle(x1, y1, 3.8 * pulse * lp, packRGB({ r: 255, g: 248, b: 208 }), 0);
      }
    }
  }

  private renderIonizationBow(buf: PixelBuffer, camX: number, camY: number, power: number): void {
    const spd = Math.hypot(this.hero.vx, this.hero.vy);
    if (spd < 10) return;
    const dx = this.hero.vx / spd;
    const dy = this.hero.vy / spd;
    const nx = -dy;
    const ny = dx;

    const flicker = 0.86 + Math.sin(this.time * 48) * 0.14;
    const noseX = this.hero.x - camX + dx * 12;
    const noseY = this.hero.y - camY + dy * 12;

    // Warm crimson-orange air friction glow hugging the leading nose
    buf.drawGlow(noseX, noseY, 16 + power * 10, { r: 255, g: 66, b: 28 }, 0.36 * power * flicker);

    // Layered parabolic plasma bow-shock arc curving around front & peeling back past the shoulders!
    const arcHalfSpan = 10 + power * 6.5;
    const sweepBack = 14 + power * 10;
    const samples = 44;

    for (let i = 0; i <= samples; i++) {
      const s = (i / samples) * 2 - 1; // -1..+1 across bow
      const edgeFade = 1 - s * s * 0.72;
      const flutter = Math.sin(s * 9 - this.time * 36) * 0.75 * Math.abs(s);

      const back = s * s * sweepBack;
      const side = s * arcHalfSpan + flutter * (s >= 0 ? 1 : -1);
      const bx = noseX - dx * back + nx * side;
      const by = noseY - dy * back + ny * side;

      // Outer crimson plasma sheath
      for (const layerOff of [2, 1]) {
        const ox = Math.round(bx - dx * layerOff);
        const oy = Math.round(by - dy * layerOff);
        const a = (layerOff === 1 ? 0.82 : 0.48) * power * edgeFade * flicker;
        buf.blendPixel(ox, oy, 255, layerOff === 1 ? 82 : 34, 24, a);
      }

      // Fiery orange mid-band
      buf.blendPixel(Math.round(bx), Math.round(by), 255, 146, 52, power * edgeFade * 0.92 * flicker);

      // White-hot leading bow crest near the apex
      if (Math.abs(s) < 0.62 && power > 0.25) {
        const crestA = (1 - Math.abs(s) / 0.62) * power * 0.95;
        buf.blendPixel(
          Math.round(bx + dx * 0.8),
          Math.round(by + dy * 0.8),
          255,
          242,
          184,
          crestA
        );
      }
    }
  }

  private renderPixelBlasts(buf: PixelBuffer, camX: number, camY: number): void {
    const colOutline = packRGB({ r: 42, g: 24, b: 38 });
    const colSmokeDark = packRGB({ r: 62, g: 48, b: 68 });
    const colSmokeMid = packRGB({ r: 98, g: 82, b: 102 });
    const colRed = packRGB({ r: 204, g: 38, b: 42 });
    const colOrange = packRGB({ r: 255, g: 126, b: 32 });
    const colYellow = packRGB({ r: 255, g: 222, b: 78 });
    const colWhite = packRGB({ r: 255, g: 252, b: 228 });

    for (const blast of this.blasts) {
      const p = 1 - blast.life / blast.maxLife; // 0..1 progress
      const bx = Math.round(blast.x - camX);
      const by = Math.round(blast.y - camY);

      // Phase 0: Punchy solid pixel flash starburst (frames 0..0.14)
      if (p < 0.14) {
        const r = Math.max(4, Math.round((8 + p * 85) * blast.scale));
        buf.fillCircle(bx, by - Math.round(3 * blast.scale), r + 1, colYellow, 0);
        buf.fillCircle(bx, by - Math.round(3 * blast.scale), Math.max(3, r - 2), colWhite, 0);
        // Sharp pixel cross rays
        const ray = Math.round(r * 1.45);
        buf.fillRect(bx - ray, by - Math.round(3 * blast.scale) - 1, ray * 2, 2, colWhite, 0);
        buf.fillRect(bx - 1, by - Math.round(3 * blast.scale) - ray, 2, ray * 2, colWhite, 0);
        continue;
      }

      // 4 crisp painter-ordered passes across all overlapping lobes so the whole dome shares one unified outline!
      const active: { lx: number; ly: number; lr: number; lp: number }[] = [];
      for (const l of blast.lobes) {
        const lp = clamp((p - l.delay) / Math.max(0.18, 1 - l.delay), 0, 1);
        if (lp <= 0) continue;
        const easeOut = 1 - (1 - lp) * (1 - lp);
        const expand = lp < 0.35 ? 0.55 + (lp / 0.35) * 0.55 : Math.max(0, 1.1 - ((lp - 0.35) / 0.65) * 0.92);
        const lr = Math.round(l.r * expand);
        if (lr < 1) continue;
        active.push({
          lx: Math.round(bx + l.ox * (0.45 + easeOut * 0.72)),
          ly: Math.round(by + l.oy * (0.45 + easeOut * 0.65) - l.rise * easeOut),
          lr,
          lp,
        });
      }

      // Pass 1: Unified dark pixel silhouette outline
      for (const a of active) {
        if (a.lp < 0.86) buf.fillCircle(a.lx, a.ly, a.lr + 1, colOutline, 0);
      }
      // Pass 2: Outer band (crimson fire -> dark chunky smoke as it cools!)
      for (const a of active) {
        const col = a.lp < 0.42 ? colRed : a.lp < 0.66 ? colSmokeDark : colSmokeMid;
        buf.fillCircle(a.lx, a.ly, a.lr, col, 0);
      }
      // Pass 3: Mid vivid orange / lit smoke highlight (offset slightly toward sun/top!)
      for (const a of active) {
        if (a.lr >= 3 && a.lp < 0.68) {
          const mr = Math.max(2, Math.round(a.lr * 0.76));
          const col = a.lp < 0.42 ? colOrange : colRed;
          buf.fillCircle(a.lx - 1, a.ly - 1, mr, col, 0);
        }
      }
      // Pass 4: Hot yellow & white inner core pockets
      for (const a of active) {
        if (a.lr >= 4 && a.lp < 0.44) {
          const yr = Math.max(2, Math.round(a.lr * 0.5));
          buf.fillCircle(a.lx - 1, a.ly - 1, yr, colYellow, 0);
          if (a.lp < 0.28 && yr >= 3) {
            buf.fillCircle(a.lx - 1, a.ly - 1, Math.max(1, yr - 2), colWhite, 0);
          }
        }
      }
    }
  }
}
