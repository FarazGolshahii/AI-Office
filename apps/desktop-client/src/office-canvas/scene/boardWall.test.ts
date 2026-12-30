// @vitest-environment node
// The cards on the sprint board (plan P3.3: "min(count, 5) cards per column from live task counts").

import { describe, expect, it } from 'vitest';
import type { BoardCounts } from '../floorModel';
import { floorLayout } from '../fixtures';
import { DAY_PALETTE, NIGHT_PALETTE, parseColor } from '../palette';
import { project } from '../projection';
import { BoardWall, columnSpan } from './boardWall';
import { drawnBy, type Shape } from './testing';

const board = floorLayout(8).furniture.find((f) => f.kind === 'SPRINT_BOARD')!;
const NONE: BoardCounts = { backlog: 0, ready: 0, in_progress: 0, in_review: 0, blocked: 0, done: 0 };

/** Cards per column, each in its column's colour. */
function cards(wall: BoardWall, colours = DAY_PALETTE.cards): number[] {
  const drawn = drawnBy(wall.node);
  return colours.map((css, i) => {
    const [from, to] = columnSpan(board, i).map((y) => project(board.x + 0.04, y)[0]);
    const xs = (s: Shape) => s.at.filter((_, n) => n % 2 === 0);
    return drawn.filter((s) => s.colour === parseColor(css).hex && xs(s).every((x) => x <= from && x >= to)).length;
  });
}

describe('the sprint board on the wall', () => {
  it('has six columns side by side, the first one nearest to the viewer', () => {
    const spans = Array.from({ length: 6 }, (_, i) => columnSpan(board, i));
    for (const [from, to] of spans) expect(to - from).toBeCloseTo(0.48, 9);
    spans.slice(1).forEach(([, to], i) => expect(to).toBeLessThan(spans[i][0]));
    expect(spans[0][1]).toBeLessThan(board.y + board.h);
    expect(spans[5][0]).toBeGreaterThan(board.y);
  });

  it('shows a card for each task, up to five in a column', () => {
    const wall = new BoardWall();
    wall.show(board, { backlog: 4, ready: 2, in_progress: 1, in_review: 0, blocked: 5, done: 17 }, DAY_PALETTE);
    expect(cards(wall)).toEqual([4, 2, 1, 0, 5, 5]);
    wall.show(board, NONE, DAY_PALETTE);
    expect(drawnBy(wall.node)).toEqual([]);
  });

  it('hangs a column’s cards below each other, all on the board', () => {
    const wall = new BoardWall();
    wall.show(board, { ...NONE, done: 5 }, DAY_PALETTE);
    const tops = drawnBy(wall.node).map((s) => Math.min(...s.at.filter((_, i) => i % 2 === 1)));
    expect(tops).toHaveLength(5);
    tops.slice(1).forEach((top, i) => expect(top - tops[i]).toBeCloseTo(13, 9));
  });

  it('is drawn again only when it looks different', () => {
    const wall = new BoardWall();
    expect(wall.show(board, { ...NONE, done: 6 }, DAY_PALETTE)).toBe(true);
    const drawn = wall.node.context.instructions[0];
    expect(wall.show({ ...board }, { ...NONE, done: 9 }, DAY_PALETTE)).toBe(false);
    expect(wall.node.context.instructions[0]).toBe(drawn);
    expect(wall.show(board, { ...NONE, done: 4 }, DAY_PALETTE)).toBe(true);
    expect(cards(wall)[5]).toBe(4);
    expect(wall.show(board, { ...NONE, done: 4 }, NIGHT_PALETTE)).toBe(true);
    expect(cards(wall, NIGHT_PALETTE.cards)[5]).toBe(4);
  });

  it('clamps hostile counts (negative, NaN, Infinity, floats, missing keys) with zero empty fills', () => {
    const wall = new BoardWall();
    expect(wall.show(board, { backlog: -5, ready: Number.NaN, in_progress: Number.NEGATIVE_INFINITY, in_review: Number.POSITIVE_INFINITY, blocked: 2.7, done: 99999 }, DAY_PALETTE)).toBe(true);
    expect(cards(wall)).toEqual([0, 0, 0, 5, 2, 5]);
    expect(wall.node.context.instructions).toHaveLength(3);
    // Fractional changes within the same integer floor do not redraw.
    expect(wall.show(board, { backlog: -5, ready: Number.NaN, in_progress: Number.NEGATIVE_INFINITY, in_review: Number.POSITIVE_INFINITY, blocked: 2.8, done: 99999 }, DAY_PALETTE)).toBe(false);
    // Missing keys produce 0 instructions.
    expect(wall.show(board, {} as unknown as BoardCounts, DAY_PALETTE)).toBe(true);
    expect(wall.node.context.instructions).toHaveLength(0);
  });

  it('has no cards in an office without a board', () => {
    const wall = new BoardWall();
    wall.show(board, { ...NONE, done: 6 }, DAY_PALETTE);
    wall.show(undefined, { ...NONE, done: 6 }, DAY_PALETTE);
    expect(drawnBy(wall.node)).toEqual([]);
  });
});
