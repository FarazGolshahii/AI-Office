// @vitest-environment node
// The projection of plan P3.2, checked against the artboard it comes from (Office-Iso).

import { describe, expect, it } from 'vitest';
import { boxOutline, contains, depthKey, floorBounds, project, reach, rectOutline, ROOM_H, ROOM_W, unproject, WALL, type Outline } from './projection';
import { artboardTables, random } from './testing';

/** The room with zero to three wings (ADR-0008). */
const FLOORS = [18, 30, 42, 54];

describe('project', () => {
  it('matches Office-Iso’s own P(x, y, z) to the last bit, in the base room and in every wing', () => {
    const { P, FW, FD, HW } = artboardTables('day');
    expect([ROOM_W, ROOM_H, WALL]).toEqual([FW, FD, HW]);
    const wrong: number[][] = [];
    for (const w of FLOORS) {
      for (let x = 0; x <= w; x += 0.5) {
        for (let y = 0; y <= FD; y += 0.5) {
          for (const z of [-16, 0, 34, HW]) {
            const drawn = P(x, y, z);
            if (!project(x, y, z).every((v, i) => Object.is(v, drawn[i]))) wrong.push([x, y, z]);
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('stands on the floor unless told a height', () => {
    expect(project(0, 0)).toEqual([510, 168]);
    expect(project(1, 0)).toEqual([546, 186]);
    expect(project(0, 1)).toEqual([474, 186]);
    expect(project(0, 0, 150)).toEqual([510, 18]);
  });
});

describe('unproject', () => {
  it('undoes project within 1e-6, on the floor and up the walls', () => {
    const rnd = random(3);
    let worst = 0;
    for (let i = 0; i < 10_000; i++) {
      const [x, y, z] = [rnd() * 60 - 3, rnd() * 30 - 3, rnd() * 150];
      const [ux, uy] = unproject(...project(x, y, z), z);
      worst = Math.max(worst, Math.abs(ux - x), Math.abs(uy - y));
    }
    expect(worst).toBeLessThan(1e-6);
  });

  it('names the tile under a point, left of and above the room too', () => {
    const tileUnder = (x: number, y: number) => unproject(...project(x, y)).map(Math.floor);
    expect(tileUnder(3.5, 5.5)).toEqual([3, 5]);
    expect(tileUnder(0.01, 12.99)).toEqual([0, 12]);
    expect(tileUnder(-0.5, 4.2)).toEqual([-1, 4]);
  });
});

describe('floorBounds', () => {
  it('covers the base room and one to three wings', () => {
    expect(floorBounds(18, 13)).toEqual({ x: 12, y: -14, w: 1176, h: 786 });
    expect(floorBounds(30, 13)).toEqual({ x: 12, y: -14, w: 1608, h: 1002 });
    expect(floorBounds(42, 13)).toEqual({ x: 12, y: -14, w: 2040, h: 1218 });
    expect(floorBounds(54, 13)).toEqual({ x: 12, y: -14, w: 2472, h: 1434 });
  });

  it('never gets smaller than the base room', () => {
    expect(floorBounds(8, 6)).toEqual(floorBounds(18, 13));
    expect(floorBounds(18, 20).h).toBeGreaterThan(floorBounds(18, 13).h);
  });

  it('keeps the walls, the slab and every corner of the floor inside', () => {
    for (const w of FLOORS) {
      const b = floorBounds(w, 13);
      for (const [px, py] of [project(0, 0, WALL), project(w, 0, WALL), project(0, 13, WALL), project(w, 13, -16), project(0, 13, -16), project(w, 0, -16)]) {
        expect(px).toBeGreaterThan(b.x);
        expect(px).toBeLessThan(b.x + b.w);
        expect(py).toBeGreaterThan(b.y);
        expect(py).toBeLessThan(b.y + b.h);
      }
    }
  });

  it('follows the wall height it is given', () => {
    expect(floorBounds(18, 13, 0).y).toBe(floorBounds(18, 13).y + WALL);
    expect(floorBounds(18, 13, 0).h).toBe(floorBounds(18, 13).h - WALL);
  });
});

describe('outlines', () => {
  const centre = (o: Outline): [number, number] => [o.reduce((s, p) => s + p[0], 0) / o.length, o.reduce((s, p) => s + p[1], 0) / o.length];

  it('finds the tile a point is on, and only that one', () => {
    const tiles: { x: number; y: number; outline: Outline }[] = [];
    for (let x = 0; x < 6; x++) for (let y = 0; y < 6; y++) tiles.push({ x, y, outline: rectOutline(x, y, 1, 1) });
    const rnd = random(11);
    const wrong: number[][] = [];
    for (let i = 0; i < 4000; i++) {
      // Every other point lies exactly on a grid line, where two tiles meet.
      const [x, y] = i % 2 ? [rnd() * 6, rnd() * 6] : [Math.floor(rnd() * 5) + 1, rnd() * 6];
      const [wx, wy] = project(x, y);
      if (tiles.filter((t) => contains(t.outline, wx, wy)).length !== 1) wrong.push([x, y]);
    }
    expect(wrong).toEqual([]);
    expect(tiles.filter((t) => contains(t.outline, ...project(2.5, 3.5))).map((t) => [t.x, t.y])).toEqual([[2, 3]]);
  });

  it('gives a box the silhouette of all its faces and nothing more', () => {
    const [x, y, w, d, h] = [3, 5, 2, 1, 34];
    const box = boxOutline(x, y, w, d, h);
    const faces = [
      rectOutline(x, y, w, d, h),
      [project(x, y + d), project(x + w, y + d), project(x + w, y + d, h), project(x, y + d, h)],
      [project(x + w, y), project(x + w, y + d), project(x + w, y + d, h), project(x + w, y, h)],
    ];
    const rnd = random(5);
    const [cx, cy] = centre(box);
    const wrong: number[][] = [];
    let inside = 0;
    for (let i = 0; i < 20_000; i++) {
      const [px, py] = [cx + (rnd() - 0.5) * 160, cy + (rnd() - 0.5) * 140];
      const hit = contains(box, px, py);
      if (hit !== faces.some((f) => contains(f, px, py))) wrong.push([px, py]);
      if (hit) inside++;
    }
    expect(wrong).toEqual([]);
    expect(inside).toBeGreaterThan(2000);
  });

  it('knows how far an outline reaches across a band, in either direction', () => {
    const rnd = random(7);
    const wrong: unknown[] = [];
    let beside = 0;
    for (let i = 0; i < 300; i++) {
      const box = boxOutline(rnd() * 20, rnd() * 12, 0.1 + rnd() * 6, 0.1 + rnd() * 6, rnd() * 150, rnd() * 20);
      const along = i % 2 === 0 ? 0 : 1;
      const from = project(rnd() * 22, rnd() * 14)[along];
      const to = i % 5 === 0 ? from : from + rnd() * 90;
      // Every point of the outline, a hundredth of an edge at a time, and those on the band's edges.
      const seen: number[] = [];
      box.forEach((a, n) => {
        const b = box[(n + 1) % box.length];
        const steps = Array.from({ length: 101 }, (_, k) => k / 100);
        for (const limit of [from, to]) steps.push((limit - a[along]) / (b[along] - a[along]));
        for (const t of steps.filter((v) => v >= 0 && v <= 1)) {
          const at = a[along] + (b[along] - a[along]) * t;
          if (at >= from - 1e-9 && at <= to + 1e-9) seen.push(a[1 - along] + (b[1 - along] - a[1 - along]) * t);
        }
      });
      const [least, greatest] = reach(box, along, from, to);
      if (seen.length === 0) beside++;
      const right = seen.length === 0 ? least > greatest : Math.abs(least - Math.min(...seen)) < 1e-6 && Math.abs(greatest - Math.max(...seen)) < 1e-6;
      if (!right) wrong.push({ box, along, from, to, least, greatest });
    }
    expect(wrong).toEqual([]);
    expect(beside).toBeGreaterThan(30);
    expect(beside).toBeLessThan(200);
  });

  it('works for outlines with a notch, whichever way round they are given', () => {
    const notch: Outline = [
      [0, 0],
      [10, 0],
      [10, 10],
      [5, 4],
      [0, 10],
    ];
    for (const outline of [notch, [...notch].reverse()]) {
      expect(contains(outline, 5, 2)).toBe(true);
      expect(contains(outline, 5, 8)).toBe(false);
      expect(contains(outline, 1, 8)).toBe(true);
      expect(contains(outline, -1, 5)).toBe(false);
    }
    expect(contains([], 0, 0)).toBe(false);
  });
});

describe('depthKey', () => {
  it('orders what stands on the floor from the back corner to the front one', () => {
    expect(depthKey(0, 0)).toBeLessThan(depthKey(18, 0));
    expect(depthKey(3, 5)).toBe(depthKey(5, 3));
    // Greater keys are lower on screen: nearer to the viewer.
    expect(project(4, 6)[1]).toBeGreaterThan(project(4, 5)[1]);
  });
});
