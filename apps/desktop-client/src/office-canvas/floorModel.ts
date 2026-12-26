// What the floor shows, worked out from the office's own data (plan P3). Plain values and no
// PixiJS: the host builds the model before the canvas is loaded.

import type { OfficeData } from '../data/state';
import type { BoardColumn, VisibleState } from '../design/status';
import type { Agent, DeskSlot, FloorLayout, FloorPoint } from '../protocol';
import { agentsInOrder, boardColumn, isScrumMaster, visibleState, workTasks } from '../stores/selectors';
import { shirtColour, shirtShades, spriteAppearance, type AvatarAppearance, type FloorMode } from './palette';

/** The room as Office-Iso draws it, or its plan as one sees it from straight above. */
export type FloorPerspective = 'iso' | 'plan';

/** How somebody wants to see the floor. */
export interface FloorSettings {
  readonly mode: FloorMode;
  readonly perspective: FloorPerspective;
  readonly selectedId: string | null;
  /** People appear beside a colleague instead of walking there. */
  readonly reducedMotion: boolean;
}

export interface FloorModel extends Omit<FloorSettings, 'selectedId'> {
  readonly layout: FloorLayout;
  /** Cards in each column of the sprint board. */
  readonly board: BoardCounts;
  /** Builds running in the sandbox. */
  readonly runnersBusy: number;
  readonly desks: readonly DeskModel[];
  /** Everyone in the office, in the order of their desks and the Scrum Master last. */
  readonly people: readonly PersonModel[];
}

export type BoardCounts = Readonly<Record<BoardColumn, number>>;

export interface DeskModel extends Pick<DeskSlot, 'id' | 'x' | 'y' | 'seat'> {
  /** The state of whoever works here, or null on an open desk. */
  readonly state: VisibleState | null;
  /** Tasks that wait for them. Each is a sheet on the desk. */
  readonly papers: number;
}

export interface PersonModel {
  readonly id: string;
  readonly state: VisibleState;
  readonly look: Look;
  /** When that was, on the office's clock, in ms. */
  readonly hired: number;
  /** The desk they sit at. The Scrum Master has none and stands at the board. */
  readonly desk: string | null;
  /** Their own place on the floor. */
  readonly at: FloorPoint;
  readonly selected: boolean;
}

/** Everything a person is painted with. */
export interface Look extends AvatarAppearance {
  readonly shirt: string;
  /** Its light on the shoulders, and the darker arms. */
  readonly hi: string;
  readonly lo: string;
}

/** What the floor shows of an office with this floor plan. */
export function floorModel(d: OfficeData, { mode, perspective, selectedId, reducedMotion }: FloorSettings, layout = d.layout): FloorModel {
  const staff = agentsInOrder(d).filter((a) => !a.dismissed_at);
  const queues = queueDepths(d);
  const slots = new Map(layout.desk_slots.filter((s) => s.agent_id).map((s) => [s.agent_id, s]));
  const owners = new Map(staff.map((a) => [a.id, a]));
  return {
    layout,
    mode,
    perspective,
    reducedMotion,
    board: boardCounts(d),
    runnersBusy: d.sandbox.runners_busy,
    desks: layout.desk_slots.map(({ id, x, y, seat, agent_id }): DeskModel => {
      const owner = agent_id ? owners.get(agent_id) : undefined;
      return { id, x, y, seat, state: owner ? visibleState(owner) : null, papers: owner ? (queues.get(owner.id) ?? 0) : 0 };
    }),
    people: staff.flatMap((a): PersonModel[] => {
      const slot = slots.get(a.id);
      // Whoever has no desk yet gets one with the next floor plan.
      if (!slot && !isScrumMaster(a)) return [];
      return [{ id: a.id, state: visibleState(a), look: lookOf(a), hired: a.created_at, desk: slot?.id ?? null, at: slot?.seat ?? layout.board_station, selected: a.id === selectedId }];
    }),
  };
}

/** How much work each column of the board holds. Approval gates have no card on the wall. */
export function boardCounts(d: OfficeData): BoardCounts {
  const counts: Record<BoardColumn, number> = { backlog: 0, ready: 0, in_progress: 0, in_review: 0, blocked: 0, done: 0 };
  for (const task of workTasks(d)) counts[boardColumn(task)] += 1;
  return counts;
}

/** The tasks waiting for each agent: theirs, not done, and not the one they are at. */
function queueDepths(d: OfficeData): Map<string, number> {
  const depths = new Map<string, number>();
  for (const { id, status, assigned_agent_id: owner } of Object.values(d.tasks)) {
    if (!owner || status === 'DONE' || d.agents[owner]?.current_task_id === id) continue;
    depths.set(owner, (depths.get(owner) ?? 0) + 1);
  }
  return depths;
}

function lookOf(a: Pick<Agent, 'name' | 'avatar_sprite' | 'avatar_tint'>): Look {
  const shirt = shirtColour(a.avatar_tint);
  return { ...spriteAppearance(a.name, a.avatar_sprite), shirt, ...shirtShades(shirt) };
}
