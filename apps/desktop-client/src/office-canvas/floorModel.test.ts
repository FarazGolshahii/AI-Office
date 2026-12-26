// @vitest-environment node
// What the floor shows, from the office's own data (plan P3.3, P3.4).

import { describe, expect, it } from 'vitest';
import { emptyData, type OfficeData } from '../data/state';
import { AGENT_STATE_TO_VISIBLE, TASK_STATUS_TO_COLUMN, type BoardColumn } from '../design/status';
import type { Agent, AgentState, Task, TaskStatus } from '../protocol';
import { TASKS } from '../screens/dev/gallery-data';
import { floorLayout, officeScene } from './fixtures';
import { boardCounts, floorModel, type BoardCounts, type FloorSettings } from './floorModel';
import { avatarAppearance, shirtColour, shirtShades, spriteAppearance } from './palette';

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

const SETTINGS: FloorSettings = { mode: 'day', perspective: 'iso', selectedId: null, reducedMotion: false };

/** "Live" with some of its people changed. */
function live(changes: Record<string, Partial<Agent>> = {}, tasks: Record<string, Task> = {}): OfficeData {
  const office = officeScene('live');
  const agents = Object.fromEntries(Object.entries(office.agents).map(([id, a]) => [id, { ...a, ...changes[id] }]));
  return { ...office, agents, tasks: { ...office.tasks, ...tasks } };
}
const deskOf = (d: OfficeData, id: string) => floorModel(d, SETTINGS).desks.find((desk) => desk.id === d.agents[id].desk_slot)!;
const personOf = (d: OfficeData, id: string) => floorModel(d, SETTINGS).people.find((p) => p.id === id);

describe('the desks', () => {
  it('are all there, where the floor plan has them, the open ones without a state', () => {
    const office = officeScene('kickoff');
    const { desks } = floorModel(office, SETTINGS);
    expect(desks.map(({ id, x, y, seat }) => ({ id, x, y, seat }))).toEqual(floorLayout(8).desk_slots.map(({ id, x, y, seat }) => ({ id, x, y, seat })));
    expect(desks.filter((d) => d.state === null).map((d) => d.id)).toEqual(['A4', 'B4', 'E1', 'E2']);
  });

  it('are in the visible state of whoever works there, whatever the engine calls it', () => {
    for (const [state, visible] of Object.entries(AGENT_STATE_TO_VISIBLE) as [AgentState, string][]) {
      const office = live({ kai: { state } });
      expect([deskOf(office, 'kai').state, personOf(office, 'kai')?.state], state).toEqual([visible, visible]);
    }
  });

  it('have a sheet for every task that waits, and none for what is done or being done', () => {
    const [task] = Object.values(officeScene('live').tasks);
    const queue = (...statuses: TaskStatus[]) => Object.fromEntries(statuses.map((status, i) => [`more-${i}`, { ...task, id: `more-${i}`, status, assigned_agent_id: 'lena' }]));
    const papers = (...statuses: TaskStatus[]) => deskOf(live({}, queue(...statuses)), 'lena').papers;
    expect(papers()).toBe(0);
    expect(papers('READY')).toBe(1);
    expect(papers('READY', 'BACKLOG', 'DONE', 'DONE')).toBe(2);
    expect(papers(...Array.from({ length: 9 }, () => 'READY' as const))).toBe(9);
    // The task she is at is on her screen and not on the pile.
    expect(deskOf(live({ lena: { current_task_id: 'more-0' } }, queue('EXECUTING', 'READY')), 'lena').papers).toBe(1);
  });

  it('are open again once somebody was dismissed, before the new floor plan is there', () => {
    const office = live({ kai: { dismissed_at: 1 } });
    expect(deskOf(office, 'kai')).toMatchObject({ state: null, papers: 0 });
    expect(personOf(office, 'kai')).toBeUndefined();
  });
});

describe('the people', () => {
  it('are at their desks in reading order, and the Scrum Master last, at the board', () => {
    const office = officeScene('live');
    const { people } = floorModel(office, SETTINGS);
    expect(people.map((p) => [p.id, p.desk])).toEqual([['nora', 'A1'], ['omar', 'A2'], ['lena', 'A3'], ['theo', 'A4'], ['kai', 'B1'], ['ravi', 'B2'], ['mia', 'B3'], ['sara', 'B4'], ['sam', null]]);
    expect(people.map((p) => p.at)).toEqual([...floorLayout(8).desk_slots.slice(0, 8).map((s) => s.seat), floorLayout(8).board_station]);
  });

  it('are known by when they were hired, the Scrum Master, too', () => {
    const { people } = floorModel(live({ kai: { created_at: 4711 } }), SETTINGS);
    expect(people.map((p) => p.hired)).toEqual(people.map((p) => (p.id === 'kai' ? 4711 : officeScene('live').agents[p.id].created_at)));
  });

  it('wear a shirt in their tint, and have the skin and the hair of their sprite', () => {
    const { kai } = officeScene('live').agents;
    const shirt = shirtColour(kai.avatar_tint);
    expect(personOf(live(), 'kai')?.look).toEqual({ ...spriteAppearance(kai.name, kai.avatar_sprite), shirt, ...shirtShades(shirt) });
    // Somebody whose sprite the catalogue does not have looks like nobody else.
    const { look } = personOf(live({ kai: { avatar_sprite: 'char_short_01' } }), 'kai')!;
    expect(look).toEqual({ ...avatarAppearance(kai.name, 'char_short_01'), shirt, ...shirtShades(shirt) });
  });

  it('sit where the floor plan has them. Whoever has no place yet is not drawn', () => {
    const office = officeScene('live');
    const moved: Record<string, string | null> = { A1: 'kai', B1: 'nora', B3: null };
    const layout = { ...office.layout, desk_slots: office.layout.desk_slots.map((s) => (s.id in moved ? { ...s, agent_id: moved[s.id] } : s)) };
    const { people, desks } = floorModel({ ...office, layout }, SETTINGS);
    const place = (id: string) => people.find((p) => p.id === id)?.desk;
    expect([place('kai'), place('nora'), place('mia')]).toEqual(['A1', 'B1', undefined]);
    expect(desks.find((d) => d.id === 'B3')?.state).toBeNull();
  });

  it('are none in an empty office', () => {
    expect(floorModel(emptyData(), SETTINGS)).toMatchObject({ desks: [], people: [], runnersBusy: 0, board: EMPTY });
  });

  it('are selected one at a time, and the rest of the settings goes through', () => {
    const model = floorModel(officeScene('live'), { mode: 'night', perspective: 'plan', selectedId: 'mia', reducedMotion: true });
    expect(model.people.filter((p) => p.selected).map((p) => p.id)).toEqual(['mia']);
    expect([model.mode, model.perspective, model.reducedMotion, model.runnersBusy]).toEqual(['night', 'plan', true, 1]);
    expect(floorModel(officeScene('live'), { ...SETTINGS, selectedId: 'nobody' }).people.some((p) => p.selected)).toBe(false);
  });
});
