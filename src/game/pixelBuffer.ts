import { RGB } from './types';

// 4x4 Bayer ordered dithering threshold matrix normalized to 0..1
export const BAYER4: readonly number[] = [
  0 / 16, 8 / 16, 2 / 16, 10 / 16,
  12 / 16, 4 / 16, 14 / 16, 6 / 16,
  3 / 16, 11 / 16, 1 / 16, 9 / 16,
  15 / 16, 7 / 16, 13 / 16, 5 / 16,
];

export function bayerAt(x: number, y: number): number {
  return BAYER4[((y & 3) << 2) | (x & 3)];
}

export function packRGBA(r: number, g: number, b: number, a = 255): number {
  const cr = r < 0 ? 0 : r > 255 ? 255 : r | 0;
  const cg = g < 0 ? 0 : g > 255 ? 255 : g | 0;
  const cb = b < 0 ? 0 : b > 255 ? 255 : b | 0;
  const ca = a < 0 ? 0 : a > 255 ? 255 : a | 0;
  return (ca << 24) | (cb << 16) | (cg << 8) | cr;
}

export function packRGB(c: RGB, a = 255): number {
  return packRGBA(c.r, c.g, c.b, a);
}

export function mixRGB(a: RGB, b: RGB, t: number): RGB {
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  return {
    r: a.r + (b.r - a.r) * k,
    g: a.g + (b.g - a.g) * k,
    b: a.b + (b.b - a.b) * k,
  };
}

/**
 * Fast low-resolution software pixel buffer backed by ImageData + Uint32Array.
 * Guarantees crisp square pixels with zero anti-aliasing blur.
 */
export class PixelBuffer {
  readonly width: number;
  readonly height: number;
  readonly imageData: ImageData;
  readonly data: Uint32Array;
  // Auxiliary metadata for hero outline & rim lighting (0 = empty, 1 = opaque body/cape, 2 = emissive eye/glow)
  readonly mask: Uint8Array;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.imageData = new ImageData(width, height);
    this.data = new Uint32Array(this.imageData.data.buffer);
    this.mask = new Uint8Array(width * height);
  }

  clear(color = 0): void {
    this.data.fill(color);
    this.mask.fill(0);
  }

  setPixel(x: number, y: number, color: number, maskVal = 1): void {
    const ix = x | 0;
    const iy = y | 0;
    if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.height) return;
    const idx = iy * this.width + ix;
    this.data[idx] = color;
    this.mask[idx] = maskVal;
  }

  blendPixel(x: number, y: number, r: number, g: number, b: number, alpha: number): void {
    const ix = x | 0;
    const iy = y | 0;
    if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.height) return;
    if (alpha <= 0.004) return;
    const idx = iy * this.width + ix;
    if (alpha >= 0.996) {
      this.data[idx] = packRGBA(r, g, b, 255);
      return;
    }
    const dst = this.data[idx];
    const dr = dst & 255;
    const dg = (dst >> 8) & 255;
    const db = (dst >> 16) & 255;
    const inv = 1 - alpha;
    this.data[idx] = packRGBA(
      dr * inv + r * alpha,
      dg * inv + g * alpha,
      db * inv + b * alpha,
      255
    );
  }

  addPixel(x: number, y: number, r: number, g: number, b: number, strength = 1): void {
    const ix = x | 0;
    const iy = y | 0;
    if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.height) return;
    const idx = iy * this.width + ix;
    const dst = this.data[idx];
    const dr = dst & 255;
    const dg = (dst >> 8) & 255;
    const db = (dst >> 16) & 255;
    const nr = dr + r * strength;
    const ng = dg + g * strength;
    const nb = db + b * strength;
    this.data[idx] = packRGBA(nr, ng, nb, 255);
  }

  fillRect(x: number, y: number, w: number, h: number, color: number, maskVal = 1): void {
    let x0 = Math.floor(x);
    let y0 = Math.floor(y);
    let x1 = Math.floor(x + w);
    let y1 = Math.floor(y + h);
    if (x0 < 0) x0 = 0;
    if (y0 < 0) y0 = 0;
    if (x1 > this.width) x1 = this.width;
    if (y1 > this.height) y1 = this.height;
    for (let py = y0; py < y1; py++) {
      let idx = py * this.width + x0;
      for (let px = x0; px < x1; px++) {
        this.data[idx] = color;
        this.mask[idx] = maskVal;
        idx++;
      }
    }
  }

  blendRect(x: number, y: number, w: number, h: number, r: number, g: number, b: number, a: number): void {
    let x0 = Math.floor(x);
    let y0 = Math.floor(y);
    let x1 = Math.floor(x + w);
    let y1 = Math.floor(y + h);
    if (x0 < 0) x0 = 0;
    if (y0 < 0) y0 = 0;
    if (x1 > this.width) x1 = this.width;
    if (y1 > this.height) y1 = this.height;
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        this.blendPixel(px, py, r, g, b, a);
      }
    }
  }

  fillCircle(cx: number, cy: number, radius: number, color: number, maskVal = 1): void {
    const r = radius;
    const r2 = r * r;
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(this.width - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + r));
    for (let py = y0; py <= y1; py++) {
      const dy = py + 0.5 - cy;
      for (let px = x0; px <= x1; px++) {
        const dx = px + 0.5 - cx;
        if (dx * dx + dy * dy <= r2) {
          const idx = py * this.width + px;
          this.data[idx] = color;
          this.mask[idx] = maskVal;
        }
      }
    }
  }

  drawGlow(cx: number, cy: number, radius: number, color: RGB, intensity: number, dither = false): void {
    if (intensity <= 0.01 || radius <= 0.5) return;
    const r2 = radius * radius;
    const x0 = Math.max(0, Math.floor(cx - radius));
    const x1 = Math.min(this.width - 1, Math.ceil(cx + radius));
    const y0 = Math.max(0, Math.floor(cy - radius));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + radius));
    for (let py = y0; py <= y1; py++) {
      const dy = py + 0.5 - cy;
      for (let px = x0; px <= x1; px++) {
        const dx = px + 0.5 - cx;
        const d2 = dx * dx + dy * dy;
        if (d2 < r2) {
          const d = Math.sqrt(d2) / radius;
          const falloff = (1 - d) * (1 - d);
          let amt = falloff * intensity;
          if (dither) {
            amt = Math.floor(amt * 4 + bayerAt(px, py)) / 4;
            if (amt <= 0) continue;
          }
          this.addPixel(px, py, color.r, color.g, color.b, amt);
        }
      }
    }
  }

  drawLine(x0: number, y0: number, x1: number, y1: number, color: number, maskVal = 1): void {
    let ix0 = Math.round(x0);
    let iy0 = Math.round(y0);
    const ix1 = Math.round(x1);
    const iy1 = Math.round(y1);
    const dx = Math.abs(ix1 - ix0);
    const dy = -Math.abs(iy1 - iy0);
    const sx = ix0 < ix1 ? 1 : -1;
    const sy = iy0 < iy1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.setPixel(ix0, iy0, color, maskVal);
      if (ix0 === ix1 && iy0 === iy1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        ix0 += sx;
      }
      if (e2 <= dx) {
        err += dx;
        iy0 += sy;
      }
    }
  }

  drawCircleOutline(cx: number, cy: number, radius: number, color: number, alpha = 1): void {
    if (radius < 1) return;
    const steps = Math.max(16, Math.ceil(radius * 6.5));
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const px = Math.round(cx + Math.cos(a) * radius);
      const py = Math.round(cy + Math.sin(a) * radius);
      if (alpha >= 0.99) {
        this.setPixel(px, py, color);
      } else {
        this.blendPixel(px, py, color & 255, (color >> 8) & 255, (color >> 16) & 255, alpha);
      }
    }
  }

  /**
   * Blits a hand-crafted 2D pixel-art sprite rotated around its local pivot
   * using reverse nearest-neighbor mapping (crisp flat 2D pixels, zero gaps,
   * zero cylindrical 3D gradients, optional hard-edged laser rim tint).
   */
  blitSpriteRotated(
    rows: string[],
    palette: Record<string, number>,
    pivotX: number,
    pivotY: number,
    destX: number,
    destY: number,
    angle: number,
    flipX = false,
    laserEdgeColor = 0,
    laserPower = 0
  ): void {
    const sh = rows.length;
    if (sh === 0) return;
    const sw = rows[0].length;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);

    // Compute rotated bounding box in destination buffer coordinates
    const corners = [
      [-pivotX, -pivotY],
      [sw - pivotX, -pivotY],
      [-pivotX, sh - pivotY],
      [sw - pivotX, sh - pivotY],
    ];
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [cx, cy] of corners) {
      const fx = flipX ? -cx : cx;
      const rx = fx * cos - cy * sin;
      const ry = fx * sin + cy * cos;
      if (rx < minX) minX = rx;
      if (rx > maxX) maxX = rx;
      if (ry < minY) minY = ry;
      if (ry > maxY) maxY = ry;
    }

    const x0 = Math.max(0, Math.floor(destX + minX - 1));
    const x1 = Math.min(this.width - 1, Math.ceil(destX + maxX + 1));
    const y0 = Math.max(0, Math.floor(destY + minY - 1));
    const y1 = Math.min(this.height - 1, Math.ceil(destY + maxY + 1));

    const snapDestX = Math.round(destX);
    const snapDestY = Math.round(destY);

    for (let py = y0; py <= y1; py++) {
      const dy = py + 0.5 - snapDestY;
      for (let px = x0; px <= x1; px++) {
        const dx = px + 0.5 - snapDestX;
        // Reverse rotate into local sprite space
        const rx = dx * cos + dy * sin;
        const ry = -dx * sin + dy * cos;
        const sx = Math.floor((flipX ? -rx : rx) + pivotX);
        const sy = Math.floor(ry + pivotY);
        if (sx < 0 || sx >= sw || sy < 0 || sy >= sh) continue;
        const ch = rows[sy][sx];
        if (ch === '.' || ch === ' ') continue;
        const col = palette[ch];
        if (!col) continue;
        const idx = py * this.width + px;
        // Crisp 2D graphic rim pixel on the front-most column when firing lasers
        if (laserPower > 0.35 && laserEdgeColor !== 0 && sx >= sw - 2 && ch !== 'e' && ch !== 'E') {
          this.data[idx] = laserEdgeColor;
        } else {
          this.data[idx] = col;
        }
        this.mask[idx] = ch === 'E' ? 2 : 1;
      }
    }
  }

  /**
   * Pixel-perfect oriented tapered capsule rasterizer with 3-tone directional cel shading
   * plus optional dynamic emissive rim-light (e.g., from heat-vision eye lasers).
   */
  drawShadedCapsule(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    r0: number,
    r1: number,
    shadeFn: (t: number, ndl: number, rim: number, px: number, py: number) => number,
    sunDirX: number,
    sunDirY: number,
    laserDirX = 0,
    laserDirY = 0,
    laserPower = 0
  ): void {
    const minX = Math.max(0, Math.floor(Math.min(x0 - r0, x1 - r1) - 1));
    const maxX = Math.min(this.width - 1, Math.ceil(Math.max(x0 + r0, x1 + r1) + 1));
    const minY = Math.max(0, Math.floor(Math.min(y0 - r0, y1 - r1) - 1));
    const maxY = Math.min(this.height - 1, Math.ceil(Math.max(y0 + r0, y1 + r1) + 1));

    const vx = x1 - x0;
    const vy = y1 - y0;
    const len2 = vx * vx + vy * vy;

    for (let py = minY; py <= maxY; py++) {
      const cy = py + 0.5;
      for (let px = minX; px <= maxX; px++) {
        const cx = px + 0.5;
        let t = 0;
        if (len2 > 0.0001) {
          t = ((cx - x0) * vx + (cy - y0) * vy) / len2;
          if (t < 0) t = 0;
          else if (t > 1) t = 1;
        }
        const bx = x0 + vx * t;
        const by = y0 + vy * t;
        const dx = cx - bx;
        const dy = cy - by;
        const rad = r0 + (r1 - r0) * t;
        const d2 = dx * dx + dy * dy;
        if (d2 <= rad * rad) {
          const d = Math.sqrt(d2);
          const nx = d > 0.001 ? dx / rad : sunDirX * 0.5;
          const ny = d > 0.001 ? dy / rad : sunDirY * 0.5;
          const ndl = nx * sunDirX + ny * sunDirY;
          const rim = laserPower > 0.01 ? Math.max(0, nx * laserDirX + ny * laserDirY) * laserPower : 0;
          const color = shadeFn(t, ndl, rim, px, py);
          if (color !== 0) {
            const idx = py * this.width + px;
            this.data[idx] = color;
            this.mask[idx] = 1;
          }
        }
      }
    }
  }

  /**
   * Exact integer-pixel triangle rasterizer for Verlet cloth cape quads.
   */
  fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: number,
    altColor = 0,
    useBayer = false
  ): void {
    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2) - 1));
    const maxX = Math.min(this.width - 1, Math.ceil(Math.max(x0, x1, x2) + 1));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2) - 1));
    const maxY = Math.min(this.height - 1, Math.ceil(Math.max(y0, y1, y2) + 1));

    const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (Math.abs(area) < 0.01) return;
    const inv = area > 0 ? 1 : -1;

    const e01x = (y1 - y0) * inv;
    const e01y = (x0 - x1) * inv;
    const l01 = Math.hypot(e01x, e01y) || 1;
    const e12x = (y2 - y1) * inv;
    const e12y = (x1 - x2) * inv;
    const l12 = Math.hypot(e12x, e12y) || 1;
    const e20x = (y0 - y2) * inv;
    const e20y = (x2 - x0) * inv;
    const l20 = Math.hypot(e20x, e20y) || 1;

    const tol01 = l01 * 0.52;
    const tol12 = l12 * 0.52;
    const tol20 = l20 * 0.52;

    for (let py = minY; py <= maxY; py++) {
      const cy = py + 0.5;
      for (let px = minX; px <= maxX; px++) {
        const cx = px + 0.5;
        const w0 = (cx - x0) * e01x + (cy - y0) * e01y;
        const w1 = (cx - x1) * e12x + (cy - y1) * e12y;
        const w2 = (cx - x2) * e20x + (cy - y2) * e20y;
        if (w0 <= tol01 && w1 <= tol12 && w2 <= tol20) {
          const idx = py * this.width + px;
          if (useBayer && altColor !== 0 && ((px + py) & 1) === 0) {
            this.data[idx] = altColor;
          } else {
            this.data[idx] = color;
          }
          this.mask[idx] = 1;
        }
      }
    }
  }

  /**
   * Composites a hero/cape scratch buffer onto this buffer with an automatic
   * crisp 1px chromatic outline (dark indigo-plum shadow edge, optionally warmed
   * on the side facing the firing eye lasers).
   */
  blitWithOutline(
    src: PixelBuffer,
    destX: number,
    destY: number,
    outlineColor: number,
    laserRimColor: number,
    laserDirX: number,
    laserDirY: number,
    laserPower: number,
    heatDirX = 0,
    heatDirY = 0,
    heatPower = 0
  ): void {
    const sw = src.width;
    const sh = src.height;
    const ox = Math.round(destX);
    const oy = Math.round(destY);
    const hdx1 = Math.round(heatDirX * 1.4);
    const hdy1 = Math.round(heatDirY * 1.4);
    const hdx2 = Math.round(heatDirX * 2.6);
    const hdy2 = Math.round(heatDirY * 2.6);

    for (let sy = 0; sy < sh; sy++) {
      const dy = oy + sy;
      if (dy < 0 || dy >= this.height) continue;
      for (let sx = 0; sx < sw; sx++) {
        const dx = ox + sx;
        if (dx < 0 || dx >= this.width) continue;
        const sIdx = sy * sw + sx;
        const sm = src.mask[sIdx];
        const dIdx = dy * this.width + dx;
        if (sm !== 0) {
          let col = src.data[sIdx];
          // Glow front-facing leading-edge pixels red-hot during extreme hypersonic ionization!
          if (heatPower > 0.04) {
            const x1 = sx + hdx1;
            const y1 = sy + hdy1;
            const front1 = x1 < 0 || x1 >= sw || y1 < 0 || y1 >= sh || src.mask[y1 * sw + x1] === 0;
            const x2 = sx + hdx2;
            const y2 = sy + hdy2;
            const front2 =
              !front1 && (x2 < 0 || x2 >= sw || y2 < 0 || y2 >= sh || src.mask[y2 * sw + x2] === 0);
            if (front1 || front2) {
              const r = col & 255;
              const g = (col >> 8) & 255;
              const b = (col >> 16) & 255;
              const t = front1 ? heatPower * 0.78 : heatPower * 0.36;
              const tr = front1 ? 255 : 255;
              const tg = front1 ? Math.round(78 + heatPower * 68) : 52;
              const tb = front1 ? Math.round(28 + heatPower * 22) : 28;
              const nr = Math.min(255, Math.round(r + (tr - r) * t));
              const ng = Math.min(255, Math.round(g + (tg - g) * t));
              const nb = Math.min(255, Math.round(b + (tb - b) * t));
              col = (255 << 24) | (nb << 16) | (ng << 8) | nr;
            }
          }
          this.data[dIdx] = col;
        } else {
          // Check 4-neighborhood for outline
          let hit = false;
          let nx = 0;
          let ny = 0;
          if (sx > 0 && src.mask[sIdx - 1] === 1) { hit = true; nx += 1; }
          if (sx < sw - 1 && src.mask[sIdx + 1] === 1) { hit = true; nx -= 1; }
          if (sy > 0 && src.mask[sIdx - sw] === 1) { hit = true; ny += 1; }
          if (sy < sh - 1 && src.mask[sIdx + sw] === 1) { hit = true; ny -= 1; }
          if (hit) {
            const heatDot = heatPower > 0.04 ? nx * heatDirX + ny * heatDirY : -1;
            if (heatDot > 0.1) {
              const hot = heatDot > 0.65 && heatPower > 0.55;
              const hr = 255;
              const hg = hot ? 186 : 66;
              const hb = hot ? 88 : 34;
              this.data[dIdx] = (255 << 24) | (hb << 16) | (hg << 8) | hr;
            } else if (laserPower > 0.25 && nx * laserDirX + ny * laserDirY > 0.35) {
              this.data[dIdx] = laserRimColor;
            } else {
              this.data[dIdx] = outlineColor;
            }
          }
        }
      }
    }
  }
}
