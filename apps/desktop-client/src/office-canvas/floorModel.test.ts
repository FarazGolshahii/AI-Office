// @vitest-environment node
// What the floor shows, from the office's own data (plan P3.3).

import { describe, expect, it } from 'vitest';
import { emptyData, type OfficeData } from '../data/state';
import { TASK_STATUS_TO_COLUMN, type BoardColumn } from '../design/status';
import type { Task, TaskStatus } from '../protocol';
import { TASKS } from '../screens/dev/gallery-data';
import { boardCounts, type BoardCounts } from './floorModel';

const EMPTY: BoardCounts = { backlog: 0, ready: 0, in_progress: 0, in_review: 0, blocked: 0, done: 0 };

function office(...tasks: Partial<Task>[]): OfficeData {
  const sample = Object.values(TASKS)[0];
  return { ...emptyData(), tasks: Object.fromEntries(tasks.map((t, i) => [`task-${i}`, { ...sample, id: `task-${i}`, kind: 'WORK', ...t }])) };
}

describe('the cards on the sprint board', () => {
  it('are none in an office without tasks', () => {
    expect(boardCounts(emptyData())).toEqual(EMPTY);
  });

  it('hang in the column the board shows a task in, whatever its status', () => {
    for (const [status, column] of Object.entries(TASK_STATUS_TO_COLUMN) as [TaskStatus, BoardColumn][]) {
      expect(boardCounts(office({ status }))).toEqual({ ...EMPTY, [column]: 1 });
    }
  });

  it('are counted beyond the five that fit on the wall', () => {
    const done = Array.from({ length: 7 }, () => ({ status: 'DONE' as const }));
    expect(boardCounts(office(...done, { status: 'EXECUTING' }, { status: 'PAUSED_HITL' }, { status: 'BLOCKED' }))).toEqual({ ...EMPTY, in_progress: 2, blocked: 1, done: 7 });
  });

  it('are for work only: an approval gate has none', () => {
    expect(boardCounts(office({ kind: 'GATE', status: 'READY' }, { status: 'READY' }))).toEqual({ ...EMPTY, ready: 1 });
  });
});
