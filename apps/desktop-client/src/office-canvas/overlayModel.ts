// What lies over the canvas as real HTML (plan P3.6): names, chips and questions. Where each of them
// belongs, what it says and in which order the keyboard reaches it. Plain values: no DOM, no
// PixiJS. Places are in world px, as on the canvas.

import { deskOrder, type OfficeData, type WalkInfo } from '../data/state';
import type { Agent, Consult, Hotspot, HotspotKind } from '../protocol';
import { agentActivity, agentName, shortRole, stateLabel, visibleState } from '../stores/selectors';
import type { Camera } from './camera';
import type { DeskModel, FloorModel, PersonModel } from './floorModel';
import { SITS_BACK, whereabouts } from './hitTest';
import type { PacketTone, Walker } from './pathfinding/walker';
import { project, type Pt } from './projection';

/**
 * How much of a name there is room for: all of it, its first letter, or a dot in the colour of the
 * state.
 */
export type NameLevel = 'tag' | 'token' | 'dot';

/**
 * "Below 75% zoom, name tags give way to tokens; below 50%, tokens become state dots."
 * (DS-Floor-Kit)
 */
const TOKENS_BELOW = 0.75;
const DOTS_BELOW = 0.5;

export function nameLevel(zoom: number): NameLevel {
  if (zoom < DOTS_BELOW) return 'dot';
  return zoom < TOKENS_BELOW ? 'token' : 'tag';
}

/**
 * The layer's whole style, so that a move of the camera is one write however much lies in it. Below
 * zoom 1 names and chips grow by as much as the layer shrinks: they stay large enough to read and
 * to hit. What is as large as something on the floor needs `base`, too.
 */
export function layerStyle(camera: Pick<Camera, 'base' | 'zoom' | 'toCssTransform'>): string {
  return `transform: ${camera.toCssTransform()}; --floor-base: ${+camera.base.toFixed(5)}; --floor-label-scale: ${+Math.max(1, 1 / camera.zoom).toFixed(5)};`;
}

/**
 * How large names are next to the floor, compared with zoom 1: what `layerStyle` makes of them while
 * the office is fitted, as it nearly always is, or else the most it makes of them at this level. So
 * whatever makes room for names stays where it is while the camera moves.
 */
export function labelSize(level: NameLevel, fitZoom: number): number {
  if (nameLevel(fitZoom) === level) return 1 / fitZoom;
  return 1 / (level === 'tag' ? TOKENS_BELOW : DOTS_BELOW);
}

/** How high heads reach above the floor in Office-Iso, and how far above them a name hangs. */
const SEATED_HEAD = 86;
const STANDING_HEAD = 100;
const NAME_GAP = 2;

/** The top of somebody's head, wherever they are right now. */
export function headOf(person: Pick<PersonModel, 'at' | 'desk'>, walker: Walker | undefined): Pt {
  const { x, y, pose } = whereabouts(person, walker);
  return pose === 'seated' ? project(x, y - SITS_BACK, SEATED_HEAD) : project(x, y, STANDING_HEAD);
}

/** The middle of a name's lower edge. */
export const nameAt = ([x, y]: Pt): Pt => [x, y - NAME_GAP];

/** The middle of the chip on an open desk. */
export const hireAt = ({ x, y }: Pick<DeskModel, 'x' | 'y'>): Pt => project(x + 1, y + 0.5, 40);

/** A place of the office with a chip of its own. Open desks have theirs from the desks. */
export type SpotKind = Exclude<HotspotKind, 'HIRE'>;
export type Spot = Hotspot & { kind: SpotKind };

/**
 * From where the office has a spot on the floor to where Office-Iso hangs its chip: tiles along x
 * and y, and px above the floor. The board's hangs on the wall behind its spot.
 */
const CHIP_AT: Readonly<Record<SpotKind, readonly [x: number, y: number, z: number]>> = {
  YOUR_DESK: [0.1, 0, 132],
  SPRINT_BOARD: [-0.6, 0, 142],
  LIBRARY: [-0.2, 0.6, 128],
  SANDBOX: [0.6, -0.1, 120],
};

export const spotsOf = (hotspots: readonly Hotspot[]): Spot[] => hotspots.filter((h): h is Spot => h.kind !== 'HIRE');

/**
 * The chips of the sprint board and the sandbox hang side by side. On a floor smaller than this, in
 * CSS px per world px, they would touch: then each makes room for the other.
 */
export const CHIPS_TOUCH_BELOW = 0.7;

/** The middle of a spot's chip. */
export function spotAt({ kind, x, y }: Pick<Spot, 'kind' | 'x' | 'y'>): Pt {
  const [dx, dy, z] = CHIP_AT[kind];
  return project(x + dx, y + dy, z);
}

export function spotLabel({ kind, label }: Pick<Spot, 'kind' | 'label'>, { runners_busy, runners_max }: OfficeData['sandbox']): string {
  return kind === 'SANDBOX' ? `Sandbox · ${runners_busy} of ${runners_max} busy` : label;
}

/**
 * Desks in the order one reads them, which is the order of the Tab key: A1 … A4, B1 … B4, then each
 * wing's.
 */
export function readingOrder(desks: readonly DeskModel[]): DeskModel[] {
  return [...desks].sort((a, b) => deskOrder(a.id) - deskOrder(b.id));
}

/**
 * What somebody has left their place for. Null once they are on the way back, undefined while they
 * are there.
 */
export type Errand = WalkInfo | null | undefined;

export function errandOf(walker: Walker | undefined): Errand {
  switch (walker?.phase) {
    case 'out':
    case 'burst':
    case 'pause':
      return walker.walk;
    case 'home':
      return null;
    default:
      return undefined;
  }
}

/** What a name tag says to everyone. */
export interface NameText {
  /** Their name, and on an errand whom they are going to see: "Mia → Ravi". */
  readonly name: string;
  /** Only of whoever is selected. */
  readonly role: string | null;
  /**
   * What they are doing in a few words. During a walk that is where they are going: not on the way
   * back, or if the name says it.
   */
  readonly bubble: string | null;
  /** What they are on their way with, in the plan. In the room one sees them carry it. */
  readonly parcel: Parcel | null;
}

export interface Parcel {
  /** "Bug report", and which one it is, and for whom: "TSK-108 → Ravi". */
  readonly what: string;
  readonly which: string | null;
  readonly tone: PacketTone;
}

export function nameText(d: OfficeData, a: Agent, selected: boolean, errand: Errand): NameText {
  // Escalations and approvals go to your own desk. Whoever is selected shows their role instead.
  const to = errand && !selected ? (errand.toAgentId ?? (errand.escalation ? 'ceo' : null)) : null;
  return {
    name: to ? `${a.name} → ${agentName(d, to)}` : a.name,
    role: selected ? shortRole(a) : null,
    bubble: to || errand === null || visibleState(a) === 'idle' ? null : a.status_bubble,
    parcel: null,
  };
}

/**
 * The rest of a name tag's own name, for whoever does not see the glyph: role, state, work, and
 * what a click does.
 */
export function nameDetails(d: OfficeData, a: Agent, now: number): string {
  return `, ${shortRole(a)}, ${stateLabel(visibleState(a))}. ${agentActivity(d, a, now)}. Show in the inspector`;
}

/**
 * Who is asking whom right now. Whoever asks waits for the answer, so that only the last question of
 * each can be open. Not every question gets an answer: the colleague may fail, or somebody stops
 * whoever asked. No matter, it is over once they stop working, or the turn they asked it in ends.
 */
export function openConsults(d: OfficeData, people: ReadonlyMap<string, PersonModel>): Consult[] {
  const last = new Map<string, Consult>();
  for (const c of Object.values(d.consults)) {
    const other = last.get(c.from_agent_id);
    if (!other || other.asked_at <= c.asked_at) last.set(c.from_agent_id, c);
  }
  return [...last.values()].filter((c) => {
    const state = people.get(c.from_agent_id)?.state;
    const turn = d.turns[c.from_agent_id];
    const over = turn && Math.max(turn.started_at, turn.ended_at ?? 0) > c.asked_at;
    return c.answered_at === null && !over && (state === 'working' || state === 'waiting') && people.has(c.to_agent_id);
  });
}

export function consultText(d: OfficeData, c: Consult): string {
  return `${agentName(d, c.from_agent_id)} asked ${agentName(d, c.to_agent_id)}: ${c.question}`;
}

/** What a name covers of the floor. */
export type Box = readonly [left: number, top: number, right: number, bottom: number];

/** So many CSS px. */
export type Size = readonly [width: number, height: number];

/** The name over `head`, if it is so large. A CSS px is `px` world px. */
export function nameBoxes(_: Pick<PersonModel, 'desk'>, head: Pt, px: number, [width, height]: Size): Box[] {
  const [x, y] = nameAt(head);
  return [[x - (width * px) / 2, y - height * px, x + (width * px) / 2, y]];
}

/** How far down the floor the bubble between two heads belongs: over the higher one. */
export const levelOf = (from: Pt, to: Pt): number => Math.min(from[1], to[1]);

/** Around the middle of a question's bubble, in CSS px: its sign, and the bubble without its rim. */
const SIGN = 6;
const BUBBLE = 9;

/**
 * How far up a bubble has to go so that no name hides it. Names lie over it, and as they say what
 * people are doing they are wider than in the drawing. One may cover the bubble's edge: only if it
 * covers the sign, the bubble moves up to the next gap that has room for it. From the lowest name to
 * the highest, each is passed at most once.
 */
function liftOver([x, y]: Pt, names: readonly Box[], px: number): number {
  const meets = ([left, top, right, bottom]: Box, at: number, room: number) => left < x + room && right > x - room && top < at + room && bottom > at - room;
  if (!names.some((name) => meets(name, y, SIGN * px))) return 0;
  let at = y;
  for (const name of [...names].sort((a, b) => b[3] - a[3])) if (meets(name, at, BUBBLE * px)) at = name[1] - BUBBLE * px;
  return y - at;
}

/**
 * The dotted line between two heads, and the middle of its bubble over `level`: as low as the
 * drawing has it, or as high as the names around it need it. `px` is a CSS px of the bubble in world
 * px.
 */
export function consultLine(from: Pt, to: Pt, level: number, names: readonly Box[] = [], px = 1): { path: string; bubble: Pt } {
  const [x, top] = [(from[0] + to[0]) / 2, level];
  const lift = liftOver([x, top - 14], names, px);
  const round = (v: number) => +v.toFixed(1);
  // A curve goes half as far up as the point that pulls it.
  const path = `M${round(from[0])} ${round(from[1] + 4)}Q${round(x)} ${round(top - 30 - 2 * lift)} ${round(to[0])} ${round(to[1] + 4)}`;
  return { path, bubble: [x, top - 14 - lift] };
}

/** What the floor shows, in one line, for whoever does not see it. */
export function floorSummary({ people, desks }: Pick<FloorModel, 'people' | 'desks'>): string {
  return `Office floor with ${people.length} people at ${desks.length} desks`;
}
