// What the floor shows, worked out from the office's own data (plan P3). Plain values and no
// PixiJS: the host builds the model before the canvas is loaded.

import type { OfficeData } from '../data/state';
import type { BoardColumn } from '../design/status';
import type { FloorLayout } from '../protocol';
import { boardColumn, workTasks } from '../stores/selectors';
import type { FloorMode } from './palette';

export interface FloorModel {
  readonly layout: FloorLayout;
  readonly mode: FloorMode;
  /** Cards in each column of the sprint board. */
  readonly board: BoardCounts;
  /** Builds running in the sandbox. */
  readonly runnersBusy: number;
}

export type BoardCounts = Readonly<Record<BoardColumn, number>>;

/** How much work each column of the board holds. Approval gates have no card on the wall. */
export function boardCounts(d: OfficeData): BoardCounts {
  const counts: Record<BoardColumn, number> = { backlog: 0, ready: 0, in_progress: 0, in_review: 0, blocked: 0, done: 0 };
  for (const task of workTasks(d)) counts[boardColumn(task)] += 1;
  return counts;
}
