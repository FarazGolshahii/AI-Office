// @vitest-environment node
// Room for a question's bubble (plan P3.6): the nearest free place is compared with that of a search
// through all of them.

import { describe, expect, it } from 'vitest';
import { boxAt, nearestFree, type Box, type Size } from './boxes';
import type { Pt } from './projection';
import { random } from './testing';

describe('a box', () => {
  it('hangs on the point it is given', () => {
    expect(boxAt([10, 20], [6, 4])).toEqual([7, 18, 13, 22]);
    expect(boxAt([10, 20], [6, 4], 2, 0.5, 1)).toEqual([4, 12, 16, 20]);
    expect(boxAt([10, 20], [100, 4], 1, 0.95, 0)).toEqual([-85, 20, 15, 24]);
  });
});

describe('the nearest free place', () => {
  const SIZE: Size = [8, 6];
  const find = (...taken: Box[]) => nearestFree([0, 0], SIZE, taken);

  it('is where something belongs, unless that is taken', () => {
    expect(find()).toEqual([0, 0]);
    expect(find([20, -50, 30, 50])).toEqual([0, 0]);
    // Two boxes may touch.
    expect(find([4, -50, 30, 50], [-50, 3, 50, 9], [-50, -9, 50, -3])).toEqual([0, 0]);
  });

  it('is straight above, below or beside it, or around a corner', () => {
    expect(find([-50, -2, 50, 10])).toEqual([0, -5]);
    expect(find([-50, -10, 50, 2])).toEqual([0, 5]);
    expect(find([-3, -50, 50, 50])).toEqual([-7, 0]);
    expect(find([-50, -50, 3, 50])).toEqual([7, 0]);
    expect(find([-2, -50, 50, 50], [-50, -1, 50, 50])).toEqual([-6, -4]);
    // As near above as below: a line between two heads rises.
    expect(find([-50, -4, 50, 4])).toEqual([0, -7]);
  });

  it('is only where there is room for all of it', () => {
    const wall = (top: number, bottom: number): Box => [-50, top, 50, bottom];
    // 5 px are free from -7 to -2, and 6 px from -18 to -12.
    expect(find(wall(-2, 90), wall(-12, -7), wall(-40, -18))).toEqual([0, -15]);
  });

  it('is nearer than any other, whatever is taken', () => {
    const rnd = random(41);
    const whole = (from: number, to: number) => from + Math.floor(rnd() * (to - from + 1));
    const seen = { stays: 0, straight: 0, corner: 0 };
    for (let round = 0; round < 250; round++) {
      const taken = Array.from({ length: whole(0, 12) }, (): Box => {
        const [left, top] = [whole(-40, 20), whole(-40, 20)];
        return [left, top, left + whole(2, 40), top + whole(2, 30)];
      });
      const free = ([x, y]: Pt) => taken.every(([left, top, right, bottom]) => left >= x + 4 || right <= x - 4 || top >= y + 3 || bottom <= y - 3);
      // All edges are on whole px, and so is the best place.
      let nearest = Infinity;
      for (let x = -65; x <= 65; x++) for (let y = -65; y <= 65; y++) if (Math.hypot(x, y) < nearest && free([x, y])) nearest = Math.hypot(x, y);
      const found = find(...taken);
      expect({ round, free: free(found), distance: Math.hypot(...found) }).toEqual({ round, free: true, distance: nearest });
      const moved = found.filter((v) => v !== 0).length;
      seen[moved === 0 ? 'stays' : moved === 1 ? 'straight' : 'corner']++;
    }
    expect(Math.min(...Object.values(seen))).toBeGreaterThan(20);
  });
});
