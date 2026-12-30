// The cards on the sprint board (plan P3.3): as many as the real board has in each of its six
// columns, up to five. The board itself is part of the baked room; the cards are the one thing on
// the walls that changes while people work.

import type { Graphics } from 'pixi.js';
import { BOARD_COLUMNS } from '../../design/status';
import type { Furniture } from '../../protocol';
import type { BoardCounts } from '../floorModel';
import type { FloorPalette } from '../palette';
import type { Pt } from '../projection';
import { drawing, fill, wallAlongY } from './isoBox';

/** More cards than this do not fit under a column's head. */
export const CARDS_MAX = 5;
/** Heights of the board's lower and upper edge. */
export const BOARD_Z = [50, 128] as const;

/** From where to where a column reaches along the wall. The first one is the nearest to the viewer. */
export function columnSpan(board: Pick<Furniture, 'y' | 'h'>, column: number): Pt {
  const width = board.h / BOARD_COLUMNS.length;
  const end = board.y + board.h - column * width;
  return [end - width + 0.06, end - 0.06];
}

/** Clamps live board counts to integer [0, CARDS_MAX], treating Infinity as full and NaN/missing as 0. */
function clampCount(value: unknown): number {
  const n = Number(value);
  if (n === Infinity) return CARDS_MAX;
  if (!Number.isFinite(n)) return 0;
  return Math.min(CARDS_MAX, Math.max(0, Math.floor(n)));
}

export class BoardWall {
  readonly node: Graphics = drawing();
  private shown = '';

  /** Puts up the cards. Returns true if redrawn, false when unchanged. Without a board there are none. */
  show(board: Furniture | undefined, counts: BoardCounts, C: Readonly<FloorPalette>): boolean {
    const cards = BOARD_COLUMNS.map(({ key }) => clampCount(counts[key]));
    const wanted = JSON.stringify([board, cards, C.cards]);
    if (wanted === this.shown) return false;
    this.shown = wanted;
    this.node.clear();
    if (!board) return true;
    cards.forEach((count, i) => {
      if (count === 0) return;
      const [from, to] = columnSpan(board, i);
      const tops = Array.from({ length: count }, (_, n) => BOARD_Z[1] - 16 - n * 13);
      fill(this.node, tops.map((top) => wallAlongY(board.x + 0.04, from + 0.03, to - from - 0.06, top - 9, top)), C.cards[i]);
    });
    return true;
  }
}
