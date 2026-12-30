// What a click on the floor hits (plan P3.2): a person, their desk, or an open desk to hire for.
// Outlines are the silhouettes Office-Iso draws, in world px; whoever is drawn in front wins. Runs
// on clicks only, so it is a plain walk over everything on the floor.

import { boxOutline, contains, depthKey, project, type Outline, type Pt } from './projection';

/** Height of a desk's top and of its monitor (Office-Iso `desk`), in px above the floor. */
export const DESK_TOP = 34;
export const MONITOR_TOP = 75;

export type Pose = 'seated' | 'standing';

export interface HitTarget {
  /** `agent`: a person or the desk they work at. `open-desk`: a free desk. */
  kind: 'agent' | 'open-desk';
  /** The agent's id, or the desk slot's. */
  id: string;
  /** Painter's key: the greatest one under the pointer was drawn last. */
  k: number;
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

export function personOutline(x: number, y: number, pose: Pose): Pt[] {
  const [px, py] = project(x, y);
  return SILHOUETTE[pose].map(([dx, dy]) => [px + dx, py + dy]);
}

/** A person at their seat, at the board or on their way. */
export function personTarget(id: string, x: number, y: number, pose: Pose): HitTarget {
  return { kind: 'agent', id, k: depthKey(x, y), outlines: [personOutline(x, y, pose)] };
}

/** The desk at tile (x, y): somebody's, with its monitor, or an open one. */
export function deskTarget(kind: HitTarget['kind'], id: string, x: number, y: number): HitTarget {
  const outlines = [boxOutline(x, y, 2, 1, DESK_TOP)];
  if (kind === 'agent') outlines.push(boxOutline(x + 0.5, y + 0.2, 1, 0.07, MONITOR_TOP - DESK_TOP, DESK_TOP));
  return { kind, id, k: depthKey(x + 1, y + 0.5), outlines };
}

/** The front-most target under a world point, or null for the bare floor. */
export function hitTest(targets: Iterable<HitTarget>, wx: number, wy: number): HitTarget | null {
  let hit: HitTarget | null = null;
  for (const t of targets) {
    if (hit && t.k < hit.k) continue;
    if (t.outlines.some((o) => contains(o, wx, wy))) hit = t;
  }
  return hit;
}
