// @vitest-environment node
// The walkable floor (plan P3.7): the daemon's mask, the glass it cannot express and people's places.

import { describe, expect, it } from 'vitest';
import { floorLayout } from '../fixtures';
import { beside, dockAt, tileCentre, walkGrid, type WalkGrid } from './grid';
import { drawn, glass } from './testing';

const at = (grid: WalkGrid, tile: number): [number, number] => [Math.floor(tile / grid.h), tile % grid.h];
const tilesOf = (grid: WalkGrid, tiles: readonly number[]) => tiles.map((t) => at(grid, t));

/** Every tile that can be reached from (x, y) without crossing a closed one. */
function flood(grid: WalkGrid, x: number, y: number, open = grid.open): Set<number> {
  const seen = new Set([x * grid.h + y]);
  for (const t of seen) for (const n of grid.next[t]) if (open[n]) seen.add(n);
  return seen;
}

describe('walkGrid', () => {
  it('opens what the daemon opens, except the tiles its glass runs through', () => {
    const layout = floorLayout(8);
    const grid = walkGrid(layout);
    const closed: [number, number][] = [];
    for (let x = 0; x < grid.w; x++) {
      for (let y = 0; y < grid.h; y++) {
        const daemon = layout.walkable[y * grid.w + x] === 1;
        const here = grid.open[x * grid.h + y] === 1;
        if (here !== daemon) closed.push([x, y]);
        expect(here && !daemon).toBe(false);
      }
    }
    expect(closed).toEqual([
      [14, 3],
      [15, 3],
      [16, 3],
      [17, 3],
    ]);
  });

  it('leaves the glass office one door, tile (13, 3)', () => {
    const grid = walkGrid(floorLayout(8));
    const inside = 15 * grid.h + 2;
    expect(flood(grid, 1, 7)).toContain(inside);
    const shut = grid.open.slice();
    shut[13 * grid.h + 3] = 0;
    expect(flood(grid, 1, 7, shut)).not.toContain(inside);
  });

  it('cuts off steps that cross a pane, both ways', () => {
    const grid = walkGrid(drawn(['....', '....', '....'], [glass(2, 0, 0.1, 2), glass(0, 2, 1, 0.1)]).layout);
    const step = (x: number, y: number, x2: number, y2: number) => grid.next[x * grid.h + y].includes(x2 * grid.h + y2);
    expect([step(1, 0, 2, 0), step(2, 0, 1, 0), step(1, 1, 2, 1)]).toEqual([false, false, false]);
    expect([step(1, 2, 2, 2), step(2, 2, 1, 2)]).toEqual([true, true]);
    expect([step(0, 1, 0, 2), step(0, 2, 0, 1), step(1, 1, 1, 2)]).toEqual([false, false, true]);
  });

  it('gives a tile no more neighbours than the room has', () => {
    const grid = walkGrid(drawn(['...', '...']).layout);
    expect(tilesOf(grid, grid.next[0])).toEqual([
      [0, 1],
      [1, 0],
    ]);
    expect(tilesOf(grid, grid.next[5])).toEqual([
      [1, 1],
      [2, 0],
    ]);
    expect(tilesOf(grid, grid.next[2])).toEqual([
      [0, 0],
      [1, 1],
      [2, 0],
    ]);
  });

  it('numbers tiles so that a new wing changes none of the old numbers', () => {
    const base = walkGrid(floorLayout(8));
    for (const staff of [9, 17, 25]) {
      const grown = walkGrid(floorLayout(staff));
      expect(grown.w).toBeGreaterThan(base.w);
      expect(grown.open.slice(0, base.open.length)).toEqual(base.open);
      expect(tileCentre(grown, 100)).toEqual(tileCentre(base, 100));
    }
  });

  it('treats a mask that is too short as closed floor', () => {
    const grid = walkGrid({ ...floorLayout(0), tiles_w: 4, tiles_h: 3, walkable: [1, 1], furniture: [] });
    expect(Array.from(grid.open)).toEqual([1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('returns an empty grid for zero, negative or non-integer dimensions', () => {
    for (const [tiles_w, tiles_h] of [
      [0, 0],
      [0, 5],
      [5, 0],
      [-3, 4],
      [4, -2],
      [2.5, 3],
      [NaN, 3],
    ]) {
      const g = walkGrid({ ...floorLayout(0), tiles_w, tiles_h, walkable: [], furniture: [] });
      expect([g.w, g.h, g.open.length, g.next.length]).toEqual([0, 0, 0, 0]);
      expect(dockAt(g, { x: 0.5, y: 0.5 }).tiles).toEqual([]);
    }
  });
});

describe('places', () => {
  const layout = floorLayout(9);
  const grid = walkGrid(layout);
  const seat = (id: string) => layout.desk_slots.find((s) => s.id === id)?.seat ?? { x: 0, y: 0 };

  it('take the open tiles under a person', () => {
    expect(tilesOf(grid, dockAt(grid, seat('A1')).tiles)).toEqual([
      [3, 6],
      [4, 6],
    ]);
    // Row B sits half over the desk's own tiles, which are closed already.
    expect(tilesOf(grid, dockAt(grid, seat('B1')).tiles)).toEqual([
      [3, 10],
      [4, 10],
    ]);
    // Wing desks are not aligned with the tiles.
    expect(tilesOf(grid, dockAt(grid, seat('E1')).tiles)).toEqual([
      [15, 6],
      [16, 6],
    ]);
    expect(tilesOf(grid, dockAt(grid, layout.board_station).tiles)).toEqual([
      [1, 3],
      [1, 4],
    ]);
    expect(tilesOf(grid, dockAt(grid, layout.ceo_desk).tiles)).toEqual([[15, 2]]);
  });

  it('do not overlap in any office', () => {
    for (const staff of [8, 16, 24, 40]) {
      const l = floorLayout(staff);
      const g = walkGrid(l);
      const taken = [...l.desk_slots.map((s) => s.seat), l.board_station, l.ceo_desk].flatMap((p) => dockAt(g, p).tiles);
      expect(new Set(taken).size).toBe(taken.length);
    }
  });

  it('have open tiles beside them, never the ones they take', () => {
    const dock = dockAt(grid, seat('A1'));
    const open = grid.open.slice();
    for (const t of dock.tiles) open[t] = 0;
    expect(tilesOf(grid, beside(grid, dock, open))).toEqual([
      [2, 6],
      [3, 7],
      [4, 7],
      [5, 6],
    ]);
  });

  it('let somebody leave tiles that are blocked under them', () => {
    const { layout: walled } = drawn(['...', '.#.', '...']);
    const g = walkGrid(walled);
    const dock = dockAt(g, { x: 1.5, y: 1.5 });
    expect(tilesOf(g, dock.tiles)).toEqual([[1, 1]]);
    expect(beside(g, dock, g.open)).toHaveLength(4);
  });

  it('have nothing beside them behind a glass wall, even one that ends next to the person', () => {
    // The pane ends at y 1.3: the way from tile (1, 1) to (2, 1) is free, the way from the person is not.
    const g = walkGrid(drawn(['....', '....', '....'], [glass(1.85, 0, 0.1, 1.3)]).layout);
    const dock = dockAt(g, { x: 1, y: 1 });
    expect(g.next[1 * 3 + 1]).toContain(2 * 3 + 1);
    expect(tilesOf(g, beside(g, dock, g.open))).not.toContainEqual([2, 1]);
    expect(tilesOf(g, beside(g, dock, g.open))).toContainEqual([1, 2]);
  });

  it('rejects exit tiles whose straight path from a multi-tile dock cuts through a blocked tile', () => {
    const walkable = new Array<number>(16).fill(1);
    walkable[1 * 4 + 2] = 0; // block tile (2, 1)
    const g = walkGrid({ ...floorLayout(0), tiles_w: 4, tiles_h: 4, walkable, furniture: [] });
    const dock = dockAt(g, { x: 2.34, y: 2.16 });
    const around = tilesOf(g, beside(g, dock, g.open));
    expect(around).not.toContainEqual([1, 0]);
    expect(around).toContainEqual([1, 2]);
    expect(around).toContainEqual([2, 3]);
  });

  it('stay inside the room at its edges', () => {
    const g = walkGrid(drawn(['..', '..']).layout);
    expect(tilesOf(g, dockAt(g, { x: 0.1, y: 1.9 }).tiles)).toEqual([[0, 1]]);
    expect(dockAt(g, { x: -5, y: -5 }).tiles).toEqual([]);
  });
});
