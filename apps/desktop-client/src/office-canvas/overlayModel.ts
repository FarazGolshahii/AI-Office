// What lies over the canvas as real HTML (plan P3.6): names, chips and questions. Where each of them
// belongs, what it says and in which order the keyboard reaches it. Plain values: no DOM, no
// PixiJS. Places are in world px, as on the canvas.

import { deskOrder, type OfficeData, type WalkInfo } from '../data/state';
import type { Agent, Consult, Hotspot, HotspotKind } from '../protocol';
import { agentActivity, agentName, openBlockers, shortRole, stateLabel, visibleState } from '../stores/selectors';
import { boxAt, nearestFree, type Box, type Size } from './boxes';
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

/**
 * How high heads reach above the floor in Office-Iso, how large they are at most, and how far above
 * them a name hangs.
 */
const SEATED_HEAD = 86;
const STANDING_HEAD = 100;
const HEAD: Size = [20, 24];
const NAME_GAP = 2;

/** The top of somebody's head, wherever they are right now. */
export function headOf(person: Pick<PersonModel, 'at' | 'desk'>, walker: Walker | undefined): Pt {
  const { x, y, pose } = whereabouts(person, walker);
  return pose === 'seated' ? project(x, y - SITS_BACK, SEATED_HEAD) : project(x, y, STANDING_HEAD);
}

/** The middle of a name's lower edge. */
export const nameAt = ([x, y]: Pt): Pt => [x, y - NAME_GAP];

/** What nothing else may hide of somebody: their name, if it is so large, and their head. */
export const nameBoxes = (_: Pick<PersonModel, 'desk'>, head: Pt, px: number, size: Size): Box[] => [boxAt(nameAt(head), size, px, 0.5, 1), boxAt(head, HEAD, 1, 0.5, 0)];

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
const ASIDE: Partial<Record<SpotKind, number>> = { SPRINT_BOARD: 0.95, SANDBOX: 0.1 };

/** Where the chip of a spot hangs: that point is in its middle, unless it makes room. */
export function spotAt({ kind, x, y }: Pick<Spot, 'kind' | 'x' | 'y'>): Pt {
  const [dx, dy, z] = CHIP_AT[kind];
  return project(x + dx, y + dy, z);
}

/** Half as high as a chip is, in CSS px. */
const CHIP_HALF = 12;
/** The lower edge of that chip, if a CSS px of it is `px` world px. */
export function chipFoot(spot: Pick<Spot, 'kind' | 'x' | 'y'>, px: number): Pt {
  const [x, y] = spotAt(spot);
  return [x, y + CHIP_HALF * px];
}

/** How far across its chip that point is, 0 … 1. */
export const spotAcross = (kind: SpotKind, tight: boolean): number => (tight ? ASIDE[kind] : undefined) ?? 0.5;

export function spotLabel({ kind, label }: Pick<Spot, 'kind' | 'label'>, { runners_busy, runners_max }: OfficeData['sandbox']): string {
  if (kind !== 'SANDBOX') return label;
  return runners_busy > 0 ? `Sandbox · ${runners_busy} of ${runners_max} busy` : 'Sandbox · idle';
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

/** What the sign over the desk of somebody who is stuck says, and a click on it does. */
export function stuckText(d: OfficeData, a: Agent): string {
  const task = a.current_task_id ? d.tasks[a.current_task_id] : undefined;
  return `${a.name} is stuck${task ? ` on ${task.key}` : ''}. Open alerts`;
}

/** Whom or what somebody waits for: a colleague, or a place of the office. */
type Awaited = { readonly agentId: string } | { readonly place: SpotKind };

/**
 * Where the dotted line of somebody who waits leads (ADR-0004): to whoever has a task that theirs
 * depends on, to you, or to a free slot for a model. Slots have no place of their own on the floor.
 * They are a matter of the office's machines, and so of its racks. Null if they do not wait, or if
 * nobody knows for whom.
 */
export function awaitedBy(d: OfficeData, a: Agent): Awaited | null {
  if (a.state === 'PAUSED_HITL') return { place: 'YOUR_DESK' };
  if (a.state === 'WAITING_SLOT') return { place: 'SANDBOX' };
  if (a.state !== 'WAITING_FOR_PEER') return null;
  // Whoever is at no task yet waits until they can begin the next one of theirs.
  const own = Object.values(d.tasks).filter((t) => (a.current_task_id ? t.id === a.current_task_id : t.assigned_agent_id === a.id && t.status !== 'DONE'));
  for (const { assigned_agent_id } of own.flatMap((t) => openBlockers(d, t))) if (assigned_agent_id && assigned_agent_id !== a.id) return { agentId: assigned_agent_id };
  return null;
}

/**
 * Who is asking whom right now, in the order they asked. Whoever asks waits for the answer, so that
 * only the last question of each can be open. Not every question gets an answer: the colleague may
 * fail, or somebody stops whoever asked. No matter, it is over once they stop working, or the turn
 * they asked it in ends.
 */
export function openConsults(d: OfficeData, people: ReadonlyMap<string, PersonModel>): Consult[] {
  const last = new Map<string, Consult>();
  for (const c of Object.values(d.consults)) {
    const other = last.get(c.from_agent_id);
    if (!other || other.asked_at <= c.asked_at) last.set(c.from_agent_id, c);
  }
  const open = [...last.values()].filter((c) => {
    const state = people.get(c.from_agent_id)?.state;
    const turn = d.turns[c.from_agent_id];
    const over = turn && Math.max(turn.started_at, turn.ended_at ?? 0) > c.asked_at;
    return c.answered_at === null && !over && (state === 'working' || state === 'waiting') && people.has(c.to_agent_id);
  });
  return open.sort((a, b) => a.asked_at - b.asked_at);
}

export function consultText(d: OfficeData, c: Consult): string {
  return `${agentName(d, c.from_agent_id)} asked ${agentName(d, c.to_agent_id)}: ${c.question}`;
}

/** How far down the floor the bubble between two heads belongs: over the higher one. */
export const levelOf = (from: Pt, to: Pt): number => Math.min(from[1], to[1]);

/**
 * What the bubble of a question needs, in CSS px. Its button is as large as those have to be (WCAG
 * 2.5.8), and there is a gap of 1 px around it.
 */
const BUBBLE: Size = [26, 26];
/** How far the point that pulls a line up is over the level of the two heads that it joins. */
const PULL = 30;

const round = (v: number) => +v.toFixed(1);
const curve = ([x, y]: Pt, pull: Pt, end: Pt) => `M${round(x)} ${round(y)}Q${pull.map(round).join(' ')} ${end.map(round).join(' ')}`;
/** Where a line begins or ends at a head. */
const crown = ([x, y]: Pt): Pt => [x, y + 4];

/** The line from one head to another, over `level`. */
export const lineToHead = (from: Pt, to: Pt, level: number): string => curve(crown(from), [(from[0] + to[0]) / 2, level - PULL], crown(to));

/** The line from a head to a place of the office, which it reaches from below. */
export const lineToPlace = (from: Pt, to: Pt): string => curve(crown(from), [to[0], (from[1] + to[1]) / 2], to);

/** How an open question is drawn: its dotted line, the middle of its bubble and what that needs. */
export interface ConsultLine {
  readonly path: string;
  readonly bubble: Pt;
  readonly box: Box;
}

/**
 * The line between two heads and the bubble on it, over `level`. Names say what people are doing, so
 * that they are wider than in the drawing: where something is `taken`, the bubble is beside the place
 * it has there, as near as it gets. `px` is a CSS px of the bubble in world px.
 */
export function consultLine(from: Pt, to: Pt, level: number, taken: readonly Box[] = [], px = 1): ConsultLine {
  const [x, y] = [(from[0] + to[0]) / 2, level - 14];
  const bubble = nearestFree([x, y], [BUBBLE[0] * px, BUBBLE[1] * px], taken);
  // The middle of a curve goes half as far as the point that pulls it.
  const pull: Pt = [2 * bubble[0] - x, 2 * bubble[1] - y - PULL + 14];
  return { path: curve(crown(from), pull, crown(to)), bubble, box: boxAt(bubble, BUBBLE, px) };
}

/** What the floor shows, in one line, for whoever does not see it. */
export function floorSummary({ people, desks }: Pick<FloorModel, 'people' | 'desks'>): string {
  return `Office floor with ${people.length} people at ${desks.length} desks`;
}
