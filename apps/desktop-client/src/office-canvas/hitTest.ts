// What a click on the floor hits (plan P3.2): a person, their desk, or an open desk to hire for.
// Outlines are the silhouettes Office-Iso draws, in world px; whoever is drawn in front wins. Runs
// when the pointer moves, so it is a plain walk over everything on the floor.

import type { FloorModel, PersonModel } from './floorModel';
import type { Walker } from './pathfinding/walker';
import { boxOutline, contains, depthKey, project, type Outline, type Pt } from './projection';

/** Height of a desk's top and of its monitor (Office-Iso `desk`), in px above the floor. */
export const DESK_TOP = 34;
export const MONITOR_TOP = 75;

export type Pose = 'seated' | 'standing';
/** How far back people sit on their chairs, in tiles from the middle of their seat. */
export const SITS_BACK = 0.08;

export interface HitTarget {
  /** `agent`: a person or the desk they work at. `open-desk`: a free desk. */
  kind: 'agent' | 'open-desk';
  /** The agent's id, or the desk slot's. */
  id: string;
  /** Painter's key: the greatest one under the pointer was drawn last. */
  k: number;
  /** Its place on the floor, in world px. The outlines are around that. */
  at: Pt;
  outlines: readonly Outline[];
}

/** The corners of a silhouette in px from its place on the floor, starting at the feet. */
const SILHOUETTE: Record<Pose, Outline> = {
  standing: [
    [-8.5, 1],
    [8.5, 1],
    [8.5, -33],
    [16, -36],
    [16, -66],
    [11.5, -72],
    [11, -92],
    [5, -101.5],
    [-5, -101.5],
    [-11, -92],
    [-11.5, -72],
    [-16, -66],
    [-16, -36],
    [-8.5, -33],
  ],
  // Sitting at the desk's south side: chair seat and back, body and head.
  seated: [
    [-2, 1],
    [2, 1],
    [2, -7],
    [20.5, -17.5],
    [20.5, -23.5],
    [16.5, -26],
    [16.5, -55],
    [14.5, -67],
    [14.5, -76],
    [8, -90],
    [-2.5, -90],
    [-8.8, -76],
    [-8.8, -67],
    [-10.8, -56],
    [-20, -51],
    [-20.5, -17.5],
    [-2, -8],
  ],
};

const [CORNER_X, CORNER_Y] = project(0, 0);
/** The outline of something at tile (0, 0), in px from there. */
const fromCorner = (outline: Outline): Outline => outline.map(([x, y]) => [x - CORNER_X, y - CORNER_Y]);

const DESK = fromCorner(boxOutline(0, 0, 2, 1, DESK_TOP));
const MONITOR = fromCorner(boxOutline(0.5, 0.2, 1, 0.07, MONITOR_TOP - DESK_TOP, DESK_TOP));

/**
 * Where somebody is right now, and how. People fade from one place to another: they are where the
 * larger half of them is. Without a walker they are at their own place.
 */
export function whereabouts({ at, desk }: Pick<PersonModel, 'at' | 'desk'>, walker: Walker | undefined): { x: number; y: number; pose: Pose } {
  if (walker && walker.away >= 0.5) return { x: walker.x, y: walker.y, pose: 'standing' };
  return { x: at.x, y: at.y, pose: desk === null ? 'standing' : 'seated' };
}

/** A person at their seat, at the board or on their way. */
export function personTarget(id: string, x: number, y: number, pose: Pose): HitTarget {
  return { kind: 'agent', id, k: depthKey(x, y), at: project(x, y), outlines: [SILHOUETTE[pose]] };
}

/** The desk at tile (x, y): somebody's, with its monitor, or an open one. */
export function deskTarget(kind: HitTarget['kind'], id: string, x: number, y: number): HitTarget {
  return { kind, id, k: depthKey(x + 1, y + 0.5), at: project(x, y), outlines: kind === 'agent' ? [DESK, MONITOR] : [DESK] };
}

/** What people and desks look like to the pointer, in one way to look at the floor. */
export interface Targets {
  personTarget(id: string, x: number, y: number, pose: Pose): HitTarget;
  deskTarget(kind: HitTarget['kind'], id: string, x: number, y: number): HitTarget;
}

/** Everything on the floor that takes a click, where it is right now. */
export function targetsOf({ desks, people }: Pick<FloorModel, 'desks' | 'people'>, walker: (agentId: string) => Walker | undefined, as: Targets): HitTarget[] {
  const owners = new Map(people.map((p) => [p.desk, p.id]));
  return [
    ...desks.map(({ id, x, y }) => {
      const owner = owners.get(id);
      return owner === undefined ? as.deskTarget('open-desk', id, x, y) : as.deskTarget('agent', owner, x, y);
    }),
    ...people.map((p) => {
      const { x, y, pose } = whereabouts(p, walker(p.id));
      return as.personTarget(p.id, x, y, pose);
    }),
  ];
}

/** The front-most target under a world point, or null for the bare floor. */
export function hitTest(targets: Iterable<HitTarget>, wx: number, wy: number): HitTarget | null {
  let hit: HitTarget | null = null;
  for (const t of targets) {
    if (hit && t.k < hit.k) continue;
    if (t.outlines.some((o) => contains(o, wx - t.at[0], wy - t.at[1]))) hit = t;
  }
  return hit;
}
