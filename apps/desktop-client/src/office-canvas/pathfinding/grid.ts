// The floor as walkers see it (plan P3.7, ADR-0009): the tiles the daemon calls walkable, minus what
// its half-tile rule cannot see, the thin glass around the CEO's office. Tiles are numbered column by
// column, so a new wing only adds numbers at the end and everything already reserved stays valid.

import type { FloorLayout, FloorPoint, Furniture } from '../../protocol';

/** The room a person takes on the floor: a radius in tiles (the shade under Office-Iso's figures). */
const BODY = 0.3;
/** The daemon's rule: whatever overlaps a tile by no more than this does not cover it. */
const COVERS = 0.15 + 1e-9;

export interface WalkGrid {
  readonly w: number;
  readonly h: number;
  /** 1 where somebody can walk, by tile number (`x * h + y`). */
  readonly open: Uint8Array;
  /** The tiles one step away from each tile, open or not, in the order of their numbers. */
  readonly next: readonly (readonly number[])[];
  readonly glass: readonly Furniture[];
}

/** Somebody's own place: their seat, the Scrum Master's spot at the board or the CEO's chair. */
export interface Dock {
  readonly x: number;
  readonly y: number;
  /** The tiles they take up. Nobody else walks there while they are in the office, home or away. */
  readonly tiles: readonly number[];
}

const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0);

/** Whether the straight line between two points runs into glass. */
function glassBetween(glass: readonly Furniture[], a: FloorPoint, b: FloorPoint): boolean {
  return glass.some((g) => {
    // The share of the line, 0 … 1, that lies within the pane along x and along y.
    let from = 0;
    let to = 1;
    for (const [start, way, lo, hi] of [
      [a.x, b.x - a.x, g.x, g.x + g.w],
      [a.y, b.y - a.y, g.y, g.y + g.h],
    ]) {
      if (way === 0 && (start < lo || start > hi)) return false;
      if (way === 0) continue;
      const [t0, t1] = [(lo - start) / way, (hi - start) / way];
      from = Math.max(from, Math.min(t0, t1));
      to = Math.min(to, Math.max(t0, t1));
    }
    return from <= to;
  });
}

/** Whether the open segment between `a` and `b` enters the strict interior of tile `(tx, ty)`. */
function segmentEntersTile(a: FloorPoint, b: FloorPoint, tx: number, ty: number): boolean {
  let from = 0;
  let to = 1;
  for (const [start, way, lo, hi] of [
    [a.x, b.x - a.x, tx, tx + 1],
    [a.y, b.y - a.y, ty, ty + 1],
  ]) {
    if (way === 0) {
      if (start <= lo + 1e-9 || start >= hi - 1e-9) return false;
      continue;
    }
    const [t0, t1] = [(lo - start) / way, (hi - start) / way];
    from = Math.max(from, Math.min(t0, t1));
    to = Math.min(to, Math.max(t0, t1));
  }
  return from < to - 1e-9;
}

/** Whether the straight line from `a` to `b` enters any closed tile outside `allowed`. */
function blockedBetween(grid: WalkGrid, a: FloorPoint, b: FloorPoint, open: Uint8Array, allowed: ReadonlySet<number>): boolean {
  const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x)));
  const x1 = Math.min(grid.w - 1, Math.floor(Math.max(a.x, b.x)));
  const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y)));
  const y1 = Math.min(grid.h - 1, Math.floor(Math.max(a.y, b.y)));
  for (let tx = x0; tx <= x1; tx++) {
    for (let ty = y0; ty <= y1; ty++) {
      const tile = tx * grid.h + ty;
      if (open[tile] === 1 || allowed.has(tile)) continue;
      if (segmentEntersTile(a, b, tx, ty)) return true;
    }
  }
  return false;
}

export function walkGrid(layout: Pick<FloorLayout, 'tiles_w' | 'tiles_h' | 'walkable' | 'furniture'>): WalkGrid {
  const { tiles_w: w, tiles_h: h, walkable, furniture } = layout;
  const glass = furniture.filter((f) => f.kind === 'GLASS_WALL');
  if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) {
    return { w: 0, h: 0, open: new Uint8Array(0), next: [], glass };
  }
  const open = new Uint8Array(w * h);
  const next: number[][] = Array.from(open, () => []);
  const link = (a: number, b: number) => {
    if (glassBetween(glass, tileCentre({ h }, a), tileCentre({ h }, b))) return;
    next[a].push(b);
    next[b].push(a);
  };
  for (let tile = 0; tile < w * h; tile++) {
    const { x, y } = tileCentre({ h }, tile);
    const near = glass.some((g) => Math.hypot(Math.max(g.x - x, 0, x - g.x - g.w), Math.max(g.y - y, 0, y - g.y - g.h)) < BODY);
    open[tile] = walkable[Math.floor(y) * w + Math.floor(x)] && !near ? 1 : 0;
    // South before east: that way every list is in order.
    if (y < h - 1) link(tile, tile + 1);
    if (x < w - 1) link(tile, tile + h);
  }
  return { w, h, open, next, glass };
}

export function tileCentre({ h }: Pick<WalkGrid, 'h'>, tile: number): FloorPoint {
  return { x: Math.floor(tile / h) + 0.5, y: (tile % h) + 0.5 };
}

/** The place of somebody who sits or stands at a point: the unit square around them. */
export function dockAt(grid: WalkGrid, at: FloorPoint): Dock {
  const covered: number[] = [];
  for (let x = Math.max(0, Math.floor(at.x - 0.5)); x < Math.min(grid.w, at.x + 0.5); x++) {
    for (let y = Math.max(0, Math.floor(at.y - 0.5)); y < Math.min(grid.h, at.y + 0.5); y++) {
      if (overlap(at.x - 0.5, at.x + 0.5, x, x + 1) > COVERS && overlap(at.y - 0.5, at.y + 0.5, y, y + 1) > COVERS) covered.push(x * grid.h + y);
    }
  }
  const walkable = covered.filter((t) => grid.open[t]);
  // Somebody the daemon put on blocked tiles can still leave them.
  return { x: at.x, y: at.y, tiles: walkable.length ? walkable : covered };
}

/** Where one can stand beside a place: the open tiles one step from it, with no glass or obstacle in between. */
export function beside(grid: WalkGrid, dock: Dock, open: Uint8Array): number[] {
  const found = new Set<number>();
  for (const tile of dock.tiles) for (const n of grid.next[tile]) if (open[n]) found.add(n);
  const allowed = new Set(dock.tiles);
  return [...found]
    .filter((n) => {
      const centre = tileCentre(grid, n);
      return !glassBetween(grid.glass, dock, centre) && !blockedBetween(grid, dock, centre, open, allowed);
    })
    .sort((a, b) => a - b);
}
