// The isometric projection of the office floor (plan P3.2, ADR-0007): Office-Iso's `P(x, y, z)`, its
// inverse for picking, what the floor covers, and the outlines hit tests run against. One logical
// tile is a 72 × 36 px diamond. Pure maths: no DOM, no PixiJS.

/** World position of tile corner (0, 0) in Office-Iso's 1200 × 760 reference frame. */
export const OX = 510;
export const OY = 168;
/** Half a tile's diamond: one tile along x moves this far right and this far down. */
export const TW = 36;
export const TH = 18;
/** Wall height and slab thickness, in world px. */
export const WALL = 150;
export const SLAB = 16;
/** The base room (ADR-0008). A smaller layout is still drawn in a room of this size. */
export const ROOM_W = 18;
export const ROOM_H = 13;

export type Pt = [number, number];

/** A closed polygon in world px; its last corner joins its first. */
export type Outline = readonly Pt[];

/** A rectangle in world px. */
export interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Tile coordinates and a height in px to world px (Office-Iso `P`). */
export function project(x: number, y: number, z = 0): Pt {
  return [OX + (x - y) * TW, OY + (x + y) * TH - z];
}

/** The tile coordinates of a world point that lies at height `z`. */
export function unproject(wx: number, wy: number, z = 0): Pt {
  const across = (wx - OX) / TW;
  const down = (wy - OY + z) / TH;
  return [(across + down) / 2, (down - across) / 2];
}

/**
 * The point of the floor that lies at world (0, 0). What is drawn there is put at any other point
 * by moving it to `project(x, y)`.
 */
export const ORIGIN = unproject(0, 0);

/** From tiles to a picture of them and back, as one way to look at the floor has it. */
export interface Projection {
  /** What the base room takes up. It has the same size at zoom 1 in every office. */
  readonly room: Bounds;
  project(x: number, y: number): Pt;
  unproject(wx: number, wy: number): Pt;
}

/** Everything the floor draws: walls and wall cap at the top, slab and shadow at the bottom. */
export function floorBounds(tilesW: number, tilesH: number, wallHeight = WALL): Bounds {
  const w = Math.max(tilesW, ROOM_W);
  const h = Math.max(tilesH, ROOM_H);
  const left = project(0, h)[0] - 30;
  const right = project(w, 0)[0] + 30;
  const top = project(0, 0, wallHeight + 14)[1] - 18;
  const bottom = project(w, h)[1] + SLAB + 30;
  return { x: left, y: top, w: right - left, h: bottom - top };
}

export const ISOMETRIC: Projection = { room: floorBounds(ROOM_W, ROOM_H), project, unproject };

/**
 * Painter's key of something that stands centred on (cx, cy): Office-Iso's `k`. Greater keys are
 * nearer to the viewer, so they are drawn later and hit first.
 */
export function depthKey(cx: number, cy: number): number {
  return cx + cy;
}

/** The outline of `w` × `d` tiles at height `z`. */
export function rectOutline(x: number, y: number, w: number, d: number, z = 0): Pt[] {
  return [project(x, y, z), project(x + w, y, z), project(x + w, y + d, z), project(x, y + d, z)];
}

/** The silhouette of an iso box of height `h` that stands on height `z`. */
export function boxOutline(x: number, y: number, w: number, d: number, h: number, z = 0): Pt[] {
  return [
    project(x, y + d, z),
    project(x + w, y + d, z),
    project(x + w, y, z),
    project(x + w, y, z + h),
    project(x, y, z + h),
    project(x, y + d, z + h),
  ];
}

/**
 * How far a convex outline reaches across a band: its least and greatest y between two values of x
 * (`along` 0), or its least and greatest x between two of y (`along` 1). Beside the outline there is
 * nothing to reach, and the least is greater than the greatest.
 */
export function reach(outline: Outline, along: 0 | 1, from: number, to: number): Pt {
  const across = 1 - along;
  let least = Infinity;
  let greatest = -Infinity;
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length];
    if (Math.max(a[along], b[along]) < from || Math.min(a[along], b[along]) > to) return;
    const length = b[along] - a[along];
    // The part of this edge inside the band. An edge that runs across it is inside from end to end.
    const ends = length === 0 ? [0, 1] : [from, to].map((v) => Math.min(1, Math.max(0, (v - a[along]) / length)));
    for (const t of ends) {
      const v = a[across] + (b[across] - a[across]) * t;
      least = Math.min(least, v);
      greatest = Math.max(greatest, v);
    }
  });
  return [least, greatest];
}

/**
 * Whether a point lies inside an outline. A point on an edge two outlines share is inside exactly
 * one of them, so neighbouring tiles never both answer and never leave a gap.
 */
export function contains(outline: Outline, px: number, py: number): boolean {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    // Always from the upper end to the lower one: both owners of an edge then compute the same bits.
    const down = outline[j][1] < outline[i][1];
    const a = down ? outline[j] : outline[i];
    const b = down ? outline[i] : outline[j];
    if (py >= a[1] && py < b[1] && px - a[0] < ((b[0] - a[0]) * (py - a[1])) / (b[1] - a[1])) inside = !inside;
  }
  return inside;
}
