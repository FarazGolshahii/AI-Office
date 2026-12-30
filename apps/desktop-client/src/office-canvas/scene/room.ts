// What the room looks like (plan P3.3): Office-Iso's walls, windows, board, racks, glass office,
// library and lounge, drawn with its numbers and standing where the office's own floor plan puts
// them. Every function here returns pictures for the bake; nothing is drawn per frame.

import type { Graphics, Sprite } from 'pixi.js';
import type { FloorLayout, Furniture, FurnitureKind } from '../../protocol';
import { getFloorPalette, opaqueOn, type FloorMode, type FloorPalette } from '../palette';
import { boxOutline, project, rectOutline, ROOM_H, ROOM_W, SLAB, WALL, type Pt } from '../projection';
import type { Picture } from './bake';
import { BOARD_Z, columnSpan } from './boardWall';
import { chairBack, chairSeat, deskGear, deskGlow, deskLines, deskScreen, deskTable, SEAT } from './desks';
import { blur, ellipse, gradient, softSprite, type SoftShape } from './glows';
import { drawing, fill, isoBox, isoDisc, lines, outlined, oval, pill, wallAlongX, wallAlongY } from './isoBox';
import { RACK } from './racks';

type Palette = Readonly<FloorPalette>;

/** The tiles something stands on. */
export interface Footprint {
  x: number;
  y: number;
  w: number;
  d: number;
}

export interface ScenePicture extends Picture {
  /**
   * What it stands on, from left to right on the screen. A picture with several footprints is cut
   * between them, so that people can walk behind one piece and in front of the next. The room has
   * none: it is behind everything.
   */
  readonly stands: readonly Footprint[];
}

const HEADS = ['#BDB8AC', '#8A867B', '#E3A008', '#5374DF', '#D63030', '#2E9B55'];
/** Buildings in a window: from and to in tiles, and how high. */
const SKYLINE = [
  [0.05, 0.62, 98],
  [0.66, 1.18, 120],
  [1.22, 1.86, 86],
  [1.9, 2.55, 108],
];
/** Leaves of a plant: how far from the top of its pot, half axes and colour. */
const LEAVES: readonly (readonly [number, number, number, number, 'leaf' | 'leaf2'])[] = [
  [0, -26, 12, 17, 'leaf2'],
  [-11, -16, 10, 12, 'leaf'],
  [11, -17, 10, 12, 'leaf2'],
  [-5, -37, 9, 13, 'leaf'],
  [7, -34, 9, 12, 'leaf'],
  [0, -8, 11, 8, 'leaf2'],
];
const YOUR_SCREEN = '#5F7CF0';
const GLASS_H = 118;

/** Convex hull via Andrew's monotone chain, so room sunlight patches stay strictly inside `outline`. */
function convexHull(points: readonly Pt[]): Pt[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Pt[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Pt[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/** The room is never smaller than the base room. */
const roomSize = (layout: FloorLayout) => ({ w: Math.max(layout.tiles_w, ROOM_W), h: Math.max(layout.tiles_h, ROOM_H) });
const middle = (f: Furniture): Pt => [f.x + f.w / 2, f.y + f.h / 2];

/** One part of a picture: a drawing of its own. */
const part = (draw: (g: Graphics) => void) => () => {
  const g = drawing();
  draw(g);
  return g;
};

function roomPicture(layout: FloorLayout, C: Palette, night: boolean): ScenePicture {
  const { w, h } = roomSize(layout);
  const of = (kind: FurnitureKind) => layout.furniture.filter((f) => f.kind === kind);
  const windows = of('WINDOW');

  const ground = (g: Graphics) => {
    fill(g, [wallAlongX(-0.3, h, w + 0.3, -SLAB, 0)], C.slabL);
    fill(g, [wallAlongY(w, -0.3, h + 0.3, -SLAB, 0)], C.slabR);
    fill(g, [rectOutline(0, 0, w, h)], C.floor);
    const grid: [Pt, Pt][] = [];
    for (let x = 1; x < w; x++) grid.push([project(x, 0), project(x, h)]);
    for (let y = 1; y < h; y++) grid.push([project(0, y), project(w, y)]);
    // Opaque: where two translucent lines cross, the crossing would show.
    lines(g, grid, opaqueOn(C.grid, C.floor), 1);
    for (const { x, w: width } of windows) {
      fill(g, [[project(x + 0.3, 0.15), project(x + width + 0.3, 0.15), project(x + width + 1.5, 2.7), project(x + 1.5, 2.7)]], C.sun);
    }
    for (const zone of layout.zones) if (zone.kind === 'CEO_OFFICE') fill(g, [rectOutline(zone.x, zone.y, zone.w, zone.h)], C.ceoFloor);
    for (const table of of('ROUND_TABLE')) isoDisc(g, ...middle(table), 1.35, C.rug2);
  };

  const walls = (g: Graphics) => {
    fill(g, [wallAlongX(0, 0, w, 0, WALL)], C.wallR);
    fill(g, [wallAlongY(0, 0, h, 0, WALL)], C.wallL);
    fill(g, [wallAlongX(0, 0, w, 0, 7)], C.base);
    fill(g, [wallAlongY(0, 0, h, 0, 7)], C.base);
    fill(g, [[project(-0.3, -0.3, WALL), project(w, -0.3, WALL), project(w, 0, WALL), project(0, 0, WALL), project(0, h, WALL), project(-0.3, h, WALL)]], C.cap);
    fill(g, [wallAlongY(w, -0.3, 0.3, 0, WALL)], C.capR);
    fill(g, [wallAlongX(-0.3, h, 0.3, 0, WALL)], C.capL);
  };

  const view = ({ x, w: width }: Furniture) => (g: Graphics) => {
    fill(g, [wallAlongX(x - 0.08, 0, width + 0.16, 44, 136)], C.frame);
    const sky = gradient(C.sky1, C.sky2);
    g.once('destroyed', () => sky.destroy(true));
    g.poly(wallAlongX(x, 0, width, 48, 132).flat()).fill({ texture: sky, textureSpace: 'local' });
    const lit: Pt[][] = [];
    SKYLINE.forEach(([from, to, top], i) => {
      const a = x + from;
      const b = Math.min(x + width - 0.02, x + to);
      fill(g, [wallAlongX(a, 0, b - a, 48, top)], i % 2 ? C.bld2 : C.bld);
      for (let k = 0; a + 0.1 + k * 0.15 < b - 0.06; k++) {
        for (let m = 0; 56 + m * 10 < top - 8; m++) if ((k * 7 + m * 3 + i) % 4 === 0) lit.push(wallAlongX(a + 0.1 + k * 0.15, 0, 0.06, 56 + m * 10, 60 + m * 10));
      }
    });
    if (night) fill(g, lit, C.lit, 0.85);
    const mid = x + width / 2;
    lines(g, [[project(mid, 0, 48), project(mid, 0, 132)]], C.frame, 3);
    fill(g, [rectOutline(x - 0.12, 0, width + 0.24, 0.14, 44)], C.cap);
  };

  const board = (f: Furniture) => (g: Graphics) => {
    const [z0, z1] = BOARD_Z;
    fill(g, [wallAlongY(f.x + 0.02, f.y - 0.07, f.h + 0.14, z0 - 4, z1 + 4)], C.boardF);
    fill(g, [wallAlongY(f.x + 0.03, f.y, f.h, z0, z1)], C.board);
    HEADS.forEach((css, i) => {
      const [from, to] = columnSpan(f, i);
      fill(g, [wallAlongY(f.x + 0.04, from, to - from, z1 - 11, z1 - 7)], css);
    });
    isoBox(g, { x: f.x, y: f.y + 0.5, w: 0.14, d: f.h - 1, h: 2, z: z0 - 7 }, C.cap, C.capL, C.capR);
  };

  // The slab lies below the walls; extend the hull with each window's sunlight patch corners (sub-pixel pad for half-open `contains`).
  const hullPoints: Pt[] = [...boxOutline(-0.3, -0.3, w + 0.3, h + 0.3, SLAB + WALL, -SLAB)];
  for (const { x, w: width } of windows) {
    for (const [px, py] of [project(x + 0.3, 0.15), project(x + width + 0.3, 0.15), project(x + width + 1.5, 2.7), project(x + 1.5, 2.7)]) {
      hullPoints.push([px, py], [px + 0.01, py + 0.01]);
    }
  }
  const outline = convexHull(hullPoints);
  return { id: 'room', stands: [], outline, parts: [part(ground), part(walls), ...windows.map((f) => part(view(f))), ...of('SPRINT_BOARD').map((f) => part(board(f)))] };
}

/** What stands in the room, kind by kind. Desks and chairs are not in here: they belong to people. */
const FURNITURE: Partial<Record<FurnitureKind, (f: Furniture, C: Palette, night: boolean) => ScenePicture[]>> = {
  RACK: (f, C) => {
    const { w, d, h } = RACK;
    const [x, y] = [f.x, f.y + RACK.dy];
    const draw = (g: Graphics) => {
      isoBox(g, { x, y, w, d, h }, C.rackT, C.rackL, C.rackR);
      const vents = [0, 1, 2, 3].map((m): [Pt, Pt] => [project(x + w + 0.005, y + 0.11, 70 + m * 5), project(x + w + 0.005, y + 0.61, 70 + m * 5)]);
      lines(g, vents, C.rackLine, 1);
    };
    return [{ id: f.id, stands: [{ x, y, w, d }], parts: [part(draw)] }];
  },

  SHELF: (f, C) => {
    const { x, y } = f;
    const [w, d] = [0.55, 1.9];
    const rows = [10, 46, 82];
    const draw = (g: Graphics) => {
      isoBox(g, { x, y, w, d, h: 112 }, C.woodT, C.woodL, C.woodIn);
      fill(g, rows.map((z) => wallAlongY(x + w, y, d, z - 3, z)), C.woodR);
      C.books.forEach((css, colour) => {
        const books = rows.flatMap((z, row) =>
          Array.from({ length: 12 }, (_, i) => i)
            .filter((i) => (i + row * 2) % C.books.length === colour)
            .map((i) => wallAlongY(x + w + 0.001, y + 0.08 + i * 0.145, 0.11, z, z + 20 + ((i * 7 + row * 3) % 4) * 2)),
        );
        fill(g, books, css);
      });
    };
    return [{ id: f.id, stands: [{ x, y, w, d }], parts: [part(draw)] }];
  },

  ROUND_TABLE: (f, C) => {
    const [x, y] = middle(f);
    const r = 0.62;
    const draw = (g: Graphics) => {
      const [px, py] = project(x, y);
      isoDisc(g, x, y, 0.32, C.shade);
      pill(g, px - 2.5, py - 26, 5, 26, 1.5, C.woodR);
      isoDisc(g, x, y, r, C.woodR, 24);
      isoDisc(g, x, y, r, C.woodT, 27);
    };
    return [{ id: f.id, stands: [{ x: x - r, y: y - r, w: 2 * r, d: 2 * r }], parts: [part(draw)] }];
  },

  SOFA: (f, C) => {
    const { x, y, w, h: d } = f;
    const draw = (g: Graphics) => {
      isoBox(g, { x, y, w, d: d - 0.02, h: 13 }, C.sofaT, C.sofa, C.sofaR);
      isoBox(g, { x, y: y + d - 0.14, w, d: 0.14, h: 32 }, C.sofaT, C.sofa, C.sofaR);
    };
    return [{ id: f.id, stands: [{ x, y, w, d }], parts: [part(draw)] }];
  },

  LAMP: (f, C, night) => {
    const [x, y] = middle(f);
    const [px, py] = project(x, y);
    const draw = (g: Graphics) => {
      isoDisc(g, x, y, 0.18, C.shade);
      pill(g, px - 1.2, py - 92, 2.4, 92, 1, C.lampPole);
      fill(g, [[[px - 12, py - 88], [px + 12, py - 88], [px + 8, py - 104], [px - 8, py - 104]]], C.lampShade);
    };
    const light = () => softSprite(blur(ellipse([px, py - 70], [34, 26]), 9), C.lit, 0.22);
    return [{ id: f.id, stands: [{ x: f.x, y: f.y, w: f.w, d: f.h }], parts: night ? [part(draw), light] : [part(draw)] }];
  },

  PLANT: (f, C) => {
    const [x, y] = middle(f);
    const draw = (g: Graphics) => {
      isoBox(g, { x: x - 0.22, y: y - 0.22, w: 0.44, d: 0.44, h: 20 }, C.potT, C.pot, C.potR);
      const [px, py] = project(x, y, 20);
      for (const [dx, dy, rx, ry, leaf] of LEAVES) oval(g, [px + dx, py + dy], [rx, ry], C[leaf]);
    };
    return [{ id: f.id, stands: [{ x: f.x, y: f.y, w: f.w, d: f.h }], parts: [part(draw)] }];
  },

  CEO_DESK: (f, C) => {
    const { x, y } = f;
    const [sx, sy] = [x + SEAT.x, y + SEAT.y];
    const gear = (g: Graphics) => {
      deskGear(g, x, y, C);
      deskScreen(g, x, y, YOUR_SCREEN);
      deskLines(g, x, y);
    };
    const chair = (g: Graphics) => {
      chairSeat(g, sx, sy, C);
      chairBack(g, sx, sy, C);
    };
    return [
      { id: f.id, stands: [{ x, y, w: 2, d: 1 }], parts: [part((g) => deskTable(g, x, y, C)), () => softSprite(blur(ellipse(...deskGlow(x, y)), 9), YOUR_SCREEN, C.glow), part(gear)] },
      { id: `${f.id}-chair`, stands: [{ x: sx - 0.28, y: sy - 0.28, w: 0.56, d: 0.56 }], parts: [part(chair)] },
    ];
  },

  GLASS_WALL: (f, C) => {
    const alongX = f.w >= f.h;
    // A pane has no depth: it stands on the side of its footprint that faces the room.
    const [x, y, length] = alongX ? [f.x, f.y + f.h, f.w] : [f.x, f.y, f.h];
    const draw = (g: Graphics) => {
      const pane = alongX ? wallAlongX(x, y, length, 0, GLASS_H) : wallAlongY(x, y, length, 0, GLASS_H);
      fill(g, [pane], C.glassF);
      outlined(g, pane, C.glassS, 1.4);
      if (alongX) lines(g, [[project(x, y, 62), project(x + length, y, 62)]], C.glassS, 1, 0.5);
    };
    const stands = Array.from({ length: Math.ceil(length) }, (_, i): Footprint => {
      const size = Math.min(1, length - i);
      return alongX ? { x: x + i, y, w: size, d: 0 } : { x, y: y + i, w: 0, d: size };
    });
    // Along y, the far end is the right one.
    return [{ id: f.id, stands: alongX ? stands : stands.reverse(), parts: [part(draw)] }];
  },
};

/** Everything that is baked for a floor plan: the room first, then what stands in it. */
export function scenePictures(layout: FloorLayout, mode: FloorMode): ScenePicture[] {
  const C = getFloorPalette(mode);
  const night = mode === 'night';
  const furniture = layout.furniture.flatMap((f) => FURNITURE[f.kind]?.(f, C, night) ?? []);
  return [roomPicture(layout, C, night), ...furniture.map((p) => ({ ...p, cuts: p.stands.slice(1).map((at) => project(at.x, at.y + at.d)[0]) }))];
}

/** Floor plans with the same key look the same. Desks and chairs are not in it: a hire builds nothing. */
export function roomKey(layout: FloorLayout, mode: FloorMode): string {
  const { w, h } = roomSize(layout);
  const byOrder = (a: { id: string; x: number; y: number }, b: { id: string; x: number; y: number }) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : a.x - b.x || a.y - b.y;
  const furniture = layout.furniture
    .filter((f) => f.kind in FURNITURE || f.kind === 'WINDOW' || f.kind === 'SPRINT_BOARD')
    .sort(byOrder);
  const zones = layout.zones.filter((z) => z.kind === 'CEO_OFFICE').sort(byOrder);
  return JSON.stringify([mode, w, h, ...[...furniture, ...zones].map((f) => [f.id, f.kind, f.x, f.y, f.w, f.h])]);
}

/** Cache key for the blurred slab shadow shape (depends only on room dimensions). */
export function slabShadowKey(layout: FloorLayout): string {
  const { w, h } = roomSize(layout);
  return `${w}x${h}`;
}

/** Pre-blurred slab shadow coverage mask for a room of this size. */
export function slabShadowShape(layout: FloorLayout): SoftShape {
  const { w, h } = roomSize(layout);
  return blur(rectOutline(0.3, 0.8, w + 0.2, h - 0.2, -34), 16);
}

/** The shadow the slab throws on the ground. */
export function slabShadow(layout: FloorLayout, mode: FloorMode, shape?: SoftShape): Sprite {
  return softSprite(shape ?? slabShadowShape(layout), getFloorPalette(mode).shadow);
}

