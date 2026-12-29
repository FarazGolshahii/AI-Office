// The floor's own colours (plan P3.5, ADR-0021): Office-Iso's day and night tables, its state
// colours, and what people look like. Names are the artboard's. Everything here is a CSS string, so
// the canvas and the HTML overlay use the same constants; `parseColor` turns one into the number
// and alpha a PixiJS fill takes.

import type { VisibleState } from '../design/status';

export type FloorMode = 'day' | 'night';

export interface FloorPalette {
  /** Floor, its grid lines, the slab's two faces and the shadow under it; shade under a person. */
  floor: string;
  grid: string;
  slabL: string;
  slabR: string;
  shadow: string;
  shade: string;
  /** North (R) and west (L) walls, their cap with its ends, and the skirting board. */
  wallR: string;
  wallL: string;
  cap: string;
  capR: string;
  capL: string;
  base: string;
  /**
   * Windows: frame, sky from top to bottom, two rows of buildings, lit windows, light on the floor.
   */
  frame: string;
  sky1: string;
  sky2: string;
  bld: string;
  bld2: string;
  lit: string;
  sun: string;
  /** Desk faces, monitor and its stand, keyboard. */
  deskTop: string;
  deskL: string;
  deskR: string;
  mon: string;
  monS: string;
  keyT: string;
  keyS: string;
  /** Chair: its left faces, the top, the right faces and the back. */
  chair: string;
  chairT: string;
  chairR: string;
  chairB: string;
  paper: string;
  paperS: string;
  mug: string;
  /** Rugs, the wash on the CEO's floor and the glass around it. */
  rug: string;
  rug2: string;
  ceoFloor: string;
  glassF: string;
  glassS: string;
  /** Library: shelf faces, its inside and the books. */
  woodT: string;
  woodL: string;
  woodR: string;
  woodIn: string;
  books: readonly string[];
  /** Plants, sofa and lamp. */
  potT: string;
  pot: string;
  potR: string;
  leaf: string;
  leaf2: string;
  sofa: string;
  sofaT: string;
  sofaR: string;
  lampPole: string;
  lampShade: string;
  /** Sandbox racks, and the sprint board with its frame. */
  rackT: string;
  rackL: string;
  rackR: string;
  rackLine: string;
  board: string;
  boardF: string;
  pants: string;
  shoe: string;
  /** Open desks: dashes and the ghost of a top. */
  dash: string;
  ghost: string;
  /** Opacity of a screen's glow and of a halo's fill. */
  glow: number;
  halo: number;
  /** Walks and consults, and the ring around the selected person. */
  path: string;
  sel: string;
  /** Cards on the board, one colour per column. */
  cards: readonly string[];
}

export const DAY_PALETTE: Readonly<FloorPalette> = {
  floor: '#ECE6DA',
  grid: 'rgba(23,24,28,0.035)',
  slabL: '#D7CEBD',
  slabR: '#C8BEAB',
  shadow: 'rgba(70,56,30,0.30)',
  shade: 'rgba(60,50,30,0.13)',
  wallR: '#F8F5EF',
  wallL: '#EEE9DF',
  cap: '#DCD4C5',
  capR: '#CFC6B5',
  capL: '#D8D0C0',
  base: '#D3CAB9',
  frame: '#CFC8BB',
  sky1: '#BCD7F1',
  sky2: '#EAF3FB',
  bld: '#B4C3D6',
  bld2: '#A3B4CA',
  lit: '#F2C45A',
  sun: 'rgba(255,255,255,0.45)',
  deskTop: '#FFFFFF',
  deskL: '#ECE7DD',
  deskR: '#DDD6C8',
  mon: '#2B2E36',
  monS: '#3B3F49',
  keyT: '#E6E1D7',
  keyS: '#CFC8BA',
  chair: '#3E4452',
  chairT: '#4C5364',
  chairR: '#353A46',
  chairB: '#444B5A',
  paper: '#FFFFFF',
  paperS: '#E2DCCF',
  mug: '#FFFFFF',
  rug: 'rgba(120,96,60,0.07)',
  rug2: 'rgba(120,96,60,0.10)',
  ceoFloor: 'rgba(150,110,60,0.10)',
  glassF: 'rgba(150,190,235,0.16)',
  glassS: 'rgba(100,140,195,0.55)',
  woodT: '#D8B68C',
  woodL: '#C79F72',
  woodR: '#B48C62',
  woodIn: '#8E6A47',
  books: ['#C9B79A', '#A9B8C9', '#B9A3B0', '#A9BFAE', '#D9A07A'],
  potT: '#E7DFD0',
  pot: '#DDD3C2',
  potR: '#CFC4B1',
  leaf: '#5FA273',
  leaf2: '#4A8C5F',
  sofa: '#C9765A',
  sofaT: '#D98A6E',
  sofaR: '#B4654B',
  lampPole: '#4A4C55',
  lampShade: '#F3EBDD',
  rackT: '#454B58',
  rackL: '#363B46',
  rackR: '#2C3039',
  rackLine: '#5A606E',
  board: '#FFFFFF',
  boardF: '#CFC8BB',
  pants: '#3B4152',
  shoe: '#24272E',
  dash: '#A8A397',
  ghost: 'rgba(255,255,255,0.45)',
  glow: 0.22,
  halo: 0.14,
  path: '#2F55D4',
  sel: '#2F55D4',
  cards: ['#F1EFEA', '#F1EFEA', '#FFF1CC', '#E3E9FC', '#FBDADA', '#DDF1E4'],
};

export const NIGHT_PALETTE: Readonly<FloorPalette> = {
  floor: '#222735',
  grid: 'rgba(255,255,255,0.03)',
  slabL: '#161A23',
  slabR: '#11141B',
  shadow: 'rgba(0,0,0,0.6)',
  shade: 'rgba(0,0,0,0.35)',
  wallR: '#2A3041',
  wallL: '#242A39',
  cap: '#353C4F',
  capR: '#1A1E28',
  capL: '#1F2430',
  base: '#1D2230',
  frame: '#3C4459',
  sky1: '#09122B',
  sky2: '#1B2B57',
  bld: '#101A33',
  bld2: '#152140',
  lit: '#F2C45A',
  sun: 'rgba(140,170,255,0.05)',
  deskTop: '#3A4153',
  deskL: '#2C3241',
  deskR: '#252A37',
  mon: '#0B0D12',
  monS: '#191C24',
  keyT: '#4A5265',
  keyS: '#353B4A',
  chair: '#12151B',
  chairT: '#1C2029',
  chairR: '#0F1116',
  chairB: '#161A21',
  paper: '#C9CED8',
  paperS: '#9EA4B1',
  mug: '#C9CED8',
  rug: 'rgba(255,255,255,0.025)',
  rug2: 'rgba(255,255,255,0.035)',
  ceoFloor: 'rgba(120,150,230,0.07)',
  glassF: 'rgba(110,150,230,0.10)',
  glassS: 'rgba(140,175,240,0.45)',
  woodT: '#5E4A3A',
  woodL: '#4D3C2F',
  woodR: '#403226',
  woodIn: '#2A2019',
  books: ['#7A6A52', '#56657A', '#6B5864', '#5B6E5E', '#8A5E44'],
  potT: '#3B4152',
  pot: '#333947',
  potR: '#2A2F3B',
  leaf: '#3E7A55',
  leaf2: '#2F6847',
  sofa: '#7A4636',
  sofaT: '#8C5242',
  sofaR: '#663A2D',
  lampPole: '#4A5163',
  lampShade: '#E9D9B5',
  rackT: '#1C1F27',
  rackL: '#15181E',
  rackR: '#101217',
  rackLine: '#262A33',
  board: '#1C2130',
  boardF: '#3C4459',
  pants: '#2A2F3B',
  shoe: '#14161B',
  dash: '#4A5163',
  ghost: 'rgba(255,255,255,0.04)',
  glow: 0.55,
  halo: 0.22,
  path: '#8EA2FF',
  sel: '#8EA2FF',
  cards: ['#2B303D', '#2B303D', '#4A3B12', '#24305E', '#4A2023', '#1B3A28'],
};

export function getFloorPalette(mode: FloorMode): Readonly<FloorPalette> {
  return mode === 'night' ? NIGHT_PALETTE : DAY_PALETTE;
}

/**
 * The plan's own colours (plan P3.11): by day those of the Floor artboard. That has no night, so there
 * they are what Office-Iso has for the same things. Values marked "derived" are in no drawing and need
 * a design review, as in `tokens.css`.
 */
export interface PlanPalette {
  /** Floor and its grid, outer walls, glass with its pane, and the office door with its way. */
  floor: string;
  grid: string;
  wall: string;
  glass: string;
  pane: string;
  door: string;
  /** Zones: your office, the library, the sprint board with its edge, all others, a wing to come. */
  ceo: string;
  library: string;
  board: string;
  boardEdge: string;
  zone: string;
  wing: string;
  wingEdge: string;
  /** Desks and tables with their edge and shadow, monitor and keyboard. */
  desk: string;
  deskEdge: string;
  shadow: string;
  monitor: string;
  /** A screen that is off. */
  off: string;
  key: string;
  keyEdge: string;
  paper: string;
  paperEdge: string;
  ink: string;
  /** Open desks and empty chairs. */
  open: string;
  openEdge: string;
  /** Sofa and lamp, books and plants. */
  soft: string;
  softEdge: string;
  books: readonly string[];
  leaf: string;
  leaf2: string;
  /** Columns of the sprint board: head, cards and their edges. */
  columns: readonly (readonly [head: string, card: string, edge: string])[];
}

const PLAN_DAY: Readonly<PlanPalette> = {
  floor: '#F1EEE7',
  grid: 'rgba(23,24,28,0.045)',
  wall: '#2B2D33',
  glass: '#DCE8F7',
  pane: '#8FAEDC',
  door: '#A8A397',
  ceo: 'rgba(120,96,60,0.07)',
  library: 'rgba(140,100,50,0.08)',
  board: 'rgba(60,90,170,0.07)',
  boardEdge: 'rgba(60,90,170,0.20)',
  zone: 'rgba(23,24,28,0.025)',
  wing: 'rgba(255,255,255,0.35)',
  wingEdge: '#BDB8AC',
  desk: '#FFFFFF',
  deskEdge: '#D2CDC1',
  shadow: 'rgba(23,24,28,0.06)',
  monitor: '#23252B',
  off: '#44474E',
  key: '#ECEAE4',
  keyEdge: '#D9D5CB',
  paper: '#FFFFFF',
  paperEdge: '#CFCABD',
  ink: '#BDB8AC',
  open: 'rgba(255,255,255,0.5)',
  openEdge: '#A8A397',
  soft: '#E2DDD2',
  softEdge: '#D2CCBF',
  books: ['#A9BFAE', '#C9B79A', '#A9B8C9'],
  leaf: '#A9C7B0',
  leaf2: '#8DB497',
  columns: [
    ['#BDB8AC', '#F4F3EF', '#DAD6CC'],
    ['#BDB8AC', '#F4F3EF', '#DAD6CC'],
    ['#E3A008', '#FFF4D6', '#E9C46A'],
    ['#5374DF', '#E9EEFD', '#9AB0F0'],
    ['#D63030', '#FDE4E4', '#E8A0A0'],
    ['#2E9B55', '#E4F4EA', '#9ED3B1'],
  ],
};

const PLAN_NIGHT: Readonly<PlanPalette> = {
  floor: NIGHT_PALETTE.floor,
  grid: NIGHT_PALETTE.grid,
  wall: NIGHT_PALETTE.cap,
  glass: NIGHT_PALETTE.sky2,
  pane: NIGHT_PALETTE.glassS,
  door: NIGHT_PALETTE.dash,
  ceo: NIGHT_PALETTE.ceoFloor,
  library: NIGHT_PALETTE.rug2,
  board: NIGHT_PALETTE.glassF,
  boardEdge: 'rgba(140,175,240,0.20)', // derived
  zone: NIGHT_PALETTE.rug,
  wing: NIGHT_PALETTE.ghost,
  wingEdge: NIGHT_PALETTE.dash,
  desk: NIGHT_PALETTE.deskTop,
  deskEdge: NIGHT_PALETTE.keyT,
  shadow: NIGHT_PALETTE.shade,
  monitor: NIGHT_PALETTE.mon,
  off: '#1E2128',
  key: NIGHT_PALETTE.keyT,
  keyEdge: NIGHT_PALETTE.keyS,
  paper: NIGHT_PALETTE.paper,
  paperEdge: NIGHT_PALETTE.paperS,
  ink: NIGHT_PALETTE.paperS,
  open: NIGHT_PALETTE.ghost,
  openEdge: NIGHT_PALETTE.dash,
  soft: NIGHT_PALETTE.potT,
  softEdge: NIGHT_PALETTE.potR,
  books: ['#5B6E5E', '#7A6A52', '#56657A'],
  leaf: NIGHT_PALETTE.leaf2,
  leaf2: NIGHT_PALETTE.leaf,
  columns: [
    ['#BDB8AC', '#2B303D', '#3C4459'],
    ['#BDB8AC', '#2B303D', '#3C4459'],
    // Their edges are derived: 45 % of the head over the card.
    ['#E3A008', '#4A3B12', '#8F680E'],
    ['#5374DF', '#24305E', '#394F98'],
    ['#D63030', '#4A2023', '#892729'],
    ['#2E9B55', '#1B3A28', '#24663C'],
  ],
};

export function getPlanPalette(mode: FloorMode): Readonly<PlanPalette> {
  return mode === 'night' ? PLAN_NIGHT : PLAN_DAY;
}

export interface StateColor {
  /** The halo, and the dot on the name tag. */
  readonly ring: string;
  /** The monitor at the person's desk. */
  readonly scr: string;
}

/** Office-Iso's `ST`: the same by day and by night, except for a paused screen. */
export const STATE_COLORS: Readonly<Record<VisibleState, StateColor>> = {
  idle: { ring: '#2E9B55', scr: '#3FBF6E' },
  working: { ring: '#E3A008', scr: '#F2B533' },
  waiting: { ring: '#EE6A1F', scr: '#FF8A47' },
  error: { ring: '#D63030', scr: '#F25555' },
  paused: { ring: '#8B9099', scr: '#3A3D45' },
};

const NIGHT_STATE_COLORS: Readonly<Record<VisibleState, StateColor>> = {
  ...STATE_COLORS,
  paused: { ring: '#8B9099', scr: '#1E2128' },
};

export function getStateColors(mode: FloorMode): Readonly<Record<VisibleState, StateColor>> {
  return mode === 'night' ? NIGHT_STATE_COLORS : STATE_COLORS;
}

/** A colour as a PixiJS fill takes it: `{ color: hex, alpha }`. */
export interface ParsedColor {
  /** 0xRRGGBB. */
  hex: number;
  /** 0 … 1. */
  alpha: number;
}

/**
 * Reads `#RGB`, `#RRGGBB` and `rgb()`/`rgba()`. Anything else is a mistake in a constant, so it
 * throws.
 */
export function parseColor(cssColor: string): ParsedColor {
  const css = cssColor.trim();
  const long = /^#([0-9a-f]{6})$/i.exec(css);
  if (long) return { hex: parseInt(long[1], 16), alpha: 1 };
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(css);
  if (short) return { hex: parseInt(short[1] + short[1] + short[2] + short[2] + short[3] + short[3], 16), alpha: 1 };
  const parts = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*(\d*\.?\d+)\s*)?\)$/i.exec(css);
  if (parts) {
    const [r, g, b] = parts.slice(1, 4).map(Number);
    const alpha = parts[4] === undefined ? 1 : Number(parts[4]);
    if (r <= 255 && g <= 255 && b <= 255 && alpha <= 1) return { hex: (r << 16) | (g << 8) | b, alpha };
  }
  throw new Error(`"${cssColor}" is not a colour the floor can draw`);
}

const toCss = (channels: readonly number[]) => `#${channels.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/**
 * The opaque colour that looks like `css` on an opaque `ground`, if `css` is translucent or shown at
 * less than full `opacity`.
 */
export function opaqueOn(css: string, ground: string, opacity = 1): string {
  const { hex, alpha } = parseColor(css);
  const under = parseColor(ground).hex;
  const share = alpha * opacity;
  return toCss([16, 8, 0].map((shift) => ((hex >> shift) & 255) * share + ((under >> shift) & 255) * (1 - share)));
}

/** The colour of somebody's shirt (plan §1.5: "a saturated version of the person's identity tint"). */
export function shirtColour(tint: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(tint.trim());
  if (!m) return '#6F8FE6';
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  let l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  s = Math.min(0.62, s * 1.6 + 0.18);
  l = Math.min(0.62, Math.max(0.3, l * 0.68));
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue = (t: number) => {
    const x = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return toCss([hue(h + 1 / 3), hue(h), hue(h - 1 / 3)].map((v) => v * 255));
}

/** Lighter shoulders and darker arms for a shirt, by the rule the artboard's nine shirts follow. */
export function shirtShades(shirt: string): { hi: string; lo: string } {
  const { hex } = parseColor(shirt);
  const rgb = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
  const lightness = (Math.max(...rgb) + Math.min(...rgb)) / 510;
  // Dark shirts get less light, or navy would turn grey.
  const light = Math.min(0.21, 0.4 * lightness);
  return { hi: toCss(rgb.map((v) => v + (255 - v) * light)), lo: toCss(rgb.map((v) => v * 0.85)) };
}

export type HairStyle = 'long' | 'short' | 'bun';

export interface AvatarAppearance {
  skin: string;
  hair: string;
  style: HairStyle;
}

const SKIN = ['#F2C9A9', '#C48A62', '#F4CFB4', '#E7B98F', '#DFAB84', '#9A6443', '#F0C5A3', '#7A4B2E', '#D8A17C'];
const HAIR = ['#6B4226', '#1E1916', '#C9A36A', '#8A5A2B', '#17171B', '#121214', '#2B2118', '#191313', '#3A281C'];
const STYLES: readonly HairStyle[] = ['long', 'short', 'bun'];

/**
 * The sprite catalogue (plan P3.4): what the role templates call these ids. An agent only has the id
 * (`avatar_config.sprite_id`).
 */
const SPRITES: ReadonlyMap<string, AvatarAppearance> = new Map([
  ['char_bun_03', { skin: '#F4CFB4', hair: '#C9A36A', style: 'bun' }],
  ['char_glasses_04', { skin: '#7A4B2E', hair: '#191313', style: 'bun' }],
  ['char_long_01', { skin: '#F2C9A9', hair: '#6B4226', style: 'long' }],
  ['char_long_06', { skin: '#F0C5A3', hair: '#2B2118', style: 'long' }],
  ['char_long_08', { skin: '#E9B894', hair: '#4A2E1C', style: 'long' }],
  ['char_short_00', { skin: '#D8A17C', hair: '#3A281C', style: 'short' }],
  ['char_short_02', { skin: '#C48A62', hair: '#1E1916', style: 'short' }],
  ['char_short_04', { skin: '#DFAB84', hair: '#17171B', style: 'short' }],
  ['char_short_05', { skin: '#9A6443', hair: '#121214', style: 'short' }],
  ['char_short_07', { skin: '#E7B98F', hair: '#8A5A2B', style: 'short' }],
  ['char_short_09', { skin: '#C9946B', hair: '#2A1D14', style: 'short' }],
]);

/** Skin and hair of somebody: those of their sprite, or their own if the catalogue has none like it. */
export const spriteAppearance = (name: string, spriteId: string): AvatarAppearance => SPRITES.get(spriteId) ?? avatarAppearance(name, spriteId);

/**
 * Skin and hair from who the person is, not from their generated id: Kai looks the same in every
 * office.
 */
export function avatarAppearance(name: string, spriteId: string): AvatarAppearance {
  const key = `${name}|${spriteId}`;
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
  const seed = Math.abs(hash);
  return { skin: SKIN[seed % SKIN.length], hair: HAIR[(seed >>> 3) % HAIR.length], style: STYLES[(seed >>> 5) % STYLES.length] };
}
