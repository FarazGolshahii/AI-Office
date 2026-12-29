// @vitest-environment node
// The painter's order is kept by an insertion sort (plan P3.4): people move a little from one frame
// to the next, so the list is almost sorted already.

import { describe, expect, it } from 'vitest';
import { random } from '../testing';
import { depthSort } from './depthSort';

interface Thing {
  readonly id: number;
  k: number;
}

/** What the platform's own stable sort makes of the same list. */
const reference = (things: readonly Thing[]) => [...things].sort((a, b) => a.k - b.k).map((t) => t.id);

describe('the depth sort', () => {
  it('leaves an empty list, a single thing and a sorted list alone, and says so', () => {
    for (const keys of [[], [4], [1, 2, 2, 3]]) {
      const things = keys.map((k, id) => ({ id, k }));
      expect(depthSort(things)).toBe(false);
      expect(things.map((t) => t.k)).toEqual(keys);
    }
  });

  it('orders 2,000 random lists like a stable sort, also where keys are equal', () => {
    const next = random(7);
    const wrong: string[] = [];
    for (let run = 0; run < 2000; run++) {
      const things = Array.from({ length: Math.floor(next() * 40) }, (_, id): Thing => ({ id, k: Math.floor(next() * 12) / 2 }));
      const [before, expected] = [things.map((t) => t.id), reference(things)];
      const moved = depthSort(things);
      const after = things.map((t) => t.id);
      if (after.join() !== expected.join() || moved !== (before.join() !== after.join())) wrong.push(`${run}: ${before} → ${after}`);
    }
    expect(wrong).toEqual([]);
  });

  it('keeps the order while things move, step by step', () => {
    const next = random(11);
    const things = Array.from({ length: 60 }, (_, id): Thing => ({ id, k: next() * 60 }));
    const wrong: number[] = [];
    for (let step = 0; step < 2000; step++) {
      for (const thing of things) if (next() < 0.2) thing.k += next() - 0.5;
      const expected = reference(things);
      depthSort(things);
      if (things.map((t) => t.id).join() !== expected.join()) wrong.push(step);
    }
    expect(wrong).toEqual([]);
  });
});
