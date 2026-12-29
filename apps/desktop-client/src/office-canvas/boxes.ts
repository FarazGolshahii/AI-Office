// What takes up room over the floor, and where there is some left (plan P3.6): so a question's
// bubble finds its place. Pure maths: no DOM, no PixiJS.

import type { Pt } from './projection';

/** In world px. */
export type Box = readonly [left: number, top: number, right: number, bottom: number];

export type Size = readonly [width: number, height: number];

/**
 * A box of this size, if a px of it is `px` world px. The point given is so far across it and so far
 * down, 0 … 1.
 */
export function boxAt([x, y]: Pt, [width, height]: Size, px = 1, across = 0.5, down = 0.5): Box {
  const [left, top] = [x - across * width * px, y - down * height * px];
  return [left, top, left + width * px, top + height * px];
}

/**
 * The point nearest to `at` around which a box of this size meets nothing that is `taken`.
 *
 * With half of that size added on each side, what is taken are rectangles that the point has to stay
 * out of. It may be on their edges. From a free point one can get a little nearer to `at` along x
 * without entering one of them, unless its x is that of `at` or of an edge. So the nearest point is
 * in one of these columns, and there it is where the first gap up or down begins. From the lowest
 * rectangle to the highest, each is passed at most once on the way up. With n of them that is
 * O(n log n), and O(n) for each column that is nearer than the best point so far.
 */
export function nearestFree([x, y]: Pt, [width, height]: Size, taken: readonly Box[]): Pt {
  const closed = taken.map(([left, top, right, bottom]): Box => [left - width / 2, top - height / 2, right + width / 2, bottom + height / 2]);
  const up = [...closed].sort((a, b) => b[3] - a[3]);
  const down = [...closed].sort((a, b) => a[1] - b[1]);
  const far = (column: number) => Math.abs(column - x);
  const columns = [x, ...closed.flatMap(([left, , right]) => [left, right])].sort((a, b) => far(a) - far(b));
  let best: Pt = [x, y];
  let nearest = Infinity;
  for (const column of columns) {
    if (far(column) >= nearest) break;
    for (const [boxes, edge] of [[up, 1], [down, 3]] as const) {
      let row = y;
      for (const box of boxes) if (box[0] < column && box[2] > column && box[1] < row && box[3] > row) row = box[edge];
      const distance = Math.hypot(column - x, row - y);
      if (distance < nearest) [nearest, best] = [distance, [column, row]];
    }
  }
  return best;
}
