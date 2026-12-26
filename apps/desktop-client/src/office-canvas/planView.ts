// The office from straight above (plan P3.11): the measures of the Floor artboard. A square of its
// grid is 32 px and a desk is 128 × 64 px, so a tile of the office is two squares wide and two high.
// Pure maths, as `projection.ts` is for the isometric view: no DOM, no PixiJS.

import type { Agent, FloorLayout } from '../protocol';
import { shortRole } from '../stores/selectors';
import { boxAt, type Box, type Size } from './boxes';
import type { DeskModel, PersonModel } from './floorModel';
import { whereabouts, type HitTarget } from './hitTest';
import type { Errand, NameLevel, NameText, Spot, SpotKind } from './overlayModel';
import { packetTone, type Walker } from './pathfinding/walker';
import { ROOM_H, ROOM_W, type Bounds, type Outline, type Projection, type Pt } from './projection';

/** A square of the drawn grid, and a tile of the office, in world px. */
export const GRID = 32;
export const TILE = 2 * GRID;
/** The outer walls stand around the tiles. */
export const PLAN_WALL = 8;
/** Somebody is a round token, this wide from edge to edge, and an empty chair is a round outline. */
export const AVATAR = 46;
export const CHAIR = 40;
/** A token is at least so wide on the screen, in CSS px. */
export const AVATAR_MIN = 26;

/** Tile coordinates to world px, and back. */
const project = (x: number, y: number): Pt => [x * TILE, y * TILE];
const unproject = (wx: number, wy: number): Pt => [wx / TILE, wy / TILE];

/** The floor and the walls around it. A smaller layout still has a room of the base size. */
export function planBounds(tilesW: number, tilesH: number): Bounds {
  const [w, h] = project(Math.max(tilesW, ROOM_W), Math.max(tilesH, ROOM_H));
  return { x: -PLAN_WALL, y: -PLAN_WALL, w: w + 2 * PLAN_WALL, h: h + 2 * PLAN_WALL };
}

export const PLAN: Projection = { room: planBounds(ROOM_W, ROOM_H), project, unproject };

const DESK: Outline = [project(0, 0), project(2, 0), project(2, 1), project(0, 1)];
const CORNERS = 32;
const TOKEN: Outline = Array.from({ length: CORNERS }, (_, i): Pt => {
  const turn = (2 * Math.PI * i) / CORNERS;
  return [(AVATAR / 2) * Math.cos(turn), (AVATAR / 2) * Math.sin(turn)];
});

/** Somebody, wherever they are: tokens lie over desks. */
export function planPersonTarget(id: string, x: number, y: number): HitTarget {
  return { kind: 'agent', id, k: 1, at: project(x, y), outlines: [TOKEN] };
}

/** The desk at tile (x, y). */
export function planDeskTarget(kind: HitTarget['kind'], id: string, x: number, y: number): HitTarget {
  return { kind, id, k: 0, at: project(x, y), outlines: [DESK] };
}

/** The middle of somebody's token, wherever they are right now. */
export function tokenAt(person: Pick<PersonModel, 'at' | 'desk'>, walker: Walker | undefined): Pt {
  const { x, y } = whereabouts(person, walker);
  return project(x, y);
}

/**
 * How much of a token there is to see. People fade from one place to another: from the one they
 * leave first, and then into the other.
 */
export const presence = (walker: Walker | undefined): number => (walker ? Math.abs(2 * walker.away - 1) : 1);

/** Half as wide as a token is, if a CSS px is `px` world px. */
const reach = (px: number) => Math.max(AVATAR, AVATAR_MIN * px) / 2;
/** Free space between a token and its name, in CSS px. */
const NAME_GAP = 4;

/**
 * What the token there covers, and its name, if that is so large and there is room for it. Names hang
 * below. Whoever stands at the board has theirs beside them: it would hide the board.
 */
export function tokenBoxes({ desk }: Pick<PersonModel, 'desk'>, [x, y]: Pt, px: number, [width, height]: Size, level: NameLevel): Box[] {
  const [half, w, h] = [reach(px), width * px, height * px];
  const token: Box = [x - half, y - half, x + half, y + half];
  if (level !== 'tag') return [token];
  const next = half + NAME_GAP * px;
  return [token, desk === null ? [x + next, y - h / 2, x + next + w, y + h / 2] : [x - w / 2, y + next, x + w / 2, y + next + h]];
}

/** What a parcel's card takes up beside a token at most, in CSS px. */
const CARD_ROOM = 226;

/** Whether somebody has their card on the left: there is no room for it before the east wall. */
export function cardTurns([x]: Pt, px: number, tilesW: number): boolean {
  const wall = Math.max(tilesW, ROOM_W) * TILE;
  return x > wall / 2 && x + reach(px) + CARD_ROOM * px > wall;
}

/**
 * What a name says in the plan: who somebody is, always, and what they carry. The office calls that
 * "Bug report · TSK-108 → Ravi".
 */
export function planText(a: Agent, errand: Errand): NameText {
  const [what, ...which] = errand?.label.split(' · ') ?? [];
  return {
    name: a.name,
    role: shortRole(a),
    bubble: null,
    parcel: errand ? { what, which: which.join(' · ') || null, tone: packetTone(errand) } : null,
  };
}

/** The middle of the papers on a desk. A packet lands there. */
export const papersAt = ({ x, y }: Pick<DeskModel, 'x' | 'y'>): Pt => [x * TILE + 20, y * TILE + 39.5];
/** The middle of the number of tasks that wait there, on the corner of its papers. */
export const queueAt = ({ x, y }: Pick<DeskModel, 'x' | 'y'>): Pt => [x * TILE + 30.5, y * TILE + 29.5];
/** The middle of the sign over the desk of somebody who is stuck, on its other corner. */
export const beaconAt = ({ x, y }: Pick<DeskModel, 'x' | 'y'>): Pt => [(x + 2) * TILE - 4, y * TILE + 4];
/** How wide that is, in world px, and at least on the screen: one can press it (WCAG 2.5.8). */
export const BEACON = 34;
export const BEACON_MIN = 24;
/** What it covers, if a CSS px is `px` world px. */
export const beaconBox = (desk: Pick<DeskModel, 'x' | 'y'>, px: number): Box => boxAt(beaconAt(desk), [BEACON, BEACON], Math.max(1, (BEACON_MIN * px) / BEACON));

/** An open desk has room for "Open desk" on a floor of this size, in CSS px per world px. */
export const WORDS_FROM = 0.66;

/** The middle of an open desk. */
export const planHireAt = ({ x, y }: Pick<DeskModel, 'x' | 'y'>): Pt => project(x + 1, y + 0.5);

/**
 * From where the office has a spot to where its chip is, in tiles. You sit south of your desk as
 * everybody does. The others are at the west wall and have the lower left corner of their chip there:
 * over the sprint board, over the shelves, and to the right of the racks.
 */
const CHIP_AT: Readonly<Record<SpotKind, Pt>> = {
  YOUR_DESK: [0.3, 0.75],
  SPRINT_BOARD: [-0.5, -1.83],
  LIBRARY: [-0.5, -1.6],
  SANDBOX: [1.3, 0.5],
};

export function planSpotAt({ kind, x, y }: Pick<Spot, 'kind' | 'x' | 'y'>): Pt {
  const [dx, dy] = CHIP_AT[kind];
  return project(x + dx, y + dy);
}

/**
 * How far right of that corner the line of whoever waits comes to a chip from below, in CSS px. The
 * racks' chip makes room for the sprint board's the more, the smaller the floor is (plan-view.css).
 * Here the line reaches it on every floor.
 */
const UNDER_CHIP = 60;

/**
 * Where the line of whoever waits for a place ends, if a CSS px of its chip is `px` world px: at the
 * lower edge of that, or in the middle of your token, which hides it.
 */
export function planLineEnd(spot: Pick<Spot, 'kind' | 'x' | 'y'>, px: number): Pt {
  const [x, y] = planSpotAt(spot);
  return [spot.kind === 'YOUR_DESK' ? x : x + UNDER_CHIP * px, y];
}

/** Free space around the desks of a wing to come, in world px: more above them, for its name. */
const WING_ROOM = { side: 36, top: 56, bottom: 24 };
/** From a corner of a wing to its name, in world px. */
const WING_NAME: Pt = [12, 12];

/** The wing that comes next: its open desks with their chairs. Null if the office has none. */
export function wingToCome({ wings, desk_slots }: Pick<FloorLayout, 'wings' | 'desk_slots'>): Bounds | null {
  const slots = desk_slots.filter((slot) => slot.wing > wings);
  if (!slots.length) return null;
  const [left, top] = project(Math.min(...slots.map((s) => s.x)), Math.min(...slots.map((s) => s.y)));
  const [right, seat] = project(Math.max(...slots.map((s) => s.x)) + 2, Math.max(...slots.map((s) => s.seat.y)));
  const { side, top: above, bottom: below } = WING_ROOM;
  return { x: left - side, y: top - above, w: right - left + 2 * side, h: seat + CHAIR / 2 + below - (top - above) };
}

/** The name of a wing, and how much room it has, in world px. */
export interface WingName {
  readonly name: string;
  /** Its lower left corner, or the upper left one of the wing to come: there is no desk above it. */
  readonly at: Pt;
  readonly coming: boolean;
  readonly width: number;
}

/** The names of all wings, the one to come last. */
export function wingNames(layout: Pick<FloorLayout, 'zones' | 'wings' | 'desk_slots' | 'furniture'>): WingName[] {
  const [dx, dy] = WING_NAME;
  const names = layout.zones
    .filter((zone) => zone.kind === 'WING')
    .map(({ label, x, y, w, h }): WingName => ({ name: label, at: [x * TILE + dx, (y + h) * TILE - dy], coming: false, width: w * TILE - 2 * dx }));
  const next = wingToCome(layout);
  if (!next) return names;
  const at: Pt = [next.x + dx, next.y + dy];
  // Beside the base room one of its plants stands above the desks.
  const beside = layout.furniture.filter((f) => f.x * TILE > at[0] && f.y * TILE < next.y + WING_ROOM.top && (f.y + f.h) * TILE > next.y);
  const right = Math.min(next.x + next.w - dx, ...beside.map((f) => f.x * TILE));
  return [...names, { name: 'Expansion wing', at, coming: true, width: right - at[0] }];
}
