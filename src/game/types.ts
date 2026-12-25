export type TimeOfDay = 'sunset' | 'day' | 'night';
export type WindLevel = 'calm' | 'breeze' | 'gale';
export type GameMode = 'TITLE_MENU' | 'PLAYING';

export interface RGB {
  r: number;
  g: number;
  b: number;
}

export interface SkyPreset {
  id: TimeOfDay;
  label: string;
  stops: RGB[]; // top -> bottom
  sunColor: RGB;
  sunHalo: RGB;
  sunPosY: number; // 0..1 fraction of viewport
  cloudLit: RGB;
  cloudMid: RGB;
  cloudShade: RGB;
  farCity: RGB;
  midCity: RGB;
  midWindow: RGB;
  ambientLight: RGB; // hero rim tint
  sunDir: { x: number; y: number }; // unit vector pointing TOWARD light source
  starAlpha: number;
}

export interface GameConfig {
  timeOfDay: TimeOfDay;
  windLevel: WindLevel;
  slowMo: boolean;
  muted: boolean;
  showSkeleton: boolean;
}

export interface Vec2 {
  x: number;
  y: number;
}

export interface HeroStats {
  speed: number;
  altitude: number;
  firing: boolean;
  boosting: boolean;
  destroyedProps: number;
  totalProps: number;
}

export interface TouchInput {
  moveX: number; // -1..1
  moveY: number; // -1..1
  aimX: number; // -1..1 manual right-stick laser direction
  aimY: number; // -1..1 manual right-stick laser direction
  boosting: boolean;
  firingButton: boolean;
}

export const WIND_SPEEDS: Record<WindLevel, number> = {
  calm: 10,
  breeze: 42,
  gale: 98,
};

export const SKY_PRESETS: Record<TimeOfDay, SkyPreset> = {
  sunset: {
    id: 'sunset',
    label: 'Atardecer',
    stops: [
      { r: 146, g: 129, b: 204 },
      { r: 186, g: 138, b: 184 },
      { r: 224, g: 152, b: 158 },
      { r: 248, g: 178, b: 152 },
      { r: 255, g: 210, b: 168 },
    ],
    sunColor: { r: 255, g: 254, b: 250 },
    sunHalo: { r: 255, g: 236, b: 218 },
    sunPosY: 0.28,
    cloudLit: { r: 255, g: 214, b: 178 },
    cloudMid: { r: 226, g: 148, b: 156 },
    cloudShade: { r: 142, g: 76, b: 112 },
    farCity: { r: 202, g: 112, b: 148 },
    midCity: { r: 138, g: 72, b: 108 },
    midWindow: { r: 255, g: 238, b: 196 },
    ambientLight: { r: 255, g: 216, b: 188 },
    sunDir: { x: -0.78, y: -0.62 },
    starAlpha: 0,
  },
  day: {
    id: 'day',
    label: 'Día',
    stops: [
      { r: 34, g: 106, b: 189 },
      { r: 64, g: 142, b: 219 },
      { r: 112, g: 182, b: 238 },
      { r: 168, g: 216, b: 248 },
      { r: 218, g: 240, b: 252 },
    ],
    sunColor: { r: 255, g: 252, b: 232 },
    sunHalo: { r: 255, g: 240, b: 182 },
    sunPosY: 0.24,
    cloudLit: { r: 255, g: 255, b: 255 },
    cloudMid: { r: 214, g: 232, b: 248 },
    cloudShade: { r: 132, g: 168, b: 212 },
    farCity: { r: 116, g: 158, b: 206 },
    midCity: { r: 66, g: 102, b: 148 },
    midWindow: { r: 190, g: 226, b: 252 },
    ambientLight: { r: 255, g: 248, b: 226 },
    sunDir: { x: -0.62, y: -0.78 },
    starAlpha: 0,
  },
  night: {
    id: 'night',
    label: 'Noche',
    stops: [
      { r: 10, g: 13, b: 30 },
      { r: 16, g: 22, b: 48 },
      { r: 25, g: 34, b: 70 },
      { r: 39, g: 49, b: 92 },
      { r: 58, g: 64, b: 108 },
    ],
    sunColor: { r: 234, g: 242, b: 255 },
    sunHalo: { r: 120, g: 156, b: 228 },
    sunPosY: 0.26,
    cloudLit: { r: 114, g: 132, b: 178 },
    cloudMid: { r: 62, g: 76, b: 118 },
    cloudShade: { r: 26, g: 32, b: 60 },
    farCity: { r: 30, g: 38, b: 72 },
    midCity: { r: 18, g: 22, b: 44 },
    midWindow: { r: 255, g: 214, b: 128 },
    ambientLight: { r: 142, g: 178, b: 240 },
    sunDir: { x: -0.58, y: -0.81 },
    starAlpha: 1,
  },
};

export const WORLD_WIDTH = 2600;
export const GROUND_Y = 560;
export const CEILING_Y = -1120;
