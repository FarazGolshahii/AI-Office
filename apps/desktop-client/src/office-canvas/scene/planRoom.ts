// The office from above without its people (plan P3.11): floor, walls, zones, furniture and desks in
// the shapes of the Floor artboard, standing where the office's own floor plan puts them. What that
// does not have is not drawn: the band of a corridor, stools, or the arm of your desk, which would
// stand where people walk. They are plain drawings in world px: nothing has to be baked before the
// plan can be shown.

import type { Graphics } from 'pixi.js';
import { BOARD_COLUMNS } from '../../design/status';
import type { FloorLayout, Furniture, FurnitureKind, ZoneKind } from '../../protocol';
import type { BoardCounts, DeskModel } from '../floorModel';
import { getFloorPalette, getPlanPalette, getStateColors, opaqueOn, type FloorMode, type PlanPalette } from '../palette';
import type { Trip } from '../pathfinding/astar';
import { AVATAR, CHAIR, GRID, PLAN, PLAN_WALL, planBounds, TILE, wingToCome } from '../planView';
import type { Outline, Pt } from '../projection';
import { CARDS_MAX, columnSpan } from './boardWall';
import { DIM } from './desks';
import { dashes, fill, lines, outlined, oval } from './isoBox';
import { LED_BUSY, LED_IDLE } from './racks';

type Colours = Readonly<PlanPalette>;
type Rect = readonly [x: number, y: number, w: number, h: number];

const { project } = PLAN;
const DESK: Rect = [0, 0, ...project(2, 1)];
/** Your two screens. */
const YOUR_SCREENS = ['#5374DF', '#8F6BE3'];

/** The tiles something stands on, in world px. */
const area = ({ x, y, w, h }: Pick<Furniture, 'x' | 'y' | 'w' | 'h'>): Rect => [...project(x, y), ...project(w, h)];
const middle = ([x, y, w, h]: Rect): Pt => [x + w / 2, y + h / 2];

/** An arc is drawn in straight lines, which stay this close to it, in world px. */
const TRUE = 0.1;

/** An arc from one angle to another, in quarter turns from the east by way of the south. */
function arc([cx, cy]: Pt, r: number, from: number, to: number): Pt[] {
  const steps = Math.ceil((Math.abs(to - from) * Math.PI) / 4 / Math.acos(1 - TRUE / r));
  return Array.from({ length: steps + 1 }, (_, i): Pt => {
    const turn = ((from + ((to - from) * i) / steps) * Math.PI) / 2;
    return [cx + r * Math.cos(turn), cy + r * Math.sin(turn)];
  });
}

/** A rectangle, and one with round corners, from the upper left clockwise. */
const square = ([x, y, w, h]: Rect): Pt[] => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];
const rounded = ([x, y, w, h]: Rect, r: number): Pt[] => [
  ...arc([x + r, y + r], r, 2, 3),
  ...arc([x + w - r, y + r], r, 3, 4),
  ...arc([x + w - r, y + h - r], r, 0, 1),
  ...arc([x + r, y + h - r], r, 1, 2),
];

/** Something turned about a point by so many degrees, clockwise. */
function turned(points: Outline, [cx, cy]: Pt, degrees: number): Pt[] {
  const [sin, cos] = [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)];
  return points.map(([x, y]) => [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos]);
}

/** A box with a border of 1 px, as in CSS. */
function plate(g: Graphics, [x, y, w, h]: Rect, r: number, css: string, edge: string, turn = 0): void {
  const at = middle([x, y, w, h]);
  fill(g, [turned(rounded([x, y, w, h], r), at, turn)], css);
  outlined(g, turned(rounded([x + 0.5, y + 0.5, w - 1, h - 1], r - 0.5), at, turn), edge, 1);
}

/** How thick a dashed line is. */
const DASHED = 1.5;

/** The dashed edge of something that is not there yet. */
const dashed = (g: Graphics, outline: Outline, edge: string, dash: Pt): void => lines(g, dashes([...outline, outline[0]], ...dash), edge, DASHED);

/** The top of a desk, on its shadow. */
function top(g: Graphics, [x, y, w, h]: Rect, css: string, edge: string, shadow: string): void {
  fill(g, [rounded([x - 0.5, y + 0.5, w + 1, h + 1], 6.5)], shadow);
  plate(g, [x, y, w, h], 6, css, edge);
}

/** A monitor, and its screen with the light that it throws on what is around it. */
function monitor(g: Graphics, [x, y, w, h]: Rect, css: string, screen: string, light: string | null): void {
  fill(g, [rounded([x, y, w, h], 3)], css);
  const [sx, sy, sw, sh] = [x + 4, y + 2.5, w - 8, 4];
  for (const by of light ? [8, 5, 2] : []) fill(g, [rounded([sx - by, sy - by, sw + 2 * by, sh + 2 * by], by + 2)], light!, 0.1);
  fill(g, [rounded([sx, sy, sw, sh], 2)], screen);
}

/** Glass with the line of its pane, along the wall that it is in. */
function glass(g: Graphics, [x, y, w, h]: Rect, C: Colours): void {
  const [cx, cy] = middle([x, y, w, h]);
  const [rx, ry] = w >= h ? [w / 2 - 0.75, 0] : [0, h / 2 - 0.75];
  fill(g, [square([x, y, w, h])], C.glass);
  lines(g, [[[cx - rx, cy - ry], [cx + rx, cy + ry]]], C.pane, 1.5);
}

/** A document with three lines on it. */
function sheet(g: Graphics, [x, y]: Pt, turn: number, C: Colours): void {
  const at: Rect = [x, y, 24, 32];
  plate(g, at, 2, C.paper, C.paperEdge, turn);
  const text = [14, 14, 9].map((length, i): Pt[] => [
    [x + 5, y + 8 + 6 * i],
    [x + 5 + length, y + 8 + 6 * i],
  ]);
  lines(g, text.map((line) => turned(line, middle(at), turn)), C.ink, 1.5);
}

/** What the zones are filled with. The others have nothing of their own. */
const ZONES: Partial<Record<ZoneKind, (g: Graphics, at: Rect, C: Colours) => void>> = {
  CEO_OFFICE: (g, at, C) => fill(g, [square(at)], C.ceo),
  LIBRARY: (g, at, C) => fill(g, [square(at)], C.library),
  SANDBOX: (g, at, C) => fill(g, [square(at)], C.zone),
  WING: (g, at, C) => fill(g, [rounded(at, 12)], C.zone),
  BOARD: (g, at, C) => plate(g, at, 10, C.board, C.boardEdge),
};

/** The board lies on the floor at the foot of its wall, and the heads of its columns are at the wall. */
const BOARD = { x: 4, depth: 47, head: 8, cards: 14.4, card: 5, step: 7.4 };

/** What stands in the room, kind by kind. Desks and chairs are not in here: they belong to people. */
const FURNITURE: Partial<Record<FurnitureKind, (g: Graphics, at: Rect, C: Colours, f: Furniture) => void>> = {
  WINDOW: (g, [x, , w], C) => glass(g, [x, -PLAN_WALL, w, PLAN_WALL], C),

  GLASS_WALL: (g, at, C) => {
    const [, , w, h] = at;
    const [cx, cy] = middle(at);
    glass(g, w >= h ? [cx - w / 2, cy - 3, w, 6] : [cx - 3, cy - h / 2, 6, h], C);
  },

  SPRINT_BOARD: (g, [, y, , h], C, f) => {
    plate(g, [BOARD.x, y, BOARD.depth, h], 6, C.desk, C.paperEdge);
    C.columns.forEach(([head], i) => {
      const [from, to] = columnSpan(f, i);
      fill(g, [rounded([BOARD.head, from * TILE, 4, (to - from) * TILE], 2)], head);
    });
  },

  RACK: (g, [x, y, w, h], C) => {
    plate(g, [x, y, w, h], 4, C.monitor, C.off);
    const vents = [0, 1, 2, 3].map((i): Pt[] => [
      [x + 10, y + 12 + 6 * i],
      [x + w - 10, y + 12 + 6 * i],
    ]);
    lines(g, vents, C.off, 1.5);
  },

  // As deep as in the drawing. The rest of its tiles is where one stands in front of it.
  SHELF: (g, [x, y, , h], C) => {
    plate(g, [x, y, 22, h], 3, C.desk, C.deskEdge);
    const books = [
      [3, 2, 16, 7],
      [3, 11, 14, 6],
      [2, 19, 17, 8],
    ];
    books.forEach(([dx, dy, w, d], colour) => {
      const row = Array.from({ length: Math.ceil(h / 30) }, (_, i) => dy + 30 * i).filter((at) => at + d < h - 1);
      fill(g, row.map((at) => rounded([x + dx, y + at, w, d], 1)), C.books[colour]);
    });
  },

  ROUND_TABLE: (g, at, C) => {
    const [cx, cy] = middle(at);
    oval(g, [cx, cy + 1], [40.5, 40.5], C.shadow);
    oval(g, [cx, cy], [40, 40], C.deskEdge);
    oval(g, [cx, cy], [39, 39], C.desk);
    sheet(g, [cx - 27, cy - 17], -6, C);
    sheet(g, [cx + 3, cy - 14], 4, C);
  },

  SOFA: (g, [x, y, w, h], C) => {
    plate(g, [x, y, w, h], 10, C.soft, C.softEdge);
    const seams: Pt[][] = [
      [[x + w / 2, y + 6], [x + w / 2, y + h - 16]],
      [[x + 10, y + h - 14], [x + w - 10, y + h - 14]],
    ];
    lines(g, seams, C.softEdge, 1.5);
  },

  LAMP: (g, at, C) => {
    oval(g, middle(at), [14, 14], C.softEdge);
    oval(g, middle(at), [13, 13], C.soft);
    oval(g, middle(at), [4, 4], C.softEdge);
  },

  PLANT: (g, at, C) => {
    const [cx, cy] = middle(at);
    oval(g, [cx, cy], [13, 13], C.leaf);
    oval(g, [cx - 6, cy - 4], [6, 6], C.leaf2);
    oval(g, [cx + 6, cy + 4], [5, 5], C.leaf2);
  },

  CEO_DESK: (g, [x, y], C) => {
    top(g, [x, y, DESK[2], DESK[3]], C.desk, C.deskEdge, C.shadow);
    YOUR_SCREENS.forEach((css, i) => monitor(g, [x + 12 + 56 * i, y + 5, 48, 9], C.monitor, css, css));
  },
};

/** The way into your office: a door that stands open, between its two glass walls. */
function door(g: Graphics, furniture: readonly Furniture[], C: Colours): void {
  const walls = furniture.filter((f) => f.kind === 'GLASS_WALL');
  const [front, side] = [walls.find((f) => f.w >= f.h), walls.find((f) => f.w < f.h)];
  if (!front || !side) return;
  const [x, y] = project(side.x + side.w, front.y + front.h / 2);
  const width = front.x * TILE - x;
  lines(g, dashes(arc([x, y], width, 4, 3), 3, 3), C.door, DASHED);
  lines(g, [[[x, y], [x, y - width]]], C.wall, 3);
}

/** Everything that stays as it is while people work. */
export function drawRoom(g: Graphics, layout: FloorLayout, mode: FloorMode): void {
  const C = getPlanPalette(mode);
  const { x, y, w, h } = planBounds(layout.tiles_w, layout.tiles_h);
  const [right, bottom] = [x + w - PLAN_WALL, y + h - PLAN_WALL];
  fill(g, [rounded([x, y, w, h], 14)], C.wall);
  fill(g, [square([0, 0, right, bottom])], C.floor);
  const grid: Pt[][] = [];
  for (let at = GRID; at < right; at += GRID) grid.push([[at, 0.5], [at, bottom - 0.5]]);
  for (let at = GRID; at < bottom; at += GRID) grid.push([[0.5, at], [right - 0.5, at]]);
  // Opaque, or one would see where two lines cross.
  lines(g, grid, opaqueOn(C.grid, C.floor), 1);
  for (const zone of layout.zones) ZONES[zone.kind]?.(g, area(zone), C);
  const next = wingToCome(layout);
  if (next) {
    const wing = rounded([next.x, next.y, next.w, next.h], 12);
    fill(g, [wing], C.wing);
    dashed(g, wing, C.wingEdge, [6, 6]);
  }
  door(g, layout.furniture, C);
  for (const f of layout.furniture) FURNITURE[f.kind]?.(g, area(f), C, f);
}

/** What people change in the room: the cards on the board, and the light of each busy rack. */
export function drawWork(g: Graphics, layout: FloorLayout, counts: BoardCounts, runnersBusy: number, mode: FloorMode): void {
  const { columns } = getPlanPalette(mode);
  const board = layout.furniture.find((f) => f.kind === 'SPRINT_BOARD');
  if (board) {
    BOARD_COLUMNS.forEach(({ key }, i) => {
      const [from, to] = columnSpan(board, i);
      const [, card, edge] = columns[i];
      for (let n = 0; n < Math.min(CARDS_MAX, counts[key]); n++) plate(g, [BOARD.cards + n * BOARD.step, from * TILE, BOARD.card, (to - from) * TILE], 1.5, card, edge);
    });
  }
  const racks = layout.furniture.filter((f) => f.kind === 'RACK').map(area);
  racks.forEach(([x, y, w, h], i) => oval(g, [x + w - 12, y + h - 10], [3.5, 3.5], i < runnersBusy ? LED_BUSY : LED_IDLE));
}

/**
 * A desk with its upper left corner at (0, 0): somebody's, with whatever is on it, or the outline of
 * one that nobody works at, and of its chair. The sign over a desk that needs you is not in here:
 * one can press it, so it is a button.
 */
export function drawDesk(g: Graphics, { x, y, seat, state, papers }: Omit<DeskModel, 'id'>, mode: FloorMode): void {
  const C = getPlanPalette(mode);
  if (state === null) {
    fill(g, [rounded(DESK, 6)], C.open);
    // Both borders are inside of what they are around, as in CSS.
    const [, , w, h] = DESK;
    dashed(g, rounded([DASHED / 2, DASHED / 2, w - DASHED, h - DASHED], 6 - DASHED / 2), C.openEdge, [5, 5]);
    dashed(g, arc(project(seat.x - x, seat.y - y), (CHAIR - DASHED) / 2, 0, 4).slice(1), C.openEdge, [5, 5]);
    return;
  }
  const { ring, scr } = getStateColors(mode)[state];
  const on = state !== 'paused';
  // Everything by itself, as if the desk were one picture: nothing shows through what lies on it.
  const there = (css: string) => (on ? css : opaqueOn(css, C.floor, DIM));
  top(g, DESK, there(C.desk), there(C.deskEdge), C.shadow);
  // The artboard counts from inside of the desk's border.
  monitor(g, [36, 6, 56, 9], there(C.monitor), on ? scr : there(C.off), on ? ring : null);
  plate(g, [46, 45, 36, 10], 2, there(C.key), there(C.keyEdge));
  if (papers > 0) {
    plate(g, [11, 29, 15, 19], 2, there(C.paper), there(C.paperEdge), -9);
    plate(g, [14, 31, 15, 19], 2, there(C.paper), there(C.paperEdge));
  }
}

/** The way of somebody who brings a colleague something: dots from their seat, and a chevron. */
export function drawRoute(g: Graphics, trip: Trip, mode: FloorMode): void {
  const { path } = getFloorPalette(mode);
  const way = trip.stops.slice(0, trip.goal + 1).map(({ x, y }) => project(x, y));
  const [start, before, end] = [way[0], way[way.length - 2], way[way.length - 1]];
  const far = ([x, y]: Pt, [fromX, fromY]: Pt) => Math.hypot(x - fromX, y - fromY);
  // It begins at the edge of their seat, and the last dot keeps off the tip.
  const dots = dashes(way, 0.1, 7).map(([dot]) => dot).filter((dot) => far(dot, start) > AVATAR / 2 && far(dot, end) > 5);
  for (const dot of dots) oval(g, dot, [1.25, 1.25], path);
  const length = far(end, before);
  const [dx, dy] = [(end[0] - before[0]) / length, (end[1] - before[1]) / length];
  const arm = (side: number): Pt => [end[0] - 9 * dx - side * dy, end[1] - 9 * dy + side * dx];
  lines(g, [[arm(6), end, arm(-6)]], path, 2);
}
