import { PixelBuffer, mixRGB, packRGB } from './pixelBuffer';
import { clamp, lerp, smoothstep } from './spring';
import { GROUND_Y, RGB, SkyPreset, Vec2, WORLD_WIDTH } from './types';

export interface Building {
  x: number;
  w: number;
  topY: number; // baseline original roof Y (kept intact for window layout alignment)
  cellSize: number;
  cols: number;
  rows: number;
  cells: Uint8Array; // 1 = solid structural block, 0 = destroyed
  cellFlash: Float32Array; // brief white/orange hit flash on newly exposed fracture edges
  damaged: boolean;
  destroyedCount: number;
  tone: number; // 0..2 subtle shade variation
  style: number; // 0 = flat, 1 = stepped, 2 = glass tower
  windowSeed: number;
  hasBeacon: boolean;
}

export type PropType =
  | 'antenna'
  | 'water_tower'
  | 'crate'
  | 'ac_unit'
  | 'billboard'
  | 'satellite'
  | 'barrel'
  | 'chimney';

export interface DestructibleProp {
  id: number;
  type: PropType;
  x: number;
  y: number; // bottom-center for rooftop props
  w: number;
  h: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  hitFlash: number;
  explosive: boolean;
  accentHue: number;
}

export interface ScorchMark {
  x: number;
  y: number;
  heat: number; // 1 = incandescent white/yellow -> cools to 0 charred black
  radius: number;
}

interface Star {
  x: number;
  y: number;
  bright: number;
}

interface SkyTower {
  x: number;
  w: number;
  h: number;
  seed: number;
  hasStep: boolean;
  hasAntenna: boolean;
  hasCrane: boolean;
  hasBridgeToNext: boolean;
  bridgeOffset: number;
  isSuspension: boolean;
  hasRedLights: boolean;
  isGoldCap: boolean;
  hasArchGap: boolean;
}

interface CableSpan {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  sag: number;
}

interface SpaceStar {
  x: number;
  y: number;
  layer: number; // 0 = far, 1 = mid, 2 = bright foreground
  bright: number;
  phase: number;
  speed: number;
  color: RGB;
  diamond: boolean;
}

interface NebulaBlob {
  x: number;
  y: number;
  rx: number;
  ry: number;
  color: RGB;
  alpha: number;
  layer: number;
}

// Deterministic pseudo-random generator for clean handcrafted-feeling city layout
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface RayHit {
  hit: boolean;
  x: number;
  y: number;
  dist: number;
  kind: 'none' | 'building' | 'prop' | 'ground';
  prop?: DestructibleProp;
}

export class SandboxWorld {
  buildings: Building[] = [];
  props: DestructibleProp[] = [];
  scorches: ScorchMark[] = [];

  private stars: Star[] = [];
  private spaceStars: SpaceStar[] = [];
  private nebulaBlobs: NebulaBlob[] = [];
  private layer1: SkyTower[] = []; // Farthest dusty rose-pink skyline
  private layer2: SkyTower[] = []; // Mid-far plum-mauve skyline with suspension bridge
  private layer3: SkyTower[] = []; // Mid-near twilight purple-slate skyline + viaduct
  private layer4: SkyTower[] = []; // Deep dark teal lower skyline + highway girders
  private cables: CableSpan[] = [];
  private rng = mulberry32(421337);

  // Precomputed ragged pixel sun profile offsets (static crisp silhouette)
  private sunFringe: number[] = [];

  constructor() {
    this.buildSkyAndParallax();
    this.buildForegroundCity();
    this.resetProps();
  }

  private buildSkyAndParallax(): void {
    const r = this.rng;

    // Static stars for night mode
    this.stars = [];
    for (let i = 0; i < 110; i++) {
      this.stars.push({
        x: Math.floor(r() * 640),
        y: Math.floor(r() * 200),
        bright: 0.45 + r() * 0.55,
      });
    }

    // Lush 3-layer parallax deep-space starfield with delicate tinted stars & 4-point sparkles
    this.spaceStars = [];
    const starTints: RGB[] = [
      { r: 255, g: 255, b: 255 },
      { r: 210, g: 232, b: 255 },
      { r: 255, g: 232, b: 196 },
      { r: 232, g: 204, b: 255 },
      { r: 178, g: 244, b: 255 },
    ];
    for (let i = 0; i < 240; i++) {
      const layer = i < 130 ? 0 : i < 205 ? 1 : 2;
      this.spaceStars.push({
        x: r() * 720,
        y: r() * 520,
        layer,
        bright: layer === 0 ? 0.35 + r() * 0.4 : layer === 1 ? 0.6 + r() * 0.35 : 0.85 + r() * 0.15,
        phase: r() * Math.PI * 2,
        speed: 1.1 + r() * 2.2,
        color: starTints[Math.floor(r() * starTints.length)],
        diamond: layer === 2 && r() > 0.52,
      });
    }

    // Sweeping diagonal pixel-art cosmic nebula ribbons (plum, rose-magenta, sapphire, teal & stardust gold)
    this.nebulaBlobs = [];
    const nebulaColors: RGB[] = [
      { r: 138, g: 56, b: 176 },
      { r: 212, g: 78, b: 146 },
      { r: 64, g: 112, b: 218 },
      { r: 52, g: 172, b: 198 },
      { r: 238, g: 158, b: 118 },
    ];
    for (let i = 0; i < 28; i++) {
      const bandT = i / 28;
      const baseX = bandT * 680 + (r() - 0.5) * 90;
      const baseY = 95 + Math.sin(bandT * Math.PI * 2 + 0.5) * 78 + (r() - 0.5) * 85;
      this.nebulaBlobs.push({
        x: baseX,
        y: baseY,
        rx: 28 + Math.floor(r() * 44),
        ry: 16 + Math.floor(r() * 26),
        color: nebulaColors[i % nebulaColors.length],
        alpha: 0.1 + r() * 0.12,
        layer: i % 2,
      });
    }

    // Precompute ragged sparkling pixel sun corona fringe (like iconic 16-bit reference)
    this.sunFringe = [];
    for (let i = 0; i < 128; i++) {
      const a = (i / 128) * Math.PI * 2;
      const spike =
        Math.sin(a * 7 + 0.4) * 2.1 +
        Math.sin(a * 17 + 1.9) * 1.9 +
        Math.cos(a * 29 + 0.7) * 1.6 +
        (r() - 0.35) * 3.4;
      this.sunFringe.push(clamp(Math.round(spike), -2, 6));
    }

    // Layer 1: Dense tall far high-rises framing the giant white sun
    this.layer1 = [];
    let x1 = 0;
    while (x1 < 960) {
      const w = 26 + Math.floor(r() * 34);
      const h = 92 + Math.floor(r() * 78);
      this.layer1.push({
        x: x1,
        w,
        h,
        seed: Math.floor(r() * 9999),
        hasStep: r() > 0.4,
        hasAntenna: r() > 0.52,
        hasCrane: r() > 0.88,
        hasBridgeToNext: r() > 0.62,
        bridgeOffset: 10 + Math.floor(r() * 18),
        isSuspension: false,
        hasRedLights: r() > 0.45,
        isGoldCap: r() > 0.8,
        hasArchGap: false,
      });
      x1 += w + Math.floor(r() * 10);
    }

    // Layer 2: Mid-far plum-mauve skyline with skybridges, suspension cables & rooftop arches
    this.layer2 = [];
    let x2 = 0;
    while (x2 < 1040) {
      const w = 32 + Math.floor(r() * 38);
      const h = 68 + Math.floor(r() * 74);
      this.layer2.push({
        x: x2,
        w,
        h,
        seed: Math.floor(r() * 9999),
        hasStep: r() > 0.5,
        hasAntenna: r() > 0.6,
        hasCrane: r() > 0.85,
        hasBridgeToNext: r() > 0.65,
        bridgeOffset: 12 + Math.floor(r() * 20),
        isSuspension: r() > 0.78,
        hasRedLights: r() > 0.4,
        isGoldCap: r() > 0.82,
        hasArchGap: r() > 0.82,
      });
      x2 += w + 4 + Math.floor(r() * 22);
    }

    // Layer 3: Mid-near slate purple-teal skyline behind elevated viaduct
    this.layer3 = [];
    let x3 = 0;
    while (x3 < 1120) {
      const w = 36 + Math.floor(r() * 44);
      const h = 50 + Math.floor(r() * 68);
      this.layer3.push({
        x: x3,
        w,
        h,
        seed: Math.floor(r() * 9999),
        hasStep: r() > 0.55,
        hasAntenna: r() > 0.7,
        hasCrane: false,
        hasBridgeToNext: false,
        bridgeOffset: 0,
        isSuspension: false,
        hasRedLights: r() > 0.48,
        isGoldCap: false,
        hasArchGap: false,
      });
      x3 += w + 8 + Math.floor(r() * 28);
    }

    // Layer 4: Dark teal-black distant base skyline framing the lower horizon
    this.layer4 = [];
    let x4 = 0;
    while (x4 < 1200) {
      const w = 44 + Math.floor(r() * 52);
      const h = 42 + Math.floor(r() * 64);
      this.layer4.push({
        x: x4,
        w,
        h,
        seed: Math.floor(r() * 9999),
        hasStep: r() > 0.5,
        hasAntenna: false,
        hasCrane: false,
        hasBridgeToNext: false,
        bridgeOffset: 0,
        isSuspension: false,
        hasRedLights: r() > 0.35,
        isGoldCap: false,
        hasArchGap: false,
      });
      x4 += w + 10 + Math.floor(r() * 34);
    }
  }

  private buildForegroundCity(): void {
    const r = mulberry32(991177);
    this.buildings = [];
    let x = 0;
    while (x < WORLD_WIDTH - 48) {
      const w = 118 + Math.floor(r() * 104);
      const clampedW = Math.min(w, WORLD_WIDTH - x);
      const h = 165 + Math.floor(r() * 165);
      const topY = GROUND_Y - h;
      const cellSize = 8;
      const cols = Math.max(1, Math.ceil(clampedW / cellSize));
      const rows = Math.max(1, Math.ceil((GROUND_Y - topY) / cellSize));
      const cells = new Uint8Array(cols * rows);
      cells.fill(1);
      this.buildings.push({
        x,
        w: clampedW,
        topY,
        cellSize,
        cols,
        rows,
        cells,
        cellFlash: new Float32Array(cols * rows),
        damaged: false,
        destroyedCount: 0,
        tone: Math.floor(r() * 3),
        style: Math.floor(r() * 3),
        windowSeed: Math.floor(r() * 10000),
        hasBeacon: h > 220 || r() > 0.45,
      });
      x += clampedW + 28 + Math.floor(r() * 34);
    }

    // Hanging catenary cables connecting adjacent rooftops
    this.cables = [];
    for (let i = 0; i < this.buildings.length - 1; i++) {
      const a = this.buildings[i];
      const b = this.buildings[i + 1];
      const gap = b.x - (a.x + a.w);
      if (gap > 20 && gap < 68 && Math.abs(a.topY - b.topY) < 76 && r() > 0.3) {
        this.cables.push({
          x0: a.x + a.w - 4,
          y0: a.topY + 6,
          x1: b.x + 4,
          y1: b.topY + 6,
          sag: 14 + r() * 14,
        });
      }
    }
  }

  resetProps(): void {
    const r = mulberry32(552211);
    this.scorches = [];
    this.props = [];
    // Restore every skyscraper to pristine structural state!
    for (const b of this.buildings) {
      b.cells.fill(1);
      b.cellFlash.fill(0);
      b.damaged = false;
      b.destroyedCount = 0;
    }
    let id = 1;

    for (const b of this.buildings) {
      const pad = 20;
      if (b.w < 72) continue;

      if (r() > 0.28) {
        const ax = b.x + pad + r() * (b.w - pad * 2);
        this.props.push({
          id: id++,
          type: 'antenna',
          x: ax,
          y: b.topY,
          w: 12,
          h: 44 + Math.floor(r() * 30),
          hp: 28,
          maxHp: 28,
          alive: true,
          hitFlash: 0,
          explosive: false,
          accentHue: 0,
        });
      }

      if (b.w > 118 && r() > 0.4) {
        const sx = b.x + b.w * 0.5 + (r() - 0.5) * 26;
        this.props.push({
          id: id++,
          type: 'billboard',
          x: sx,
          y: b.topY,
          w: 52,
          h: 36,
          hp: 42,
          maxHp: 42,
          alive: true,
          hitFlash: 0,
          explosive: false,
          accentHue: Math.floor(r() * 3),
        });
      } else if (b.w > 122 && r() > 0.3) {
        const wx = b.x + b.w * (r() > 0.5 ? 0.3 : 0.7);
        this.props.push({
          id: id++,
          type: 'water_tower',
          x: wx,
          y: b.topY,
          w: 34,
          h: 48,
          hp: 60,
          maxHp: 60,
          alive: true,
          hitFlash: 0,
          explosive: false,
          accentHue: 0,
        });
      } else if (r() > 0.32) {
        const ux = b.x + 24 + r() * (b.w - 48);
        const isSat = r() > 0.5;
        this.props.push({
          id: id++,
          type: isSat ? 'satellite' : 'ac_unit',
          x: ux,
          y: b.topY,
          w: 24,
          h: isSat ? 24 : 18,
          hp: 34,
          maxHp: 34,
          alive: true,
          hitFlash: 0,
          explosive: false,
          accentHue: 0,
        });
      }

      if (r() > 0.45) {
        this.props.push({
          id: id++,
          type: 'chimney',
          x: b.x + 18 + r() * 24,
          y: b.topY,
          w: 14,
          h: 28,
          hp: 38,
          maxHp: 38,
          alive: true,
          hitFlash: 0,
          explosive: false,
          accentHue: 0,
        });
      }

      if (r() > 0.32) {
        const bx = b.x + 24 + r() * (b.w - 52);
        this.props.push({
          id: id++,
          type: 'barrel',
          x: bx,
          y: b.topY,
          w: 12,
          h: 18,
          hp: 14,
          maxHp: 14,
          alive: true,
          hitFlash: 0,
          explosive: true,
          accentHue: 0,
        });
        if (r() > 0.5) {
          this.props.push({
            id: id++,
            type: 'barrel',
            x: bx + 14,
            y: b.topY,
            w: 12,
            h: 18,
            hp: 14,
            maxHp: 14,
            alive: true,
            hitFlash: 0,
            explosive: true,
            accentHue: 0,
          });
        }
      }

      if (r() > 0.42) {
        const cx = b.x + 26 + r() * (b.w - 52);
        this.props.push({
          id: id++,
          type: 'crate',
          x: cx,
          y: b.topY,
          w: 16,
          h: 16,
          hp: 20,
          maxHp: 20,
          alive: true,
          hitFlash: 0,
          explosive: false,
          accentHue: 0,
        });
      }
    }
  }

  getPropCounts(): { destroyed: number; total: number } {
    let destroyed = 0;
    for (const p of this.props) {
      if (!p.alive) destroyed++;
    }
    return { destroyed, total: this.props.length };
  }

  isSolidAt(wx: number, wy: number): boolean {
    if (wy >= GROUND_Y) return true;
    const x = ((wx % WORLD_WIDTH) + WORLD_WIDTH) % WORLD_WIDTH;
    for (const b of this.buildings) {
      if (x >= b.x && x < b.x + b.w && wy >= b.topY && wy < GROUND_Y) {
        const c = clamp(Math.floor((x - b.x) / b.cellSize), 0, b.cols - 1);
        const r = clamp(Math.floor((wy - b.topY) / b.cellSize), 0, b.rows - 1);
        if (b.cells[r * b.cols + c] === 1) return true;
      }
    }
    return false;
  }

  getFloorBelow(wx: number, wy: number): number {
    const x = ((wx % WORLD_WIDTH) + WORLD_WIDTH) % WORLD_WIDTH;
    for (const b of this.buildings) {
      if (x >= b.x && x < b.x + b.w) {
        const c = clamp(Math.floor((x - b.x) / b.cellSize), 0, b.cols - 1);
        const startR = clamp(Math.floor((wy - b.topY) / b.cellSize), 0, b.rows - 1);
        for (let r = startR; r < b.rows; r++) {
          if (b.cells[r * b.cols + c] === 1) {
            return b.topY + r * b.cellSize;
          }
        }
        return GROUND_Y;
      }
    }
    return GROUND_Y;
  }

  getFloorYAt(wx: number): number {
    return this.getFloorBelow(wx, -10000);
  }

  /**
   * Carves true omnidirectional 2D pixel-block holes & craters into foreground skyscrapers
   * (top, bottom, left, right, tunnels straight through) and knocks loose unsupported rooftop props.
   */
  damageBuildingAt(
    wx: number,
    wy: number,
    radius: number,
    _depth?: number,
    onCollapse?: (cx: number, cy: number, color: RGB) => void
  ): { carved: number; droppedProps: DestructibleProp[] } {
    const wrappedX = ((wx % WORLD_WIDTH) + WORLD_WIDTH) % WORLD_WIDTH;
    let carved = 0;
    const droppedProps: DestructibleProp[] = [];
    let debrisEmitted = 0;
    const maxDebrisEmitters = 12;

    for (const b of this.buildings) {
      const bCenter = b.x + b.w * 0.5;
      const distToB = Math.abs(this.wrappedDelta(bCenter, wrappedX));
      if (distToB > b.w * 0.5 + radius + b.cellSize) continue;
      if (wy + radius + b.cellSize < b.topY || wy - radius - b.cellSize > GROUND_Y) continue;

      const cs = b.cellSize;
      const localCenterX = this.wrappedDelta(b.x, wrappedX);
      const cMin = clamp(Math.floor((localCenterX - radius - cs) / cs), 0, b.cols - 1);
      const cMax = clamp(Math.floor((localCenterX + radius + cs) / cs), 0, b.cols - 1);
      const rMin = clamp(Math.floor((wy - b.topY - radius - cs) / cs), 0, b.rows - 1);
      const rMax = clamp(Math.floor((wy - b.topY + radius + cs) / cs), 0, b.rows - 1);

      const wallCol: RGB =
        b.tone === 0
          ? { r: 24, g: 52, b: 62 }
          : b.tone === 1
          ? { r: 30, g: 60, b: 70 }
          : { r: 18, g: 40, b: 48 };

      for (let r = rMin; r <= rMax; r++) {
        const cy = b.topY + (r + 0.5) * cs;
        const dy = cy - wy;
        for (let c = cMin; c <= cMax; c++) {
          const idx = r * b.cols + c;
          if (b.cells[idx] === 0) continue;
          const cx = b.x + (c + 0.5) * cs;
          const dx = this.wrappedDelta(wrappedX, cx);
          const d = Math.hypot(dx, dy);
          // Organic jagged concrete edge variation so craters look shattered, never blocky cubes
          const jagged = 0.8 + (((c * 37 + r * 19 + b.windowSeed) & 7) / 7) * 0.34;
          if (d <= radius * jagged) {
            b.cells[idx] = 0;
            b.cellFlash[idx] = 0;
            b.destroyedCount++;
            b.damaged = true;
            carved++;

            // Flash surviving neighboring blocks along the freshly fractured crater rim
            const dirs: [number, number][] = [
              [-1, 0],
              [1, 0],
              [0, -1],
              [0, 1],
            ];
            for (const [dc, dr] of dirs) {
              const nc = c + dc;
              const nr = r + dr;
              if (nc >= 0 && nc < b.cols && nr >= 0 && nr < b.rows) {
                const nIdx = nr * b.cols + nc;
                if (b.cells[nIdx] === 1) {
                  b.cellFlash[nIdx] = 1;
                }
              }
            }

            if (onCollapse && debrisEmitted < maxDebrisEmitters) {
              debrisEmitted++;
              onCollapse(cx, cy, wallCol);
            }
          }
        }
      }
    }

    if (carved > 0) {
      // Knock out any alive rooftop props whose supporting block directly underneath was blasted away
      for (const p of this.props) {
        if (!p.alive) continue;
        const underSolid =
          this.isSolidAt(p.x, p.y + 3) ||
          this.isSolidAt(p.x - p.w * 0.3, p.y + 3) ||
          this.isSolidAt(p.x + p.w * 0.3, p.y + 3);
        if (!underSolid) {
          droppedProps.push(p);
        }
      }

      // Remove scorches floating inside freshly carved air holes
      for (let i = this.scorches.length - 1; i >= 0; i--) {
        const s = this.scorches[i];
        if (s.y < GROUND_Y - 2 && !this.isSolidAt(s.x, s.y)) {
          this.scorches.splice(i, 1);
        }
      }
    }
    return { carved, droppedProps };
  }

  addScorch(wx: number, wy: number): void {
    const wrappedX = ((wx % WORLD_WIDTH) + WORLD_WIDTH) % WORLD_WIDTH;
    // Verify scorch lies strictly inside a live solid building block or on the ground plane
    if (wy < GROUND_Y - 1 && !this.isSolidAt(wrappedX, wy)) return;

    for (let i = this.scorches.length - 1; i >= Math.max(0, this.scorches.length - 18); i--) {
      const s = this.scorches[i];
      if (Math.hypot(this.wrappedDelta(s.x, wrappedX), s.y - wy) < 4.5) {
        s.heat = 1;
        s.radius = Math.min(4.2, s.radius + 0.18);
        return;
      }
    }
    this.scorches.push({ x: wrappedX, y: wy, heat: 1, radius: 2.2 + Math.random() * 1.1 });
    if (this.scorches.length > 160) {
      this.scorches.shift();
    }
  }

  wrappedDelta(from: number, to: number): number {
    let d = (to - from) % WORLD_WIDTH;
    if (d > WORLD_WIDTH * 0.5) d -= WORLD_WIDTH;
    if (d < -WORLD_WIDTH * 0.5) d += WORLD_WIDTH;
    return d;
  }

  update(
    dt: number,
    _windX: number,
    _heroX: number,
    _heroY: number,
    _heroSpeed: number,
    _isFiring: boolean
  ): void {
    for (const b of this.buildings) {
      if (!b.damaged) continue;
      for (let i = 0; i < b.cellFlash.length; i++) {
        if (b.cellFlash[i] > 0) b.cellFlash[i] = Math.max(0, b.cellFlash[i] - dt * 6.5);
      }
    }
    for (let i = this.scorches.length - 1; i >= 0; i--) {
      const s = this.scorches[i];
      s.heat = Math.max(0, s.heat - dt * 0.26);
      if (s.heat === 0) {
        s.radius -= dt * 0.9;
        if (s.radius <= 0.5) {
          this.scorches.splice(i, 1);
        }
      }
    }
    for (const p of this.props) {
      if (p.hitFlash > 0) p.hitFlash = Math.max(0, p.hitFlash - dt * 9);
    }
  }

  raycastLaser(origin: Vec2, dir: Vec2, maxDist: number): RayHit {
    const step = 3;
    for (let d = 6; d <= maxDist; d += step) {
      const wx = origin.x + dir.x * d;
      const wy = origin.y + dir.y * d;
      const wrappedX = ((wx % WORLD_WIDTH) + WORLD_WIDTH) % WORLD_WIDTH;

      if (wy >= GROUND_Y) {
        return { hit: true, x: wx, y: GROUND_Y, dist: d, kind: 'ground' };
      }

      for (const p of this.props) {
        if (!p.alive) continue;
        const top = p.y - p.h;
        const bottom = p.y;
        const dx = Math.abs(this.wrappedDelta(p.x, wrappedX));
        if (dx <= p.w * 0.5 + 1.5 && wy >= top - 1 && wy <= bottom + 1) {
          return { hit: true, x: wx, y: wy, dist: d, kind: 'prop', prop: p };
        }
      }

      for (const b of this.buildings) {
        if (wrappedX >= b.x && wrappedX < b.x + b.w && wy >= b.topY && wy < GROUND_Y) {
          const c = clamp(Math.floor((wrappedX - b.x) / b.cellSize), 0, b.cols - 1);
          const r = clamp(Math.floor((wy - b.topY) / b.cellSize), 0, b.rows - 1);
          if (b.cells[r * b.cols + c] === 1) {
            return { hit: true, x: wx, y: wy, dist: d, kind: 'building' };
          }
        }
      }
    }
    return {
      hit: false,
      x: origin.x + dir.x * maxDist,
      y: origin.y + dir.y * maxDist,
      dist: maxDist,
      kind: 'none',
    };
  }

  /**
   * Renders the static retro 16-bit cityscape backdrop modeled after the reference image:
   * clean horizontal pixel-banded sky, giant ragged white sun, and 4 rich depth layers
   * featuring skybridges, rooftop antennas, suspension bridge cables, elevated viaducts,
   * pale cyan overpass streetlamps, red warning beacons, and crisp rectangular windows.
   */
  renderBackground(
    buf: PixelBuffer,
    camX: number,
    camY: number,
    preset: SkyPreset,
    time: number
  ): void {
    const w = buf.width;
    const h = buf.height;

    // Altitude-driven transition from city sky -> stratosphere -> deep outer space!
    const spaceT = smoothstep(-20, -480, camY);
    const horizonT = smoothstep(-90, -560, camY);
    const deepSpaceT = smoothstep(-220, -720, camY);
    const spacePalette: RGB[] = [
      { r: 4, g: 5, b: 16 },
      { r: 8, g: 9, b: 26 },
      { r: 15, g: 12, b: 40 },
      { r: 24, g: 17, b: 54 },
      { r: 14, g: 24, b: 64 },
    ];

    // 1. Organic wavy stepped horizontal sky bands (100% preserved in city sky, fades smoothly into space!)
    const stops = preset.stops;
    const bandPacked = stops.map((c, idx) =>
      packRGB(spaceT > 0.005 ? mixRGB(c, spacePalette[idx] ?? spacePalette[4], spaceT) : c)
    );
    const numBands = bandPacked.length;
    const skyScrollY = clamp((camY - 160) * 0.08, -42, 34);
    for (let x = 0; x < w; x++) {
      const waveA =
        Math.sin((x + camX * 0.05) * 0.09) * 2.2 +
        Math.sin((x + camX * 0.05) * 0.27) * 1.4 +
        ((x * 13) % 3) - 1;
      const waveB =
        Math.cos((x + camX * 0.05) * 0.07 + 1.2) * 2.0 +
        Math.sin((x + camX * 0.05) * 0.21 + 0.5) * 1.5;

      for (let y = 0; y < h; y++) {
        const sy = y + skyScrollY;
        const t = sy / h;
        let idx = 0;
        if (t < 0.09 + waveA * 0.008) idx = 0;
        else if (t < 0.21 + waveB * 0.008) idx = 1;
        else if (t < 0.36 + waveA * 0.009) idx = 2;
        else if (t < 0.52 + waveB * 0.009) idx = 3;
        else idx = numBands - 1;
        buf.data[y * w + x] = bandPacked[Math.min(numBands - 1, Math.max(0, idx))];
      }
    }

    // 1B. Deep-space pixel-art nebula clouds drifting smoothly with parallax
    if (spaceT > 0.04) {
      this.renderSpaceNebula(buf, camX, camY, spaceT, deepSpaceT);
    }

    // 2. Static crisp pixel stars at night + rich twinkling 3-layer starfield in high altitude/space
    if (preset.starAlpha > 0.01 && spaceT < 0.85) {
      const starCol = packRGB({ r: 235, g: 242, b: 255 });
      const nightFade = preset.starAlpha * (1 - spaceT * 0.65);
      for (const s of this.stars) {
        const sx = Math.floor(((s.x - camX * 0.06) % w + w) % w);
        const sy = Math.floor(s.y - (camY - 160) * 0.08);
        if (sy < 0 || sy >= h) continue;
        if (s.bright > 0.8 && nightFade > 0.45) {
          buf.setPixel(sx, sy, starCol, 0);
        } else {
          buf.blendPixel(sx, sy, 235, 242, 255, nightFade * s.bright);
        }
      }
    }

    if (spaceT > 0.02) {
      this.renderSpaceStars(buf, camX, camY, spaceT, time);
    }

    // 2B. Gorgeous ringed gas giant planet & pale cratered moon floating in deep space
    if (deepSpaceT > 0.03) {
      this.renderSpacePlanets(buf, camX, camY, deepSpaceT);
    }

    // 3. Clean crisp layered 16-bit Sun / Moon disc (smoothly shrinks & cools into a distant star in deep space)
    const sunFade = 1 - spaceT * 0.85;
    if (sunFade > 0.04) {
      const sunX = Math.round(w * 0.5 + Math.sin(camX * 0.0016) * 48);
      const sunY = Math.round(
        h * (preset.id === 'night' ? 0.24 : 0.31) - clamp((camY - 160) * 0.09, -40, 32) + spaceT * 42
      );
      const sunRad = Math.max(8, Math.round((preset.id === 'night' ? 24 : 46) * (1 - spaceT * 0.58)));
      const sunCol = packRGB(preset.sunColor);
      const haloOuter = packRGB(mixRGB(preset.stops[2], preset.sunColor, 0.34));
      const haloMid = packRGB(mixRGB(preset.stops[2], preset.sunColor, 0.62));
      const haloInner = packRGB(mixRGB(preset.stops[3], preset.sunColor, 0.82));

      if (spaceT < 0.35) {
        if (preset.id !== 'night') {
          buf.fillCircle(sunX, sunY, sunRad + 13, haloOuter, 0);
          buf.fillCircle(sunX, sunY, sunRad + 7, haloMid, 0);
          buf.fillCircle(sunX, sunY, sunRad + 3, haloInner, 0);
        } else {
          buf.fillCircle(sunX, sunY, sunRad + 6, packRGB(mixRGB(preset.stops[1], preset.sunColor, 0.24)), 0);
        }
        buf.fillCircle(sunX, sunY, sunRad, sunCol, 0);
        if (preset.id === 'night') {
          buf.fillCircle(sunX + 9, sunY - 5, sunRad - 4, bandPacked[1], 0);
        }
      } else {
        buf.drawGlow(sunX, sunY, sunRad * 1.9, preset.sunColor, 0.42 * sunFade);
        buf.fillCircle(sunX, sunY, sunRad, sunCol, 0);
      }
    }

    // 3B. Curved glowing Earth horizon arc visible far below in stratosphere & outer space!
    if (horizonT > 0.02) {
      this.renderEarthHorizon(buf, camX, camY, horizonT);
    }

    // Derive cohesive 4-layer skyline palettes matching the reference image
    const isSunset = preset.id === 'sunset';
    const isDay = preset.id === 'day';

    const l1Body: RGB = isSunset
      ? { r: 202, g: 112, b: 148 }
      : isDay
      ? { r: 142, g: 184, b: 222 }
      : { r: 42, g: 48, b: 84 };
    const l1Rim: RGB = isSunset
      ? { r: 232, g: 146, b: 168 }
      : isDay
      ? { r: 184, g: 214, b: 242 }
      : { r: 64, g: 76, b: 118 };

    const l2Body: RGB = isSunset
      ? { r: 138, g: 72, b: 108 }
      : isDay
      ? { r: 98, g: 142, b: 192 }
      : { r: 28, g: 34, b: 64 };
    const l2Rim: RGB = isSunset
      ? { r: 176, g: 102, b: 134 }
      : isDay
      ? { r: 134, g: 176, b: 220 }
      : { r: 48, g: 56, b: 92 };

    const l3Body: RGB = isSunset
      ? { r: 68, g: 56, b: 86 }
      : isDay
      ? { r: 62, g: 98, b: 144 }
      : { r: 18, g: 24, b: 48 };
    const l3Rim: RGB = isSunset
      ? { r: 94, g: 78, b: 112 }
      : isDay
      ? { r: 92, g: 128, b: 174 }
      : { r: 30, g: 40, b: 70 };

    const l4Body: RGB = isSunset
      ? { r: 12, g: 36, b: 44 }
      : isDay
      ? { r: 34, g: 60, b: 92 }
      : { r: 8, g: 14, b: 26 };
    const l4Rim: RGB = isSunset
      ? { r: 24, g: 58, b: 68 }
      : isDay
      ? { r: 54, g: 84, b: 120 }
      : { r: 18, g: 28, b: 48 };

    const winPalette1: RGB[] = isSunset
      ? [
          { r: 255, g: 250, b: 244 },
          { r: 255, g: 214, b: 178 },
          { r: 255, g: 148, b: 146 },
          { r: 218, g: 228, b: 142 },
        ]
      : isDay
      ? [
          { r: 230, g: 246, b: 255 },
          { r: 196, g: 226, b: 248 },
        ]
      : [
          { r: 255, g: 232, b: 162 },
          { r: 255, g: 194, b: 112 },
          { r: 142, g: 198, b: 238 },
        ];

    const winPalette2: RGB[] = isSunset
      ? [
          { r: 255, g: 246, b: 228 },
          { r: 255, g: 212, b: 136 },
          { r: 196, g: 218, b: 108 },
          { r: 255, g: 136, b: 128 },
        ]
      : isDay
      ? [
          { r: 212, g: 236, b: 252 },
          { r: 168, g: 204, b: 236 },
        ]
      : [
          { r: 255, g: 222, b: 138 },
          { r: 218, g: 158, b: 84 },
          { r: 128, g: 188, b: 228 },
        ];

    const winPalette3: RGB[] = isSunset
      ? [
          { r: 198, g: 206, b: 122 },
          { r: 156, g: 104, b: 132 },
          { r: 226, g: 168, b: 116 },
        ]
      : isDay
      ? [{ r: 188, g: 218, b: 242 }]
      : [
          { r: 224, g: 198, b: 112 },
          { r: 112, g: 138, b: 178 },
        ];

    const winPalette4: RGB[] = isSunset
      ? [
          { r: 186, g: 204, b: 118 },
          { r: 96, g: 126, b: 118 },
          { r: 58, g: 82, b: 88 },
        ]
      : isDay
      ? [
          { r: 146, g: 184, b: 216 },
          { r: 88, g: 120, b: 152 },
        ]
      : [
          { r: 196, g: 192, b: 112 },
          { r: 62, g: 78, b: 112 },
        ];

    const redLight = packRGB(isSunset ? { r: 255, g: 122, b: 112 } : { r: 255, g: 72, b: 72 });
    const brightRedLight = packRGB({ r: 255, g: 72, b: 68 });
    const goldCap = packRGB({ r: 255, g: 208, b: 96 });
    const lampCol = packRGB({ r: 218, g: 248, b: 255 });
    const lampStem = packRGB(l4Body);

    // Drop city skyline layers gracefully below the viewport as the hero ascends into space!
    const spaceDrop = Math.round(spaceT * spaceT * 260);
    if (spaceDrop < h + 120) {
      // 4. Layer 1: Farthest rose-pink high-rises with skybridges & lattice antennas
      const base1 = Math.round(h - 10 - clamp((camY - 160) * 0.15, -62, 54) + spaceDrop * 0.72);
      this.renderSkyLayer(buf, this.layer1, 960, camX * 0.13, base1, l1Body, l1Rim, winPalette1, redLight, goldCap, 0.52, true, false);

      // 5. Layer 2: Mid-far plum-mauve skyscrapers with suspension bridge & rooftop truss arches
      const base2 = Math.round(h - 4 - clamp((camY - 160) * 0.27, -78, 68) + spaceDrop * 0.85);
      this.renderSkyLayer(buf, this.layer2, 1040, camX * 0.27, base2, l2Body, l2Rim, winPalette2, redLight, goldCap, 0.44, true, true);

      // 6. Layer 3: Mid-near slate twilight skyline
      const base3 = Math.round(h + 2 - clamp((camY - 160) * 0.41, -96, 84) + spaceDrop * 0.98);
      this.renderSkyLayer(buf, this.layer3, 1120, camX * 0.45, base3, l3Body, l3Rim, winPalette3, redLight, goldCap, 0.3, false, false);

      // 7. Signature horizontal elevated viaduct / rail bridge stretching behind the foreground towers!
      const viaY = Math.round(h - 68 - clamp((camY - 160) * 0.52, -110, 94) + spaceDrop * 1.1);
      if (viaY < h + 24 && viaY > -40) {
        const deckCol = packRGB(l3Body);
        const deckDark = packRGB(l4Body);
        const railOffset = ((Math.round(camX * 0.56) % 24) + 24) % 24;

        // Upper railing highway deck with pale cyan streetlamps
        buf.fillRect(0, viaY, w, 5, deckDark, 0);
        buf.fillRect(0, viaY - 4, w, 1, deckDark, 0);
        for (let lx = -railOffset; lx < w; lx += 24) {
          buf.fillRect(lx, viaY - 4, 2, 4, deckDark, 0);
          buf.fillRect(lx + 4, viaY + 5, 3, h - viaY + 12, deckDark, 0);
        }

        // Lower mid-tier trestle rail girder
        const via2Y = viaY + 18;
        if (via2Y < h) {
          buf.fillRect(0, via2Y, w, 4, deckCol, 0);
          for (let tx = -railOffset; tx < w; tx += 6) {
            buf.fillRect(tx, via2Y + 4, 1, 8, deckCol, 0);
          }
          buf.fillRect(0, via2Y + 12, w, 2, deckCol, 0);
        }

        // Iconic pale cyan-white streetlamps lined evenly along the upper overpass
        const lampOffset = ((Math.round(camX * 0.56) % 52) + 52) % 52;
        for (let lx = -lampOffset; lx < w; lx += 52) {
          buf.fillRect(lx, viaY - 11, 1, 11, lampStem, 0);
          buf.fillRect(lx, viaY - 12, 4, 2, lampCol, 0);
          buf.setPixel(lx + 1, viaY - 10, packRGB({ r: 122, g: 214, b: 232 }), 0);
        }
      }

      // 8. Layer 4: Foreground deep dark teal-black silhouette horizon layer with red beacons
      const base4 = Math.round(h + 10 - clamp((camY - 160) * 0.61, -122, 104) + spaceDrop * 1.18);
      this.renderSkyLayer(buf, this.layer4, 1200, camX * 0.68, base4, l4Body, l4Rim, winPalette4, brightRedLight, goldCap, 0.22, false, false);

      // Lower dark overpass girder band near ground
      const lowDeckY = Math.round(h - 32 - clamp((camY - 160) * 0.69, -128, 110) + spaceDrop * 1.24);
      if (lowDeckY < h && lowDeckY > -12) {
        const darkPack = packRGB(l4Body);
        buf.fillRect(0, lowDeckY, w, 6, darkPack, 0);
        const off = ((Math.round(camX * 0.78) % 32) + 32) % 32;
        for (let bx = -off; bx < w; bx += 32) {
          buf.fillRect(bx, lowDeckY - 3, 2, 3, darkPack, 0);
          buf.fillRect(bx + 12, lowDeckY + 6, 4, h - lowDeckY + 8, darkPack, 0);
          if ((bx & 32) === 0) {
            buf.fillRect(bx + 4, lowDeckY - 2, 2, 2, brightRedLight, 0);
          }
        }
      }
    }
  }

  private renderSpaceNebula(
    buf: PixelBuffer,
    camX: number,
    camY: number,
    spaceT: number,
    deepSpaceT: number
  ): void {
    const w = buf.width;
    const h = buf.height;
    const strength = spaceT * (0.45 + deepSpaceT * 0.55);
    for (const b of this.nebulaBlobs) {
      const scroll = b.layer === 0 ? 0.06 : 0.11;
      const vScroll = b.layer === 0 ? 0.04 : 0.07;
      const cx = Math.round((((b.x - camX * scroll) % 680) + 680) % 680 - 90);
      const cy = Math.round(b.y - clamp((camY + 460) * vScroll, -52, 60));
      if (cx + b.rx < 0 || cx - b.rx >= w || cy + b.ry < 0 || cy - b.ry >= h) continue;
      const x0 = Math.max(0, cx - b.rx);
      const x1 = Math.min(w - 1, cx + b.rx);
      const y0 = Math.max(0, cy - b.ry);
      const y1 = Math.min(h - 1, cy + b.ry);
      const alphaMax = b.alpha * strength;
      for (let py = y0; py <= y1; py++) {
        const dy = (py - cy) / b.ry;
        const dy2 = dy * dy;
        for (let px = x0; px <= x1; px++) {
          // Subtle crisp 16-bit checkerboard dithering on outer fade for rich painterly pixel art
          const dx = (px - cx) / b.rx;
          const d2 = dx * dx + dy2;
          if (d2 >= 1) continue;
          const falloff = 1 - d2;
          const stepAlpha =
            falloff > 0.58
              ? alphaMax
              : falloff > 0.28
              ? alphaMax * ((px + py) & 1 ? 0.65 : 0.35)
              : ((px + py) & 1) === 0
              ? alphaMax * 0.24
              : 0;
          if (stepAlpha > 0.01) {
            buf.blendPixel(px, py, b.color.r, b.color.g, b.color.b, stepAlpha);
          }
        }
      }
    }
  }

  private renderSpaceStars(
    buf: PixelBuffer,
    camX: number,
    camY: number,
    spaceT: number,
    time: number
  ): void {
    const w = buf.width;
    const h = buf.height;
    for (const s of this.spaceStars) {
      const hSpeed = s.layer === 0 ? 0.04 : s.layer === 1 ? 0.09 : 0.15;
      const vSpeed = s.layer === 0 ? 0.04 : s.layer === 1 ? 0.08 : 0.13;
      const sx = Math.floor((((s.x - camX * hSpeed) % 720) + 720) % 720) % w;
      const sy = Math.floor((((s.y - camY * vSpeed) % 520) + 520) % 520);
      if (sy < 0 || sy >= h) continue;
      const twinkle = 0.72 + Math.sin(time * s.speed + s.phase) * 0.28;
      const alpha = clamp(s.bright * spaceT * twinkle, 0, 1);
      if (s.diamond && alpha > 0.55) {
        const core = packRGB({ r: 255, g: 255, b: 255 });
        buf.setPixel(sx, sy, core, 0);
        buf.blendPixel(sx - 1, sy, s.color.r, s.color.g, s.color.b, alpha * 0.85);
        buf.blendPixel(sx + 1, sy, s.color.r, s.color.g, s.color.b, alpha * 0.85);
        buf.blendPixel(sx, sy - 1, s.color.r, s.color.g, s.color.b, alpha * 0.85);
        buf.blendPixel(sx, sy + 1, s.color.r, s.color.g, s.color.b, alpha * 0.85);
        if (alpha > 0.78) {
          buf.blendPixel(sx - 2, sy, s.color.r, s.color.g, s.color.b, alpha * 0.35);
          buf.blendPixel(sx + 2, sy, s.color.r, s.color.g, s.color.b, alpha * 0.35);
          buf.blendPixel(sx, sy - 2, s.color.r, s.color.g, s.color.b, alpha * 0.35);
          buf.blendPixel(sx, sy + 2, s.color.r, s.color.g, s.color.b, alpha * 0.35);
        }
      } else {
        buf.blendPixel(sx, sy, s.color.r, s.color.g, s.color.b, alpha);
      }
    }
  }

  private renderSpacePlanets(
    buf: PixelBuffer,
    camX: number,
    camY: number,
    deepSpaceT: number
  ): void {
    const w = buf.width;
    const h = buf.height;

    // 1. Ringed gas giant planet (amber-rose-violet 16-bit bands + crisp tilted rings)
    const pPeriod = 900;
    const px = Math.round((((240 - camX * 0.1) % pPeriod) + pPeriod) % pPeriod - 90);
    const py = Math.round(h * 0.33 - (1 - deepSpaceT) * 26 - clamp((camY + 680) * 0.06, -34, 40));
    const pr = 22;

    if (px + 54 > 0 && px - 54 < w && py + 32 > 0 && py - 32 < h) {
      const ringA = 44;
      const ringB = 11;
      const tilt = -0.32;
      const ct = Math.cos(tilt);
      const st = Math.sin(tilt);

      // Back half of Saturn rings
      for (let i = 0; i < 160; i++) {
        const ang = Math.PI + (i / 160) * Math.PI;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        for (const scale of [0.76, 0.85, 0.94, 1.0]) {
          const rx = ca * ringA * scale;
          const ry = sa * ringB * scale;
          const ox = Math.round(px + rx * ct - ry * st);
          const oy = Math.round(py + rx * st + ry * ct);
          const col =
            scale > 0.9
              ? { r: 238, g: 196, b: 162 }
              : scale > 0.8
              ? { r: 186, g: 148, b: 188 }
              : { r: 148, g: 120, b: 168 };
          buf.blendPixel(ox, oy, col.r, col.g, col.b, deepSpaceT * (scale > 0.9 ? 0.72 : 0.48));
        }
      }

      // Shaded banded planet sphere
      buf.drawGlow(px - 6, py - 6, pr + 12, { r: 218, g: 152, b: 188 }, 0.16 * deepSpaceT);
      for (let dy = -pr; dy <= pr; dy++) {
        for (let dx = -pr; dx <= pr; dx++) {
          const d2 = dx * dx + dy * dy;
          if (d2 > pr * pr) continue;
          const band = Math.sin(dy * 0.48) * 0.5 + 0.5;
          const lit = clamp((-dx * 0.72 - dy * 0.58) / pr + 0.35, 0, 1);
          const base = mixRGB(
            { r: 128, g: 72, b: 132 },
            { r: 238, g: 164, b: 148 },
            band * 0.78
          );
          const col =
            lit > 0.68
              ? mixRGB(base, { r: 255, g: 228, b: 198 }, 0.55)
              : lit > 0.25
              ? base
              : mixRGB(base, { r: 22, g: 16, b: 46 }, 0.68);
          buf.blendPixel(px + dx, py + dy, col.r, col.g, col.b, deepSpaceT);
        }
      }

      // Front half of Saturn rings sweeping cleanly across the planet!
      for (let i = 0; i < 180; i++) {
        const ang = (i / 180) * Math.PI;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        for (const scale of [0.76, 0.85, 0.94, 1.0]) {
          const rx = ca * ringA * scale;
          const ry = sa * ringB * scale;
          const ox = Math.round(px + rx * ct - ry * st);
          const oy = Math.round(py + rx * st + ry * ct);
          const col =
            scale > 0.9
              ? { r: 250, g: 214, b: 176 }
              : scale > 0.8
              ? { r: 204, g: 164, b: 206 }
              : { r: 164, g: 132, b: 186 };
          buf.blendPixel(ox, oy, col.r, col.g, col.b, deepSpaceT * (scale > 0.9 ? 0.88 : 0.6));
        }
      }
    }

    // 2. Serene pale-silver cratered moon (upper-right sky)
    const mPeriod = 980;
    const mx = Math.round((((640 - camX * 0.14) % mPeriod) + mPeriod) % mPeriod - 60);
    const my = Math.round(h * 0.22 - (1 - deepSpaceT) * 20 - clamp((camY + 680) * 0.05, -26, 32));
    const mr = 10;
    if (mx + mr + 4 > 0 && mx - mr - 4 < w && my + mr + 4 > 0 && my - mr - 4 < h) {
      buf.drawGlow(mx, my, mr + 8, { r: 196, g: 218, b: 255 }, 0.18 * deepSpaceT);
      for (let dy = -mr; dy <= mr; dy++) {
        for (let dx = -mr; dx <= mr; dx++) {
          if (dx * dx + dy * dy > mr * mr) continue;
          const lit = clamp((-dx * 0.65 - dy * 0.55) / mr + 0.35, 0, 1);
          const crater =
            (dx + 3) * (dx + 3) + (dy - 1) * (dy - 1) <= 4 ||
            (dx - 2) * (dx - 2) + (dy + 3) * (dy + 3) <= 2;
          const col =
            lit > 0.6
              ? crater
                ? { r: 182, g: 192, b: 214 }
                : { r: 236, g: 242, b: 255 }
              : lit > 0.25
              ? crater
                ? { r: 118, g: 128, b: 158 }
                : { r: 162, g: 174, b: 204 }
              : { r: 44, g: 52, b: 84 };
          buf.blendPixel(mx + dx, my + dy, col.r, col.g, col.b, deepSpaceT);
        }
      }
    }
  }

  private renderEarthHorizon(
    buf: PixelBuffer,
    camX: number,
    camY: number,
    horizonT: number
  ): void {
    const w = buf.width;
    const h = buf.height;
    const rad = Math.max(460, w * 1.38);
    // Rises smoothly into bottom of frame as you leave the sky, settles calmly beneath you in orbit!
    const topY = Math.round(h + 26 - horizonT * (h * 0.26) + clamp((camY + 600) * 0.04, -18, 28));
    const centerY = topY + rad;
    const centerX = w * 0.5;

    for (let x = 0; x < w; x++) {
      const dx = x - centerX;
      const under = rad * rad - dx * dx;
      if (under <= 0) continue;
      const surfaceY = Math.floor(centerY - Math.sqrt(under));
      if (surfaceY >= h + 18) continue;

      // Luminous cyan-to-sapphire atmospheric halo curving along Earth's limb
      const atmoTop = Math.max(0, surfaceY - 18);
      for (let y = atmoTop; y < Math.min(h, surfaceY); y++) {
        const t = (y - (surfaceY - 18)) / 18;
        const col =
          t > 0.72
            ? { r: 152, g: 232, b: 255 }
            : t > 0.42
            ? { r: 74, g: 164, b: 255 }
            : { r: 34, g: 76, b: 186 };
        buf.blendPixel(x, y, col.r, col.g, col.b, t * t * 0.78 * horizonT);
      }

      // Deep ocean sphere + emerald continent bands + crisp white orbital cloud wisps
      const wx = x + camX * 0.14;
      for (let y = Math.max(0, surfaceY); y < h; y++) {
        const depth = y - surfaceY;
        if (depth < 2) {
          buf.blendPixel(x, y, 194, 244, 255, 0.9 * horizonT);
          continue;
        }
        const n1 = Math.sin(wx * 0.022 + depth * 0.06) + Math.cos(wx * 0.048 - depth * 0.04);
        const cloud = Math.sin(wx * 0.036 + depth * 0.18 + 1.4) + Math.cos(wx * 0.075 - depth * 0.09);
        let col: RGB;
        if (cloud > 1.28) {
          col = { r: 224, g: 242, b: 255 };
        } else if (n1 > 0.72) {
          col = depth < 14 ? { r: 58, g: 152, b: 118 } : { r: 36, g: 108, b: 92 };
        } else if (depth < 12) {
          col = { r: 28, g: 98, b: 196 };
        } else if (depth < 28) {
          col = { r: 18, g: 62, b: 148 };
        } else {
          col = { r: 10, g: 34, b: 92 };
        }
        buf.blendPixel(x, y, col.r, col.g, col.b, Math.min(1, horizonT * 1.15));
      }
    }
  }

  private renderSkyLayer(
    buf: PixelBuffer,
    towers: SkyTower[],
    period: number,
    scrollX: number,
    baseY: number,
    bodyRgb: RGB,
    rimRgb: RGB,
    winPalette: RGB[],
    redLightCol: number,
    goldCapCol: number,
    winChance: number,
    allowBridges: boolean,
    allowSuspension: boolean
  ): void {
    const w = buf.width;
    const h = buf.height;
    const bodyCol = packRGB(bodyRgb);
    const rimCol = packRGB(rimRgb);

    for (let i = 0; i < towers.length; i++) {
      const t = towers[i];
      const rx = Math.round((((t.x - scrollX) % period) + period) % period - 90);
      if (rx + t.w < -48 || rx > w + 48) continue;
      const top = baseY - t.h;
      const drawH = Math.max(0, h - top + 40);
      if (top >= h) continue;

      const shadeCol = packRGB(mixRGB(bodyRgb, { r: 10, g: 8, b: 20 }, 0.24));
      // Crisp 2-tone building volume (lit main facade + shaded side strip + top parapet rim)
      buf.fillRect(rx, top, t.w, drawH, bodyCol, 0);
      buf.fillRect(rx + t.w - Math.max(3, Math.floor(t.w * 0.14)), top, Math.max(3, Math.floor(t.w * 0.14)), drawH, shadeCol, 0);
      buf.fillRect(rx, top, t.w, 2, rimCol, 0);
      buf.fillRect(rx, top, 1, drawH, rimCol, 0);

      // Subtle vertical architectural rib bands on wider towers
      if (t.w >= 38) {
        buf.fillRect(rx + Math.floor(t.w * 0.32), top + 2, 1, drawH, shadeCol, 0);
        buf.fillRect(rx + Math.floor(t.w * 0.64), top + 2, 1, drawH, shadeCol, 0);
      }

      // Stepped upper crown
      if (t.hasStep && t.w >= 26) {
        const sw = Math.max(12, t.w - 12);
        const sx = rx + Math.round((t.w - sw) * 0.5);
        buf.fillRect(sx, top - 8, sw, 8, bodyCol, 0);
        buf.fillRect(sx + sw - 3, top - 8, 3, 8, shadeCol, 0);
        buf.fillRect(sx, top - 8, sw, 1, rimCol, 0);
        if (t.isGoldCap) {
          buf.fillRect(sx, top - 10, sw, 2, goldCapCol, 0);
        }
      }

      // Open vertical arch gap showing bright warm horizon glow right through!
      if (t.hasArchGap && t.w >= 34 && t.h > 80) {
        const aw = 10;
        const ax = rx + Math.round((t.w - aw) * 0.5);
        const ay = top + 20;
        buf.fillRect(ax - 1, ay - 2, aw + 2, 2, rimCol, 0);
        for (let py = ay; py < Math.min(h, ay + 26); py++) {
          for (let px = ax; px < ax + aw; px++) {
            if (px >= 0 && px < w && py >= 0 && py < h) {
              if (px === ax + 4 || px === ax + 5) continue;
              buf.data[py * w + px] = packRGB({ r: 255, g: 244, b: 224 });
            }
          }
        }
      }

      // Crisp rooftop lattice antenna / mast
      if (t.hasAntenna) {
        const ax = rx + Math.round(t.w * 0.55);
        const ah = 14 + (t.seed % 12);
        const antCol = t.isGoldCap ? goldCapCol : bodyCol;
        buf.fillRect(ax, top - ah, 1, ah, antCol, 0);
        buf.fillRect(ax - 3, top - ah + 4, 7, 1, antCol, 0);
        buf.fillRect(ax - 2, top - ah + 8, 5, 1, antCol, 0);
      }

      // Rooftop corner crane
      if (t.hasCrane && t.w >= 28) {
        const cx = rx + t.w - 4;
        buf.fillRect(cx, top - 16, 2, 16, bodyCol, 0);
        buf.fillRect(cx - 10, top - 15, 22, 2, bodyCol, 0);
        buf.fillRect(cx + 8, top - 13, 1, 7, bodyCol, 0);
      }

      // Corner red-coral warning lights
      if (t.hasRedLights) {
        buf.fillRect(rx + 1, top - 2, 2, 2, redLightCol, 0);
        if (t.w >= 34) {
          buf.fillRect(rx + t.w - 3, top - 2, 2, 2, redLightCol, 0);
        }
      }

      // Crisp structured floor-clustered office windows (looks handcrafted, not random noise!)
      const wr = mulberry32(t.seed);
      const stepX = 5;
      const stepY = 6;
      const litEnd = rx + t.w - Math.max(4, Math.floor(t.w * 0.14)) - 2;
      for (let wy = top + 5; wy < Math.min(h, baseY - 2); wy += stepY) {
        const floorActive = wr() < winChance * 1.15;
        const floorCol = winPalette[Math.floor(wr() * winPalette.length)];
        const floorPacked = packRGB(floorCol);
        for (let wx = rx + 3; wx < litEnd; wx += stepX) {
          const rVal = wr();
          if ((floorActive && rVal < 0.68) || (!floorActive && rVal < 0.14)) {
            buf.fillRect(wx, wy, 2, 3, rVal > 0.56 ? packRGB(winPalette[0]) : floorPacked, 0);
          }
        }
      }

      // Skybridges or signature criss-cross suspension bridge between adjacent towers!
      if (allowBridges && t.hasBridgeToNext && i < towers.length - 1) {
        const next = towers[i + 1];
        const nextRx = Math.round((((next.x - scrollX) % period) + period) % period - 90);
        const gap = nextRx - (rx + t.w);
        if (gap > 4 && gap < 36) {
          const bridgeY = Math.max(top, baseY - next.h) + t.bridgeOffset;
          if (bridgeY < h) {
            buf.fillRect(rx + t.w, bridgeY, gap, 3, bodyCol, 0);
            buf.fillRect(rx + t.w, bridgeY - 4, gap, 1, bodyCol, 0);
            for (let bx = rx + t.w + 2; bx < nextRx; bx += 4) {
              buf.fillRect(bx, bridgeY - 4, 1, 4, bodyCol, 0);
            }
            if (allowSuspension && t.isSuspension) {
              // Iconic criss-cross pixelated suspension cable mesh above bridge
              for (let bx = 0; bx < gap; bx++) {
                const sag = Math.round(Math.sin((bx / gap) * Math.PI) * 8);
                buf.setPixel(rx + t.w + bx, bridgeY - 12 + sag, bodyCol, 0);
                if (bx % 3 === 0) {
                  buf.fillRect(rx + t.w + bx, bridgeY - 12 + sag, 1, Math.max(1, 12 - sag), bodyCol, 0);
                }
                if (((bx + bridgeY) & 3) === 0) {
                  buf.setPixel(rx + t.w + bx, bridgeY - 6, bodyCol, 0);
                }
              }
            }
          }
        }
      }
    }
  }

  renderForeground(
    buf: PixelBuffer,
    camX: number,
    camY: number,
    preset: SkyPreset,
    _time: number
  ): void {
    const w = buf.width;
    const h = buf.height;

    // 1. Hanging catenary power cables connecting adjacent foreground rooftops
    const cableCol = packRGB(preset.id === 'day' ? { r: 34, g: 52, b: 74 } : { r: 10, g: 24, b: 30 });
    for (const cb of this.cables) {
      const mx = (cb.x0 + cb.x1) * 0.5;
      const dx = this.wrappedDelta(camX + w * 0.5, mx) + w * 0.5 - mx;
      const x0 = cb.x0 + dx;
      const x1 = cb.x1 + dx;
      if (x1 < -16 || x0 > w + 16) continue;
      const y0 = cb.y0 - camY;
      const y1 = cb.y1 - camY;
      const steps = 12;
      let prevX = x0;
      let prevY = y0;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const cx = lerp(x0, x1, t);
        const cy = lerp(y0, y1, t) + Math.sin(t * Math.PI) * cb.sag;
        buf.drawLine(prevX, prevY, cx, cy, cableCol, 0);
        prevX = cx;
        prevY = cy;
      }
    }

    // 2. Ground street plane with clean sidewalks, lane dashes, streetlamps & static pixel trees
    const screenGroundY = Math.round(GROUND_Y - camY);
    if (screenGroundY < h) {
      buf.fillRect(0, screenGroundY, w, h - screenGroundY, packRGB({ r: 10, g: 26, b: 32 }), 0);
      buf.fillRect(0, screenGroundY, w, 5, packRGB({ r: 34, g: 58, b: 68 }), 0);
      buf.fillRect(0, screenGroundY + 5, w, 2, packRGB({ r: 18, g: 38, b: 46 }), 0);
      const laneY = screenGroundY + 13;
      if (laneY < h) {
        const dashCol = packRGB({ r: 196, g: 186, b: 122 });
        const offset = ((Math.round(camX) % 40) + 40) % 40;
        for (let lx = -offset; lx < w; lx += 40) {
          buf.fillRect(lx, laneY, 18, 2, dashCol, 0);
        }
      }

      for (let i = 0; i < this.buildings.length - 1; i++) {
        const leftB = this.buildings[i];
        const rightB = this.buildings[i + 1];
        const gapStart = leftB.x + leftB.w;
        const gap = rightB.x - gapStart;
        if (gap < 20) continue;
        const midX = gapStart + gap * 0.5;
        const dx = this.wrappedDelta(camX + w * 0.5, midX) + w * 0.5;
        const sx = Math.round(dx);
        if (sx < -40 || sx > w + 40) continue;

        // Crisp streetlamp post with cyan-white lantern head matching reference
        const lampTop = screenGroundY - 30;
        const poleCol = packRGB({ r: 24, g: 46, b: 56 });
        buf.fillRect(sx, lampTop, 2, 30, poleCol, 0);
        buf.fillRect(sx + 1, lampTop, 5, 2, poleCol, 0);
        buf.drawGlow(sx + 4, lampTop + 3, 14, { r: 196, g: 242, b: 255 }, preset.id === 'day' ? 0.16 : 0.34, true);
        buf.fillRect(sx + 3, lampTop + 2, 3, 2, packRGB({ r: 224, g: 250, b: 255 }), 0);

        // Static crisp pixel-art city tree
        if (gap >= 34) {
          const tx = sx - 12;
          buf.fillRect(tx - 1, screenGroundY - 15, 3, 15, packRGB({ r: 46, g: 38, b: 36 }), 0);
          const leafDark = packRGB(preset.id === 'day' ? { r: 30, g: 76, b: 58 } : { r: 14, g: 42, b: 42 });
          const leafMid = packRGB(preset.id === 'day' ? { r: 54, g: 114, b: 74 } : { r: 24, g: 64, b: 58 });
          const leafLit = packRGB(preset.id === 'day' ? { r: 92, g: 158, b: 92 } : { r: 48, g: 94, b: 76 });
          buf.fillCircle(tx, screenGroundY - 20, 9, leafDark, 0);
          buf.fillCircle(tx - 2, screenGroundY - 22, 7, leafMid, 0);
          buf.fillCircle(tx - 3, screenGroundY - 25, 4, leafLit, 0);
        }
      }
    }

    // 3. Monumental foreground skyscrapers in crisp dark teal-black pixel art (matching reference!)
    const baseWallTones: RGB[] =
      preset.id === 'day'
        ? [
            { r: 54, g: 76, b: 106 },
            { r: 66, g: 88, b: 116 },
            { r: 44, g: 66, b: 94 },
          ]
        : preset.id === 'sunset'
        ? [
            { r: 12, g: 38, b: 46 },
            { r: 16, g: 46, b: 54 },
            { r: 10, g: 30, b: 38 },
          ]
        : [
            { r: 12, g: 18, b: 34 },
            { r: 16, g: 24, b: 42 },
            { r: 10, g: 14, b: 28 },
          ];

    for (const b of this.buildings) {
      const dx = this.wrappedDelta(camX + w * 0.5, b.x + b.w * 0.5) + w * 0.5 - b.w * 0.5;
      const sx = Math.round(dx);
      if (sx + b.w < -16 || sx > w + 16) continue;
      const sy = Math.round(b.topY - camY);
      const bh = Math.max(0, screenGroundY - sy + 6);
      if (sy > h) continue;

      // Snapshot the background pixels behind damaged buildings so 2D holes reveal real sky!
      let savedBg: Uint32Array | null = null;
      let saveX0 = 0;
      let saveY0 = 0;
      let saveW = 0;
      let saveH = 0;
      if (b.damaged) {
        saveX0 = Math.max(0, sx - 4);
        saveY0 = Math.max(0, sy - 16);
        const saveX1 = Math.min(w, sx + b.w + 4);
        const saveY1 = Math.min(h, screenGroundY + 2);
        saveW = Math.max(0, saveX1 - saveX0);
        saveH = Math.max(0, saveY1 - saveY0);
        if (saveW > 0 && saveH > 0) {
          savedBg = new Uint32Array(saveW * saveH);
          for (let ry = 0; ry < saveH; ry++) {
            const rowOff = (saveY0 + ry) * w + saveX0;
            savedBg.set(buf.data.subarray(rowOff, rowOff + saveW), ry * saveW);
          }
        }
      }

      const base = baseWallTones[b.tone];
      const baseMid = mixRGB(base, { r: 6, g: 16, b: 22 }, 0.22);
      const litEdge = packRGB(mixRGB(base, preset.ambientLight, preset.id === 'sunset' ? 0.26 : 0.3));
      const sideShade = packRGB(mixRGB(base, { r: 2, g: 6, b: 10 }, 0.42));
      const darkEdge = packRGB(mixRGB(base, { r: 4, g: 10, b: 14 }, 0.56));
      const roofTop = packRGB(mixRGB(base, preset.ambientLight, preset.id === 'sunset' ? 0.28 : 0.24));
      const roofLip = packRGB(mixRGB(base, { r: 46, g: 88, b: 98 }, 0.35));
      const bandCol = packRGB(mixRGB(base, { r: 4, g: 10, b: 14 }, 0.34));
      const brickTint = packRGB(mixRGB(base, { r: 34, g: 68, b: 78 }, 0.24));
      const glassDark = packRGB(mixRGB(base, { r: 5, g: 12, b: 18 }, 0.52));

      // Main 2-tone building volume + shaded right side plane for crisp 16-bit architectural depth
      buf.fillRect(sx, sy, b.w, bh, packRGB(base), 0);
      const shadeW = Math.max(8, Math.floor(b.w * 0.12));
      buf.fillRect(sx + b.w - shadeW, sy, shadeW, bh, packRGB(baseMid), 0);

      // Subtle vertical pilasters flanking window columns on classic towers
      if (b.style === 0) {
        buf.fillRect(sx + 6, sy + 6, 2, Math.max(0, bh - 26), sideShade, 0);
        buf.fillRect(sx + b.w - shadeW - 3, sy + 6, 2, Math.max(0, bh - 26), sideShade, 0);
        // Subtle staggered masonry brick grain speckles
        const br = mulberry32(b.windowSeed + 77);
        for (let k = 0; k < 28; k++) {
          const bx = sx + 8 + Math.floor(br() * Math.max(8, b.w - 22));
          const by = sy + 12 + Math.floor(br() * Math.max(8, Math.min(280, bh - 36)));
          if (by < h && by > -6) buf.fillRect(bx, by, 4, 2, brickTint, 0);
        }
      }

      // Clean masonry horizontal floor cornice bands
      for (let fy = sy + 28; fy < Math.min(h, screenGroundY - 22); fy += 34) {
        buf.fillRect(sx + 2, fy, b.w - 4, 2, bandCol, 0);
        buf.fillRect(sx + 2, fy - 1, b.w - shadeW - 2, 1, roofLip, 0);
      }

      // Crisp left rim light bevel & right deep shadow bevel
      buf.fillRect(sx, sy, 2, bh, litEdge, 0);
      buf.fillRect(sx + b.w - 2, sy, 2, bh, darkEdge, 0);

      // Handcrafted-style layered parapet cornice with dentil overhang notches
      buf.fillRect(sx - 3, sy, b.w + 6, 3, roofTop, 0);
      buf.fillRect(sx - 2, sy + 3, b.w + 4, 2, roofLip, 0);
      buf.fillRect(sx, sy + 5, b.w, 2, darkEdge, 0);
      for (let dx = sx + 4; dx < sx + b.w - 6; dx += 8) {
        buf.fillRect(dx, sy + 5, 3, 2, sideShade, 0);
      }

      // Stepped crown rooftop setback detail
      if (b.style === 1 && b.w > 110) {
        const cw = b.w - 38;
        const cx = sx + 19;
        buf.fillRect(cx, sy - 14, cw, 14, packRGB(base), 0);
        buf.fillRect(cx + cw - 8, sy - 14, 8, 14, packRGB(baseMid), 0);
        buf.fillRect(cx - 2, sy - 14, cw + 4, 3, roofTop, 0);
        buf.fillRect(cx, sy - 11, cw, 2, darkEdge, 0);
        // Setback mini windows
        for (let wx = cx + 8; wx < cx + cw - 12; wx += 11) {
          buf.fillRect(wx, sy - 7, 6, 4, (wx & 1) === 0 ? packRGB({ r: 196, g: 212, b: 132 }) : glassDark, 0);
        }
      }

      // Handcrafted multi-tone pixel-art windows with mullions, upper sky reflection & sills!
      const wr = mulberry32(b.windowSeed);
      const maxWinX = sx + b.w - Math.max(16, shadeW + 6);
      for (let wy = sy + 14; wy < Math.min(h, screenGroundY - 28); wy += 17) {
        const floorBright = wr() > 0.56;
        for (let wx = sx + 11; wx < maxWinX; wx += 15) {
          const litRoll = wr();
          const isLit = floorBright ? litRoll > 0.44 : litRoll > 0.84;

          if (b.style === 2) {
            // Curtain-wall glass tower panes with reflected sky-horizon tint bands
            if (isLit) {
              const topCol =
                preset.id === 'day'
                  ? packRGB({ r: 218, g: 244, b: 255 })
                  : litRoll > 0.86
                  ? packRGB({ r: 255, g: 238, b: 172 })
                  : packRGB({ r: 162, g: 186, b: 124 });
              const botCol =
                preset.id === 'day'
                  ? packRGB({ r: 158, g: 204, b: 238 })
                  : litRoll > 0.86
                  ? packRGB({ r: 218, g: 176, b: 96 })
                  : packRGB({ r: 102, g: 128, b: 96 });
              buf.fillRect(wx, wy, 10, 4, topCol, 0);
              buf.fillRect(wx, wy + 4, 10, 4, botCol, 0);
              buf.fillRect(wx + 5, wy, 1, 8, darkEdge, 0);
            } else {
              // Cool sunset sky reflection on unlit glass panes
              const refl = preset.id === 'sunset'
                ? packRGB(wy - sy < 80 ? { r: 78, g: 72, b: 98 } : { r: 24, g: 48, b: 58 })
                : glassDark;
              buf.fillRect(wx, wy, 10, 8, glassDark, 0);
              buf.fillRect(wx + 1, wy + 1, 4, 2, refl, 0);
              buf.fillRect(wx + 5, wy, 1, 8, darkEdge, 0);
            }
          } else {
            // Classic / modern recessed windows with upper frame, mullion & crisp sill
            buf.fillRect(wx - 1, wy - 1, 9, 11, darkEdge, 0);
            if (isLit) {
              const topC =
                litRoll > 0.9
                  ? packRGB({ r: 255, g: 244, b: 186 })
                  : litRoll > 0.72
                  ? packRGB({ r: 204, g: 218, b: 138 })
                  : packRGB({ r: 138, g: 162, b: 118 });
              const botC =
                litRoll > 0.9
                  ? packRGB({ r: 216, g: 182, b: 106 })
                  : litRoll > 0.72
                  ? packRGB({ r: 142, g: 158, b: 102 })
                  : packRGB({ r: 84, g: 106, b: 92 });
              buf.fillRect(wx, wy, 7, 4, topC, 0);
              buf.fillRect(wx, wy + 4, 7, 5, botC, 0);
              buf.fillRect(wx, wy + 4, 7, 1, darkEdge, 0);
              buf.fillRect(wx + 3, wy, 1, 9, darkEdge, 0);
            } else {
              buf.fillRect(wx, wy, 7, 9, glassDark, 0);
              // Subtle 1px interior sash glint
              buf.fillRect(wx + 1, wy + 1, 2, 2, packRGB(mixRGB(base, preset.ambientLight, 0.14)), 0);
              buf.fillRect(wx, wy + 4, 7, 1, bandCol, 0);
            }
            // Crisp highlighted windowsill ledge + under-shadow
            buf.fillRect(wx - 1, wy + 9, 9, 1, roofLip, 0);
            buf.fillRect(wx - 1, wy + 10, 9, 1, darkEdge, 0);
          }
        }
      }

      // Ground-floor shopfront windows & clean pixel awnings
      if (screenGroundY - 22 > sy && screenGroundY > 0 && screenGroundY - 22 < h) {
        const awCol = b.tone === 0 ? { r: 152, g: 48, b: 56 } : b.tone === 1 ? { r: 34, g: 98, b: 84 } : { r: 42, g: 72, b: 124 };
        const shopCol = preset.id === 'day' ? packRGB({ r: 196, g: 214, b: 224 }) : packRGB({ r: 196, g: 204, b: 132 });
        const shopBot = preset.id === 'day' ? packRGB({ r: 146, g: 176, b: 196 }) : packRGB({ r: 136, g: 148, b: 96 });
        for (let ax = sx + 10; ax < sx + b.w - 30; ax += 38) {
          buf.fillRect(ax + 2, screenGroundY - 15, 22, 6, shopCol, 0);
          buf.fillRect(ax + 2, screenGroundY - 9, 22, 7, shopBot, 0);
          buf.fillRect(ax + 2, screenGroundY - 15, 22, 2, darkEdge, 0);
          buf.fillRect(ax + 12, screenGroundY - 15, 2, 13, darkEdge, 0);
          for (let st = 0; st < 26; st += 3) {
            const stripe = (st & 1) === 0 ? packRGB(awCol) : packRGB({ r: 218, g: 222, b: 216 });
            buf.fillRect(ax + st, screenGroundY - 19, 3, 4, stripe, 0);
          }
        }
      }

      // Crisp stepped pixel-art fire escape staircase on classic towers
      if (b.style === 0 && b.w > 115) {
        const feCol = packRGB({ r: 6, g: 16, b: 20 });
        const feRim = packRGB({ r: 34, g: 64, b: 74 });
        const fx = sx + b.w - 20;
        for (let fy = sy + 28; fy < Math.min(h, screenGroundY - 34); fy += 30) {
          buf.fillRect(fx, fy, 17, 1, feRim, 0);
          buf.fillRect(fx, fy + 1, 17, 2, feCol, 0);
          buf.fillRect(fx, fy - 6, 2, 6, feCol, 0);
          buf.fillRect(fx + 15, fy - 6, 2, 6, feCol, 0);
          for (let s = 0; s < 7; s++) {
            buf.fillRect(fx + 2 + s * 2, fy + 3 + s * 4, 3, 2, feCol, 0);
          }
        }
      }

      // Signature crisp static red rooftop warning lights on corners (only while corner is intact!)
      if (b.hasBeacon) {
        const red = packRGB({ r: 255, g: 68, b: 64 });
        const core = packRGB({ r: 255, g: 186, b: 172 });
        if (b.cells[0] === 1) {
          buf.fillRect(sx + 4, sy - 3, 3, 3, red, 0);
          buf.setPixel(sx + 5, sy - 2, core, 0);
        }
        if (b.cells[b.cols - 1] === 1) {
          buf.fillRect(sx + b.w - 7, sy - 3, 3, 3, red, 0);
          buf.setPixel(sx + b.w - 6, sy - 2, core, 0);
        }
      }

      // Restore sky cutouts & draw omnidirectional jagged concrete fractures, rebar & rubble!
      if (b.damaged && savedBg && saveW > 0 && saveH > 0) {
        const rubbleDark = packRGB({ r: 14, g: 20, b: 26 });
        const rubbleMid = packRGB({ r: 48, g: 60, b: 68 });
        const rebarCol = packRGB({ r: 88, g: 82, b: 92 });
        const emberCol = packRGB({ r: 255, g: 128, b: 40 });
        const whiteHot = packRGB({ r: 255, g: 244, b: 184 });
        const cs = b.cellSize;
        const restorePx = (px: number, py: number) => {
          if (px >= saveX0 && px < saveX0 + saveW && py >= saveY0 && py < saveY0 + saveH) {
            buf.data[py * w + px] = savedBg[(py - saveY0) * saveW + (px - saveX0)];
          }
        };

        // Pass 1: erase destroyed 2D cells cleanly back to the real sky/space behind
        for (let r = 0; r < b.rows; r++) {
          const cy0 = sy + r * cs - (r === 0 ? 16 : 0);
          const cy1 = Math.min(screenGroundY, sy + (r + 1) * cs);
          if (cy1 <= saveY0 || cy0 >= saveY0 + saveH) continue;
          const drawY0 = Math.max(saveY0, cy0);
          const drawY1 = Math.min(saveY0 + saveH, cy1);
          for (let c = 0; c < b.cols; c++) {
            if (b.cells[r * b.cols + c] !== 0) continue;
            const cx0 = sx + c * cs - (c === 0 ? 4 : 0);
            const cx1 = sx + Math.min(b.w, (c + 1) * cs) + (c === b.cols - 1 ? 4 : 0);
            if (cx1 <= saveX0 || cx0 >= saveX0 + saveW) continue;
            const drawX0 = Math.max(saveX0, cx0);
            const drawX1 = Math.min(saveX0 + saveW, cx1);
            for (let py = drawY0; py < drawY1; py++) {
              const dstOff = py * w + drawX0;
              const srcOff = (py - saveY0) * saveW + (drawX0 - saveX0);
              buf.data.set(savedBg.subarray(srcOff, srcOff + (drawX1 - drawX0)), dstOff);
            }
          }
        }

        // Pass 2: carve ragged organic concrete bites & paint fracture rims + rebar on ALL 4 edges
        for (let r = 0; r < b.rows; r++) {
          const cy0 = sy + r * cs;
          const cy1 = Math.min(screenGroundY, sy + (r + 1) * cs);
          if (cy1 < -8 || cy0 > h + 8) continue;
          for (let c = 0; c < b.cols; c++) {
            const idx = r * b.cols + c;
            if (b.cells[idx] === 0) continue;

            const openUp = r > 0 && b.cells[(r - 1) * b.cols + c] === 0;
            const openDown = r < b.rows - 1 && b.cells[(r + 1) * b.cols + c] === 0;
            const openLeft = c > 0 && b.cells[r * b.cols + (c - 1)] === 0;
            const openRight = c < b.cols - 1 && b.cells[r * b.cols + (c + 1)] === 0;
            if (!openUp && !openDown && !openLeft && !openRight) continue;

            const cx0 = sx + c * cs;
            const cx1 = sx + Math.min(b.w, (c + 1) * cs);
            const flash = b.cellFlash[idx];
            const rimCol = flash > 0.45 ? whiteHot : flash > 0.1 ? emberCol : rubbleMid;

            if (openUp) {
              for (let px = cx0; px < cx1; px++) {
                const bite = ((px * 7 + r * 13) & 3) % 3;
                for (let k = 0; k < bite; k++) restorePx(px, cy0 + k);
                const ey = cy0 + bite;
                if (ey >= 0 && ey < h && px >= 0 && px < w) {
                  buf.fillRect(px, ey, 1, 2, rimCol, 0);
                  buf.fillRect(px, ey + 2, 1, 2, rubbleDark, 0);
                }
              }
              if (((c * 17 + r * 31) & 3) === 0 && cx0 + 3 >= 0 && cx0 + 3 < w) {
                buf.fillRect(cx0 + 3, cy0 - 4, 1, 5, rebarCol, 0);
              }
            }
            if (openDown) {
              for (let px = cx0; px < cx1; px++) {
                const bite = ((px * 11 + r * 7) & 3) % 3;
                for (let k = 0; k < bite; k++) restorePx(px, cy1 - 1 - k);
                const ey = cy1 - 1 - bite;
                if (ey >= 0 && ey < h && px >= 0 && px < w) {
                  buf.fillRect(px, ey - 1, 1, 2, rimCol, 0);
                  buf.fillRect(px, ey - 3, 1, 2, rubbleDark, 0);
                }
              }
              if (((c * 23 + r * 11) & 3) === 1 && cx0 + 4 >= 0 && cx0 + 4 < w) {
                buf.fillRect(cx0 + 4, cy1, 1, 4, rebarCol, 0);
              }
            }
            if (openLeft) {
              for (let py = cy0; py < cy1; py++) {
                const bite = ((py * 13 + c * 5) & 3) % 3;
                for (let k = 0; k < bite; k++) restorePx(cx0 + k, py);
                const ex = cx0 + bite;
                if (ex >= 0 && ex < w && py >= 0 && py < h) {
                  buf.fillRect(ex, py, 2, 1, rimCol, 0);
                  buf.fillRect(ex + 2, py, 2, 1, rubbleDark, 0);
                }
              }
              if (((c * 19 + r * 29) & 3) === 0 && cy0 + 3 >= 0 && cy0 + 3 < h) {
                buf.fillRect(cx0 - 4, cy0 + 3, 5, 1, rebarCol, 0);
              }
            }
            if (openRight) {
              for (let py = cy0; py < cy1; py++) {
                const bite = ((py * 7 + c * 17) & 3) % 3;
                for (let k = 0; k < bite; k++) restorePx(cx1 - 1 - k, py);
                const ex = cx1 - 1 - bite;
                if (ex >= 0 && ex < w && py >= 0 && py < h) {
                  buf.fillRect(ex - 1, py, 2, 1, rimCol, 0);
                  buf.fillRect(ex - 3, py, 2, 1, rubbleDark, 0);
                }
              }
              if (((c * 13 + r * 23) & 3) === 2 && cy0 + 4 >= 0 && cy0 + 4 < h) {
                buf.fillRect(cx1, cy0 + 4, 4, 1, rebarCol, 0);
              }
            }
          }
        }

        // Accumulating pixel rubble mound along the sidewalk in front of heavily damaged towers
        if (b.destroyedCount > 8 && screenGroundY > 0 && screenGroundY < h + 16) {
          const moundH = Math.min(16, Math.round(b.destroyedCount * 0.35));
          for (let rx = Math.max(0, sx - 2); rx < Math.min(w, sx + b.w + 2); rx += 4) {
            const hJitter = Math.max(2, moundH + ((rx * 11) % 5) - 2);
            buf.fillRect(rx, screenGroundY - hJitter, 4, hJitter, rubbleDark, 0);
            buf.fillRect(rx, screenGroundY - hJitter, 4, 2, rubbleMid, 0);
          }
        }
      }
    }

    // 4. Molten laser scorch craters (crisp, strictly clipped inside solid surfaces!)
    for (const s of this.scorches) {
      const dx = this.wrappedDelta(camX + w * 0.5, s.x) + w * 0.5;
      const sx = Math.round(dx);
      const sy = Math.round(s.y - camY);
      if (sx < -12 || sx > w + 12 || sy < -12 || sy > h + 12) continue;
      if (s.heat > 0.08) {
        buf.fillCircle(sx, sy, s.radius, packRGB({ r: 16, g: 12, b: 18 }), 0);
        const col =
          s.heat > 0.65
            ? { r: 255, g: 236, b: 132 }
            : s.heat > 0.3
            ? { r: 255, g: 118, b: 42 }
            : { r: 188, g: 44, b: 28 };
        buf.fillCircle(sx, sy, s.radius * 0.64, packRGB(col), 0);
        if (s.heat > 0.35) {
          buf.drawGlow(sx, sy, 8 * s.heat + 2, { r: 255, g: 102, b: 42 }, 0.45 * s.heat, true);
        }
      } else {
        buf.fillCircle(sx, sy, Math.max(0.8, s.radius * 0.8), packRGB({ r: 14, g: 12, b: 18 }), 0);
      }
    }

    // 5. Interactive rooftop props
    for (const p of this.props) {
      if (!p.alive) continue;
      const dx = this.wrappedDelta(camX + w * 0.5, p.x) + w * 0.5;
      const sx = Math.round(dx);
      const sy = Math.round(p.y - camY);
      if (sx < -64 || sx > w + 64 || sy < -90 || sy > h + 90) continue;
      this.renderProp(buf, p, sx, sy);
    }
  }

  private renderProp(buf: PixelBuffer, p: DestructibleProp, sx: number, sy: number): void {
    const flash = p.hitFlash > 0.2;
    if (p.type === 'antenna') {
      const col = flash ? packRGB({ r: 255, g: 230, b: 180 }) : packRGB({ r: 96, g: 116, b: 128 });
      const dark = packRGB({ r: 24, g: 46, b: 56 });
      buf.drawLine(sx - 4, sy, sx - 1, sy - p.h + 14, dark, 0);
      buf.drawLine(sx + 4, sy, sx + 1, sy - p.h + 14, dark, 0);
      buf.fillRect(sx - 1, sy - p.h, 2, p.h, col, 0);
      buf.fillRect(sx - 7, sy - p.h + 12, 14, 2, col, 0);
      buf.fillRect(sx - 5, sy - p.h + 23, 10, 2, col, 0);
      buf.fillRect(sx - 1, sy - p.h - 2, 2, 2, packRGB({ r: 255, g: 76, b: 72 }), 0);
    } else if (p.type === 'water_tower') {
      const legCol = packRGB({ r: 24, g: 44, b: 52 });
      const wood = flash ? packRGB({ r: 255, g: 215, b: 165 }) : packRGB({ r: 102, g: 68, b: 58 });
      const woodLit = flash ? packRGB({ r: 255, g: 245, b: 215 }) : packRGB({ r: 142, g: 94, b: 74 });
      const roof = packRGB({ r: 54, g: 52, b: 68 });
      const roofLit = packRGB({ r: 84, g: 78, b: 98 });
      buf.fillRect(sx - 12, sy - 17, 2, 17, legCol, 0);
      buf.fillRect(sx + 10, sy - 17, 2, 17, legCol, 0);
      buf.fillRect(sx - 1, sy - 17, 2, 17, legCol, 0);
      buf.fillRect(sx - 12, sy - 9, 24, 2, legCol, 0);
      buf.fillRect(sx - 13, sy - 18, 26, 2, legCol, 0);
      buf.fillRect(sx - 15, sy - 39, 30, 21, wood, 0);
      buf.fillRect(sx - 15, sy - 39, 5, 21, woodLit, 0);
      buf.fillRect(sx - 15, sy - 33, 30, 2, legCol, 0);
      buf.fillRect(sx - 15, sy - 26, 30, 2, legCol, 0);
      buf.fillRect(sx - 15, sy - 20, 30, 2, legCol, 0);
      for (let r = 0; r < 6; r++) {
        const rw = 34 - r * 6;
        const ry = sy - 41 - r * 2;
        buf.fillRect(sx - Math.round(rw * 0.5), ry, rw, 2, roof, 0);
        buf.fillRect(sx - Math.round(rw * 0.5), ry, 4, 2, roofLit, 0);
      }
      buf.fillRect(sx - 1, sy - 54, 2, 3, legCol, 0);
    } else if (p.type === 'ac_unit') {
      const body = flash ? packRGB({ r: 255, g: 225, b: 185 }) : packRGB({ r: 62, g: 82, b: 96 });
      const lit = packRGB({ r: 96, g: 118, b: 132 });
      const vent = packRGB({ r: 22, g: 36, b: 44 });
      buf.fillRect(sx - 12, sy - 18, 24, 18, body, 0);
      buf.fillRect(sx - 12, sy - 18, 24, 2, lit, 0);
      buf.fillRect(sx - 9, sy - 14, 9, 10, vent, 0);
      buf.fillRect(sx - 9, sy - 10, 9, 1, body, 0);
      buf.fillRect(sx + 3, sy - 14, 6, 3, vent, 0);
      buf.fillRect(sx + 3, sy - 9, 6, 3, vent, 0);
    } else if (p.type === 'crate') {
      const c1 = flash ? packRGB({ r: 255, g: 230, b: 170 }) : packRGB({ r: 142, g: 98, b: 62 });
      const c2 = packRGB({ r: 84, g: 56, b: 36 });
      const cLit = packRGB({ r: 176, g: 126, b: 82 });
      buf.fillRect(sx - 8, sy - 16, 16, 16, c1, 0);
      buf.fillRect(sx - 8, sy - 16, 16, 2, cLit, 0);
      for (let k = 0; k < 12; k += 2) {
        buf.fillRect(sx - 6 + k, sy - 14 + k, 2, 2, c2, 0);
      }
      buf.fillRect(sx - 8, sy - 16, 16, 2, c2, 0);
      buf.fillRect(sx - 8, sy - 2, 16, 2, c2, 0);
      buf.fillRect(sx - 8, sy - 16, 2, 16, c2, 0);
      buf.fillRect(sx + 6, sy - 16, 2, 16, c2, 0);
    } else if (p.type === 'barrel') {
      const red = flash ? packRGB({ r: 255, g: 248, b: 205 }) : packRGB({ r: 196, g: 52, b: 48 });
      const lit = packRGB({ r: 242, g: 132, b: 74 });
      const stripe = packRGB({ r: 244, g: 208, b: 84 });
      const dark = packRGB({ r: 68, g: 18, b: 24 });
      buf.fillRect(sx - 6, sy - 18, 12, 18, red, 0);
      buf.fillRect(sx - 6, sy - 18, 3, 18, lit, 0);
      buf.fillRect(sx - 6, sy - 11, 12, 3, stripe, 0);
      buf.fillRect(sx - 6, sy - 18, 12, 2, dark, 0);
      buf.fillRect(sx - 6, sy - 2, 12, 2, dark, 0);
    } else if (p.type === 'satellite') {
      const metal = flash ? packRGB({ r: 255, g: 242, b: 196 }) : packRGB({ r: 122, g: 146, b: 164 });
      const metalLit = packRGB({ r: 176, g: 198, b: 214 });
      const dark = packRGB({ r: 34, g: 52, b: 64 });
      buf.fillRect(sx - 4, sy - 2, 8, 2, dark, 0);
      buf.fillRect(sx - 2, sy - 10, 4, 9, dark, 0);
      buf.fillRect(sx - 10, sy - 20, 4, 4, metalLit, 0);
      buf.fillRect(sx - 8, sy - 16, 6, 4, metal, 0);
      buf.fillRect(sx - 4, sy - 13, 8, 4, metal, 0);
      buf.fillRect(sx + 2, sy - 12, 6, 3, dark, 0);
      buf.fillRect(sx + 1, sy - 15, 2, 2, dark, 0);
      buf.fillRect(sx + 4, sy - 18, 2, 2, dark, 0);
      buf.fillRect(sx + 6, sy - 20, 2, 2, packRGB({ r: 128, g: 238, b: 255 }), 0);
    } else if (p.type === 'chimney') {
      const brick = flash ? packRGB({ r: 255, g: 224, b: 178 }) : packRGB({ r: 84, g: 52, b: 56 });
      const brickLit = packRGB({ r: 118, g: 72, b: 74 });
      const rim = packRGB({ r: 42, g: 28, b: 36 });
      buf.fillRect(sx - 7, sy - 28, 14, 28, brick, 0);
      buf.fillRect(sx - 7, sy - 28, 3, 28, brickLit, 0);
      buf.fillRect(sx - 9, sy - 28, 18, 5, rim, 0);
    } else if (p.type === 'billboard') {
      const frameRgb: RGB = { r: 22, g: 38, b: 46 };
      const frame = packRGB(frameRgb);
      const accents: RGB[] = [
        { r: 244, g: 204, b: 96 },
        { r: 112, g: 224, b: 238 },
        { r: 255, g: 118, b: 112 },
      ];
      const glowCol = accents[p.accentHue % accents.length];
      buf.fillRect(sx - 18, sy - 11, 3, 11, frame, 0);
      buf.fillRect(sx + 15, sy - 11, 3, 11, frame, 0);
      buf.fillRect(sx - 18, sy - 5, 36, 2, frame, 0);
      buf.fillRect(sx - 26, sy - 36, 52, 26, frame, 0);
      buf.fillRect(
        sx - 23,
        sy - 33,
        46,
        20,
        flash ? packRGB({ r: 255, g: 250, b: 225 }) : packRGB(mixRGB(frameRgb, glowCol, 0.2)),
        0
      );
      // Static crisp marquee bars on billboard face
      const barWidths = [30, 22, 34, 18];
      for (let i = 0; i < 4; i++) {
        buf.fillRect(sx - 19, sy - 30 + i * 4, barWidths[i], 2, packRGB(glowCol), 0);
      }
    }
  }
}
