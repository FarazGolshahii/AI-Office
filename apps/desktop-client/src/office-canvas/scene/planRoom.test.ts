// @vitest-environment node
// The plan's room, desks and ways (plan P3.11) against `design/Floor.dc.html`: by day its measures and
// its colours, at night the same shapes in Office-Iso's colours.

import type { Graphics } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { VISIBLE_STATES, type VisibleState } from '../../design/status';
import type { FloorLayout, Furniture, FurnitureKind } from '../../protocol';
import { floorLayout } from '../fixtures';
import type { BoardCounts, DeskModel } from '../floorModel';
import { getFloorPalette, getPlanPalette, getStateColors, opaqueOn, parseColor, type FloorMode } from '../palette';
import type { Trip } from '../pathfinding/astar';
import { AVATAR, GRID, planBounds, TILE, wingToCome } from '../planView';
import type { Pt } from '../projection';
import { floorArtboard } from '../testing';
import { CARDS_MAX } from './boardWall';
import { drawing } from './isoBox';
import { drawDesk, drawRoom, drawRoute, drawWork } from './planRoom';
import { LED_BUSY, LED_IDLE } from './racks';
import { drawnBy, type Shape } from './testing';

const MODES: readonly FloorMode[] = ['day', 'night'];
const COUNTS: BoardCounts = { backlog: 4, ready: 2, in_progress: 2, in_review: 2, blocked: 1, done: 5 };
const { html, cols, stateOf } = floorArtboard('live');
const FLOOR = '#F1EEE7';

const drawn = (draw: (g: Graphics) => void): Shape[] => {
  const g = drawing();
  draw(g);
  return drawnBy(g);
};
const round = (v: number) => +v.toFixed(3);
const pointsOf = ({ at }: Shape): Pt[] => Array.from({ length: at.length / 2 }, (_, i) => [at[2 * i], at[2 * i + 1]]);

/** Something that fills a rectangle or a circle: where, how round its corners are, and in which colour. */
interface Filled {
  at: number[];
  r: number;
  css: string;
}
const filled = (at: readonly number[], r: number, css: string): Filled => ({ at: at.map(round), r, css: colour(css) });
/** One way to write a colour, however it is written. */
function colour(css: string, opacity = 1): string {
  const { hex, alpha } = parseColor(css);
  return `#${hex.toString(16).padStart(6, '0')} ${round(alpha * opacity)}`;
}

/** The rectangle that a shape is, before it was turned about its middle by so many degrees. */
function boxOf(shape: Shape, turn = 0): Filled {
  const css = `#${(shape.colour as number).toString(16).padStart(6, '0')} ${round(shape.opacity)}`;
  if (shape.kind === 'ellipse') {
    const [x, y, rx, ry] = shape.at;
    return { at: [x - rx, y - ry, 2 * rx, 2 * ry].map(round), r: rx, css };
  }
  if (shape.kind !== 'polygon') throw new Error(`a ${shape.kind} is no box`);
  const span = (values: number[]): Pt => [Math.min(...values), Math.max(...values)];
  const axes = (points: Pt[]) => [span(points.map(([x]) => x)), span(points.map(([, y]) => y))];
  const [cx, cy] = axes(pointsOf(shape)).map(([from, to]) => (from + to) / 2);
  const [sin, cos] = [Math.sin((-turn * Math.PI) / 180), Math.cos((-turn * Math.PI) / 180)];
  const points = pointsOf(shape).map(([x, y]): Pt => [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos]);
  const [[left, right], [top, bottom]] = axes(points);
  // The upper end of its left edge.
  const r = Math.min(...points.filter(([x]) => x < left + 1e-6).map(([, y]) => y)) - top;
  // A border is drawn along its middle.
  const half = shape.width / 2;
  return { at: [left - half, top - half, right - left + shape.width, bottom - top + shape.width].map(round), r: round(r + half), css };
}

/** The declarations of a CSS text. */
const cssOf = (style: string) => new Map(style.split('; ').map((line) => line.split(/: (.*)/).slice(0, 2) as [string, string]));
const px = (css: Map<string, string>, ...names: string[]) => names.map((name) => parseFloat(css.get(name)!));
/** A box of the artboard's: its fill, and its border if it has one. */
function painted(style: string): Filled[] {
  const css = cssOf(style);
  const [at, [r]] = [px(css, 'left', 'top', 'width', 'height'), px(css, 'border-radius')];
  const edge = css.get('border')?.split(' ')[2];
  return [filled(at, r, css.get('background')!), ...(edge ? [filled(at, r, edge)] : [])];
}

/** The desks of the artboard: each its own style, and those of what is on it. */
const DESKS = [...html.matchAll(/<div style="([^"]*width: 128px; height: 64px[^"]*)">([\s\S]*?)<\/div>/g)].map(([, desk, inside]) => ({
  desk,
  things: [...inside.matchAll(/<span style="([^"]*)"/g)].map(([, style]) => style),
}));
/** Lena sits south of her desk, as everybody does in the office. */
const LENAS = DESKS[2];
/** Somebody in each state. */
const EXAMPLES: Record<VisibleState, string> = { idle: 'lena', working: 'mia', waiting: 'sara', error: 'ravi', paused: 'theo' };

const deskOf = (state: VisibleState | null, papers = 0): Omit<DeskModel, 'id'> => ({ x: 3, y: 5, seat: { x: 4, y: 6.55 }, state, papers });

/** The attributes of all SVG elements of one name in the artboard. */
const svg = (name: string) => [...html.matchAll(new RegExp(`<${name} ([^>]*)>`, 'g'))].map(([, all]) => new Map([...all.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value])));
const RECTS = svg('rect').map((el) => ({ at: ['x', 'y', 'width', 'height'].map((key) => Number(el.get(key) ?? 0)), r: Number(el.get('rx') ?? 0), fill: el.get('fill')!, stroke: el.get('stroke') }));
const CIRCLES = svg('circle').map((el) => ({ at: ['cx', 'cy', 'r'].map((key) => Number(el.get(key))), fill: el.get('fill')! }));
/** The one rectangle of this size. */
const rect = (w: number, h: number) => RECTS.find(({ at }) => at[2] === w && at[3] === h)!;

describe('a desk in the plan', () => {
  it.each(VISIBLE_STATES)('is the artboard’s while somebody there is %s', (state) => {
    const { screen, glow, desk } = stateOf(EXAMPLES[state]);
    /** All of a desk is as opaque as the state says, over the floor. */
    const there = ({ at, r, css }: Filled): Filled => {
      const [hex, alpha] = css.split(' ');
      return { at, r, css: Number(desk) < 1 ? colour(opaqueOn(hex, FLOOR, Number(alpha) * Number(desk))) : css };
    };
    const [monitor, lit, keys] = LENAS.things.map((style) => painted(style.replace(stateOf('lena').screen, screen)));
    // A desk lies at its own place, and so does what is on it.
    const top = painted(LENAS.desk.replace('left: 72px; top: 440px', 'left: 0px; top: 0px'));
    const [shadow, ...rest] = drawn((g) => drawDesk(g, deskOf(state), 'day'));
    const beacon = state === 'error' ? 5 : 0;
    const things = rest.slice(0, rest.length - beacon);
    const lights = things.filter((s) => s.opacity === 0.1);
    expect(things.filter((s) => !lights.includes(s)).map((s) => boxOf(s))).toEqual([...top, ...monitor, ...lit, ...keys].map(there));
    // The shadow of 2 px has soft edges in the drawing: this is where it is half as dark.
    expect(LENAS.desk).toContain('box-shadow: 0 1px 2px rgba(23,24,28,0.06)');
    expect(boxOf(shadow)).toEqual(filled([-0.5, 0.5, 129, 65], 6.5, 'rgba(23,24,28,0.06)'));
    // So has the light of the screen, which is in the colour of the state.
    expect(lights).toHaveLength(glow === 'none' ? 0 : 3);
    for (const light of lights) expect(glow).toContain(`rgba(${[16, 8, 0].map((shift) => ((light.colour as number) >> shift) & 255).join(',')},`);
    // It falls on the desk and the monitor, and not on the screen that it comes from.
    expect(things.slice(3, 3 + lights.length)).toEqual(lights);
    const [reach] = lights.map((light) => boxOf(light).at);
    if (reach) expect(reach).toEqual([31, -0.5, 64, 20]);
  });

  it('has a sign on its corner that whoever works there needs you', () => {
    const sign = drawn((g) => drawDesk(g, deskOf('error'), 'day')).slice(-5);
    // Ravi's desk is at (584, 372).
    const [, x, y, size] = /aria-label="Ravi is stuck[^"]*" style="position: absolute; left: (\d+)px; top: (\d+)px; width: (\d+)px;/.exec(html)!.map(Number);
    expect(boxOf(sign[0])).toEqual({ at: [x - 584, y - 372, size, size], r: size / 2, css: colour('rgba(214,48,48,0.16)') });
    const middle = [x - 584 + size / 2, y - 372 + size / 2];
    expect(html).toMatch(/width: 22px; height: 22px; border-radius: 999px; background: #D63030; box-shadow: 0 0 0 2px #FFFFFF/);
    expect(sign.slice(1, 3).map((s) => boxOf(s))).toEqual([26, 22].map((d, i) => filled([middle[0] - d / 2, middle[1] - d / 2, d, d], d / 2, ['#FFFFFF', '#D63030'][i])));
    // "M6 2.8V6.8M6 9h.01", 14 px of 12, 1.8 wide.
    const at = (v: number) => round(middle[1] + ((v - 6) * 14) / 12);
    expect(sign[3]).toMatchObject({ kind: 'line', width: 2.1, at: [middle[0], expect.closeTo(at(2.8), 1), middle[0], expect.closeTo(at(6.8), 1)] });
    expect(sign[4]).toMatchObject({ kind: 'ellipse', at: [middle[0], expect.closeTo(at(9), 1), 1.05, 1.05], colour: 0xffffff });
  });

  it('has papers on it while tasks wait: two sheets, however many there are', () => {
    const sheets = (papers: number) => drawn((g) => drawDesk(g, deskOf('working', papers), 'day')).slice(drawn((g) => drawDesk(g, deskOf('working'), 'day')).length);
    expect(sheets(0)).toEqual([]);
    expect(sheets(9)).toEqual(sheets(1));
    // Ravi's. In the drawing the monitor is on the other side of the desk: there they lie 18 px higher.
    const theirs = DESKS[5].things.slice(3, 5).flatMap((style) => painted(style));
    expect(sheets(1).map((s, i) => boxOf(s, i < 2 ? -9 : 0))).toEqual(theirs.map(({ at: [x, y, ...size], ...rest }) => ({ at: [x, y + 18, ...size], ...rest })));
    expect(DESKS[5].things[3]).toContain('rotate(-9deg)');
    // They lie on the desk, and not on what else is on it.
    for (const { at } of sheets(1).map((s) => boxOf(s))) expect([at[0] > 0, at[0] + at[2] < 35, at[1] > 14, at[1] + at[3] < 64]).toEqual([true, true, true, true]);
  });

  it('is the outline of a desk and of a chair while nobody works there', () => {
    const shapes = drawn((g) => drawDesk(g, deskOf(null), 'day'));
    const [desk, chair] = [/style="([^"]*width: 128px; height: 64px[^"]*dashed[^"]*)"/, /style="([^"]*width: 40px; height: 40px[^"]*dashed[^"]*)"/].map((find) => cssOf(find.exec(html)![1]));
    const fills = shapes.filter((s) => s.kind === 'polygon').map((s) => boxOf(s));
    expect(fills[0]).toEqual(filled([0, 0, ...px(desk, 'width', 'height')], px(desk, 'border-radius')[0], desk.get('background')!));
    // The chair is a tile east and 1.55 tiles south of the desk's corner.
    expect(fills[1].at).toEqual([TILE - 20, 1.55 * TILE - 20, ...px(chair, 'width', 'height')].map(round));
    const dashes = shapes.filter((s) => s.kind === 'line');
    expect([...new Set(dashes.map((s) => `${s.width}px dashed ${colour(getPlanPalette('day').openEdge)}`))]).toEqual([`1.5px dashed ${colour('#A8A397')}`]);
    expect([desk.get('border'), chair.get('border')]).toEqual(['1.5px dashed #A8A397', '1.5px dashed #A8A397']);
    expect(shapes).toHaveLength(fills.length + dashes.length);
    // Dashes all around, and as much line as there is none.
    const length = (s: Shape) => pointsOf(s).slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - pointsOf(s)[i][0], y - pointsOf(s)[i][1]), 0);
    const around = 2 * (128 + 64) - 8 * 6 + 2 * Math.PI * 6 + 40 * Math.PI;
    expect(dashes.reduce((sum, s) => sum + length(s), 0) / around).toBeCloseTo(0.5, 1);
  });
});

describe('the room in the plan', () => {
  const layout = floorLayout(8);
  const C = getPlanPalette('day');
  const room = drawn((g) => drawRoom(g, layout, 'day'));
  const boxes = room.filter((s) => s.kind === 'polygon' || s.kind === 'ellipse').map((s) => boxOf(s));
  const things = (kind: FurnitureKind) => layout.furniture.filter((f) => f.kind === kind);
  /** The room with nothing in it but what these are. */
  const only = (furniture: Furniture[]) => {
    const [bare, all] = [[], furniture].map((these) => drawn((g) => drawRoom(g, { ...layout, zones: [], furniture: these }, 'day')));
    return all.slice(bare.length);
  };

  it('has the artboard’s floor with its grid, within walls of 8 px', () => {
    const { x, y, w, h } = planBounds(18, 13);
    expect(boxes.slice(0, 2)).toEqual([filled([x, y, w, h], 14, '#2B2D33'), filled([0, 0, 1152, 832], 0, FLOOR)]);
    const section = /<section[^>]*style="([^"]*)"/.exec(html)![1];
    expect(section).toContain(`border-radius: 14px; background-color: ${FLOOR};`);
    expect(section).toContain(`rgba(23,24,28,0.045) 1px, transparent 1px); background-size: ${GRID}px ${GRID}px`);
    const lines = room.slice(2).filter((s) => s.kind === 'line' && s.width === 1);
    expect(lines.map(({ at }) => (at[0] === at[2] ? `x ${at[0]}` : `y ${at[1]}`))).toEqual([
      ...Array.from({ length: 1152 / GRID - 1 }, (_, i) => `x ${GRID * (i + 1)}`),
      ...Array.from({ length: 832 / GRID - 1 }, (_, i) => `y ${GRID * (i + 1)}`),
    ]);
    // They look as they do in the drawing, also where two of them cross.
    expect(new Set(lines.map((s) => `${s.colour} ${s.opacity}`))).toEqual(new Set([`${parseColor(opaqueOn('rgba(23,24,28,0.045)', FLOOR)).hex} 1`]));
    expect(rect(1024, 8)).toMatchObject({ fill: '#2B2D33' });
  });

  it('has the artboard’s zones where the office has them', () => {
    const zone = (kind: string) => layout.zones.find((z) => z.kind === kind)!;
    const at = (kind: string) => [zone(kind).x, zone(kind).y, zone(kind).w, zone(kind).h].map((v) => v * TILE);
    const [ceo, library, aisle, board] = [rect(274, 210), RECTS.filter(({ at }) => at[2] === 274)[1], rect(1008, 64), rect(392, 88)];
    const all = [
      filled(at('CEO_OFFICE'), 0, ceo.fill),
      filled(at('LIBRARY'), 0, library.fill),
      filled(at('SANDBOX'), 0, aisle.fill),
      filled(at('BOARD'), board.r, board.fill),
      filled(at('BOARD'), board.r, board.stroke!),
    ];
    for (const wanted of all) expect(boxes).toContainEqual(wanted);
  });

  it('has a ground for each wing that is there', () => {
    const office = floorLayout(24);
    const grounds = drawn((g) => drawRoom(g, office, 'day')).filter((s) => s.kind === 'polygon').map((s) => boxOf(s));
    const wings = office.zones.filter((z) => z.kind === 'WING').map(({ x, y, w, h }) => filled([x, y, w, h].map((v) => v * TILE), 12, rect(1008, 64).fill));
    expect(wings).toHaveLength(2);
    for (const wing of wings) expect(grounds).toContainEqual(wing);
  });

  it('outlines the wing to come in dashes, around its open desks', () => {
    const next = wingToCome(layout)!;
    const wing = rect(216, 288);
    expect(boxes).toContainEqual(filled([next.x, next.y, next.w, next.h], wing.r, wing.fill));
    const edge = parseColor(wing.stroke!).hex;
    const dashes = room.filter((s) => s.kind === 'line' && s.width === 1.5 && s.colour === edge && pointsOf(s).every(([x, y]) => x > next.x - 1 && y > next.y - 1));
    expect(dashes.length).toBeGreaterThan((next.w + next.h) / 6 - 8);
    const [first] = dashes;
    expect(pointsOf(first).slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - pointsOf(first)[i][0], y - pointsOf(first)[i][1]), 0)).toBeCloseTo(6, 6);
    // An office with a place for everybody has none.
    const full: FloorLayout = { ...layout, desk_slots: layout.desk_slots.filter((s) => s.wing === 0) };
    expect(drawn((g) => drawRoom(g, full, 'day')).filter((s) => s.colour === edge && s.width === 1.5 && s.kind === 'line' && pointsOf(s)[0][0] > next.x)).toEqual([]);
  });

  it('has windows in its north wall, and glass around your office with a door between', () => {
    const [glass, pane] = [rect(184, 8).fill, /<path d="M48 4H232" stroke="([^"]*)" stroke-width="1.5">/.exec(html)![1]];
    const windows = only(things('WINDOW'));
    things('WINDOW').forEach(({ x, w }, i) => {
      expect(boxOf(windows[2 * i])).toEqual(filled([x * TILE, -8, w * TILE, 8], 0, glass));
      const line = [x * TILE + 0.75, -4, (x + w) * TILE - 0.75, -4].map((v) => expect.closeTo(v, 9));
      expect(windows[2 * i + 1]).toEqual({ kind: 'line', at: line, colour: parseColor(pane).hex, opacity: 1, width: 1.5 });
    });
    // The walls of the office are 6 px thick, as in the drawing, and have their middle where they are.
    expect(rect(6, 224).fill).toBe('#2B2D33');
    const walls = only(things('GLASS_WALL')).filter((s) => s.kind === 'polygon').map((s) => boxOf(s));
    expect(walls).toEqual(things('GLASS_WALL').map(({ x, y, w, h }) => filled(w > h ? [x * TILE, (y + h / 2) * TILE - 3, w * TILE, 6] : [(x + w / 2) * TILE - 3, y * TILE, 6, h * TILE], 0, glass)));
    // From the side wall to the front one: a leaf that stands open, and a quarter of a circle.
    const [front, side] = [things('GLASS_WALL').find((f) => f.w > f.h)!, things('GLASS_WALL').find((f) => f.w < f.h)!];
    const [from, to, at] = [(side.x + side.w) * TILE, front.x * TILE, (front.y + front.h / 2) * TILE];
    const lines = only(things('GLASS_WALL')).filter((s) => s.kind === 'line' && s.colour !== parseColor(pane).hex);
    const leaf = lines.filter((s) => s.width === 3);
    expect(leaf).toEqual([{ kind: 'line', at: [from, at, from, at - (to - from)], colour: parseColor('#2B2D33').hex, opacity: 1, width: 3 }]);
    expect(html).toMatch(/<path d="M248 221V173" stroke="#2B2D33" stroke-width="3"/);
    const swing = lines.filter((s) => s.width === 1.5);
    expect(html).toMatch(/stroke="#A8A397" stroke-width="1.5" stroke-dasharray="3 3"/);
    expect(new Set(swing.map((s) => s.colour))).toEqual(new Set([0xa8a397]));
    const far = ([x, y]: Pt) => Math.abs(Math.hypot(x - from, y - at) - (to - from));
    expect(swing.flatMap(pointsOf).filter(([x, y]) => far([x, y]) > 0.1 + 1e-6 || x < from - 1e-6 || y > at + 1e-6)).toEqual([]);
    expect(swing.length).toBe(Math.ceil(((to - from) * Math.PI) / 2 / 6));
    // Without both walls there is no door in them.
    expect(only([front]).filter((s) => s.kind === 'line')).toHaveLength(1);
  });

  it('has the artboard’s plants, papers, books and desks', () => {
    // Its first plant, at (252, 44).
    const [plant] = things('PLANT');
    const [cx, cy] = [(plant.x + plant.w / 2) * TILE, (plant.y + plant.h / 2) * TILE];
    expect(only([plant]).map((s) => boxOf(s))).toEqual(CIRCLES.slice(0, 3).map(({ at: [x, y, r], fill }) => filled([cx + x - 252 - r, cy + y - 44 - r, 2 * r, 2 * r], r, fill)));

    // Two of its three documents, and the lines on them.
    const table = only(things('ROUND_TABLE'));
    const [rectangle, words] = [/<rect x="\d+" y="\d+" width="24" height="32" rx="2" fill="([^"]*)" stroke="([^"]*)"><\/rect>/, /<path d="M\d+ 106h14M\d+ 112h14M\d+ 118h9" stroke="([^"]*)" stroke-width="1.5"/];
    const documents = [...html.matchAll(new RegExp(`<g transform="rotate\\((-?\\d+) \\d+ \\d+\\)">${rectangle.source}${words.source}`, 'g'))];
    expect(documents).toHaveLength(3);
    const sheets = table.filter((s) => s.kind === 'polygon');
    documents.slice(0, 2).forEach(([, turn, fill, stroke], i) => {
      const [paper, edge] = sheets.slice(2 * i, 2 * i + 2).map((s) => boxOf(s, Number(turn)));
      expect([paper.at.slice(2), paper.r, paper.css]).toEqual([[24, 32], 2, colour(fill)]);
      expect(edge).toEqual({ ...paper, css: colour(stroke) });
    });
    const text = table.filter((s) => s.kind === 'line');
    expect(text.map((s) => round(Math.hypot(s.at[2] - s.at[0], s.at[3] - s.at[1])))).toEqual([14, 14, 9, 14, 14, 9]);
    expect(new Set(text.map((s) => `${s.width} ${s.colour}`))).toEqual(new Set([`1.5 ${parseColor(documents[0][4]).hex}`]));
    const turns = text.map((s) => round((Math.atan2(s.at[3] - s.at[1], s.at[2] - s.at[0]) * 180) / Math.PI));
    expect(turns).toEqual(documents.slice(0, 2).flatMap(([, turn]) => Array.from({ length: 3 }, () => Number(turn))));
    // Everything on the table is on it.
    const [, , top] = table.map((s) => s.kind === 'ellipse' && s.at);
    const [tx, ty, r] = top as number[];
    expect([...sheets, ...text].every((s) => pointsOf(s).every(([x, y]) => Math.hypot(x - tx, y - ty) < r))).toBe(true);

    // Books from top to bottom of a shelf: the pattern of the one at the east wall, again and again.
    const [, pattern] = /<pattern id="fl-books-v"[^>]*>([\s\S]*?)<\/pattern>/.exec(html)!;
    const books = [...pattern.matchAll(/x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" rx="1" fill="([^"]*)"/g)].map(([, x, y, w, h, fill]) => ({ at: [x, y, w, h].map(Number), fill }));
    const [shelf] = things('SHELF');
    const [left, upper] = [shelf.x * TILE, shelf.y * TILE];
    const [board, edge, ...row] = only([shelf]).map((s) => boxOf(s));
    expect([board, edge]).toEqual([filled([left, upper, 22, shelf.h * TILE], 3, '#FFFFFF'), filled([left, upper, 22, shelf.h * TILE], 3, '#D2CDC1')]);
    const fits = (y: number, h: number) => y + h < shelf.h * TILE - 1;
    expect(row).toEqual(books.flatMap(({ at: [x, y, w, h], fill }) => [0, 30, 60, 90].filter((down) => fits(y + down, h)).map((down) => filled([left + x, upper + y + down, w, h], 1, fill))));

    // Your desk, with two screens side by side.
    const [yours] = things('CEO_DESK');
    const desk = only([yours]).map((s) => boxOf(s));
    expect(desk[1]).toEqual(filled([yours.x * TILE, yours.y * TILE, 128, 64], 6, '#FFFFFF'));
    const lit = desk.filter((s) => s.at[2] === 40 || s.at[2] === 48);
    expect(lit.map((s) => s.css)).toEqual(['#23252B', '#5374DF', '#23252B', '#8F6BE3'].map((css) => colour(css)));
  });

  // The artboard has none of these: they look like its chairs and monitors.
  it('has the sofa, the lamp and the racks of the room, too', () => {
    const [, soft, edge] = /<circle cx="820" cy="76" r="9" fill="([^"]*)" stroke="([^"]*)">/.exec(html)!;
    const place = ({ x, y, w, h }: Furniture) => [x, y, w, h].map((v) => v * TILE);
    const [sofa] = things('SOFA');
    const [x, y, w, h] = place(sofa);
    const [body, border, middle, back, ...more] = only([sofa]);
    expect([boxOf(body), boxOf(border), more]).toEqual([filled([x, y, w, h], 10, soft), filled([x, y, w, h], 10, edge), []]);
    // Two seats, and a back along both.
    expect([middle.at[0], middle.at[2]]).toEqual([x + w / 2, x + w / 2]);
    expect([back.at[1] === back.at[3], back.at[1] > middle.at[3], (back.at[2] - back.at[0]) / w > 0.75]).toEqual([true, true, true]);
    expect([middle, back].map((s) => [s.width, s.colour])).toEqual([[1.5, parseColor(edge).hex], [1.5, parseColor(edge).hex]]);

    const lamp = only(things('LAMP').slice(0, 1)).map((s) => boxOf(s));
    expect(lamp.map(({ at, css }) => [at[2], css])).toEqual([[28, colour(edge)], [26, colour(soft)], [8, colour(edge)]]);

    for (const rack of things('RACK')) {
      const [left, upper, wide, high] = place(rack);
      const [front, , ...vents] = only([rack]);
      expect(boxOf(front)).toEqual(filled([left, upper, wide, high], 4, C.monitor));
      expect(vents).toHaveLength(4);
      for (const { at, colour: css } of vents) expect([at[0] - left, left + wide - at[2], at[1] === at[3], css]).toEqual([10, expect.closeTo(10, 9), true, parseColor(C.off).hex]);
    }
  });

  // "on the exact same FloorLayout": whatever the engine puts somewhere is drawn there.
  it.each([8, 16, 24, 32])('draws everything on the tiles it stands on, with %i people', (staff) => {
    const office = floorLayout(staff);
    const empty = { ...office, zones: [], desk_slots: [] };
    const ground = drawn((g) => drawRoom(g, { ...empty, furniture: [] }, 'day')).length;
    const wrong: string[] = [];
    let seen = 0;
    for (const f of office.furniture) {
      if (f.kind === 'DESK' || f.kind === 'CHAIR') continue;
      const shapes = drawn((g) => drawRoom(g, { ...empty, furniture: [f] }, 'day')).slice(ground);
      if (!shapes.length) wrong.push(`${f.id} is missing`);
      seen++;
      // Light and shadow fall beside things, glass is thicker than it is in the room, and the wall is
      // 8 px deep. The board hangs on its wall, and here it lies in its zone.
      const { x: left, y: top, w: width, h: height } = f.kind === 'SPRINT_BOARD' ? office.zones.find((z) => z.kind === 'BOARD')! : f;
      const [x, y, w, h] = [left, top, width, height].map((v) => v * TILE);
      const room = f.kind === 'WINDOW' ? 8 : f.kind === 'CEO_DESK' ? 8 : f.kind === 'GLASS_WALL' ? 3 : 1.5;
      for (const s of shapes) {
        const { at } = s.kind === 'line' ? { at: [Math.min(s.at[0], s.at[2]), Math.min(s.at[1], s.at[3]), Math.abs(s.at[2] - s.at[0]), Math.abs(s.at[3] - s.at[1])] } : boxOf(s);
        if (at[0] < x - room || at[1] < y - room || at[0] + at[2] > x + w + room || at[1] + at[3] > y + h + room) wrong.push(`${f.id}: ${at.map(round)} is not in ${[x, y, w, h].map(round)}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(seen).toBeGreaterThan(15);
    const { x, y, w, h } = planBounds(office.tiles_w, office.tiles_h);
    expect(boxOf(drawn((g) => drawRoom(g, office, 'day'))[0]).at).toEqual([x, y, w, h]);
  });

  it('looks at night as Office-Iso does, in the same shapes', () => {
    const night = drawn((g) => drawRoom(g, layout, 'night'));
    expect(night.map(({ kind, at, width }) => ({ kind, at, width }))).toEqual(room.map(({ kind, at, width }) => ({ kind, at, width })));
    const [N, iso] = [getPlanPalette('night'), getFloorPalette('night')];
    expect([N.floor, N.desk, N.paper, N.monitor]).toEqual([iso.floor, iso.deskTop, iso.paper, iso.mon]);
    expect(night.filter((s, i) => s.colour === room[i].colour && s.opacity === room[i].opacity).length).toBeLessThan(night.length / 10);
    // Each state has its light.
    for (const mode of MODES)
      for (const state of VISIBLE_STATES.filter((s) => s !== 'paused')) {
        const lit = drawn((g) => drawDesk(g, deskOf(state), mode)).map((s) => s.colour);
        expect(lit).toEqual(expect.arrayContaining([getStateColors(mode)[state].ring, getStateColors(mode)[state].scr].map((css) => parseColor(css).hex)));
      }
  });

  it('has a colour for everything', () => {
    for (const mode of MODES) for (const css of Object.values(getPlanPalette(mode)).flat(2)) expect(() => parseColor(css as string)).not.toThrow();
    expect(Object.keys(getPlanPalette('night'))).toEqual(Object.keys(C));
  });
});

describe('work in the plan', () => {
  const layout = floorLayout(8);
  const work = (counts: BoardCounts, busy = 0) => drawn((g) => drawWork(g, layout, counts, busy, 'day'));
  const NONE: BoardCounts = { backlog: 0, ready: 0, in_progress: 0, in_review: 0, blocked: 0, done: 0 };
  const cards = (counts: BoardCounts) => work(counts).filter((s) => s.kind === 'polygon');

  it('has the cards of each column on the board, in the artboard’s colours', () => {
    const board = layout.furniture.find((f) => f.kind === 'SPRINT_BOARD')!;
    expect(cards(NONE)).toEqual([]);
    const all = cards(COUNTS);
    // A card is its fill and its edge.
    const columns = cols.flatMap(({ bg, bd, bars }, i) => bars.map(() => ({ i, css: [bg, bd].map((css) => colour(css)) })));
    expect(Array.from({ length: all.length / 2 }, (_, n) => [boxOf(all[2 * n]).css, boxOf(all[2 * n + 1]).css])).toEqual(columns.map(({ css }) => css));
    // Columns go along the wall as they do in the room, and cards away from it, without touching.
    const boxes = all.filter((_, n) => n % 2 === 0).map((s) => boxOf(s).at);
    boxes.forEach(([x, y, w, h], n) => {
      expect([x > 12, x + w < 4 + 47, y >= board.y * TILE, y + h <= (board.y + board.h) * TILE]).toEqual([true, true, true, true]);
      const after = boxes[n + 1];
      if (!after) return;
      if (columns[n + 1].i === columns[n].i) expect([after[1], after[0] - x - w > 1]).toEqual([y, true]);
      else expect([after[1] + after[3] < y, after[0]]).toEqual([true, boxes[0][0]]);
    });
    // The head of each column is on the board whether there are cards or not.
    const heads = drawn((g) => drawRoom(g, layout, 'day')).filter((s) => s.kind === 'polygon').map((s) => boxOf(s)).filter(({ at }) => at[0] === 8 && at[2] === 4);
    expect(heads.map((s) => s.css)).toEqual(cols.map(({ head }) => colour(head)));
    boxes.forEach(([, y, , h], n) => expect(heads[columns[n].i].at).toEqual([8, y, 4, h]));
  });

  it(`shows ${CARDS_MAX} cards in a column at most`, () => {
    expect(cards({ ...NONE, done: 99 })).toEqual(cards({ ...NONE, done: CARDS_MAX }));
    expect(cards({ ...NONE, done: CARDS_MAX })).toHaveLength(2 * CARDS_MAX);
  });

  it('has a light on each rack that says whether something runs there', () => {
    const lights = (busy: number) => work(NONE, busy).map((s) => s.colour);
    const [on, off] = [LED_BUSY, LED_IDLE].map((css) => parseColor(css).hex);
    expect([0, 1, 2, 3].map(lights)).toEqual([[off, off], [on, off], [on, on], [on, on]]);
    const racks = layout.furniture.filter((f) => f.kind === 'RACK');
    work(NONE).forEach((s, i) => {
      const [x, y, w, h] = boxOf(s).at.map((v) => v / TILE);
      expect([x > racks[i].x, y > racks[i].y, x + w < racks[i].x + racks[i].w, y + h < racks[i].y + racks[i].h]).toEqual([true, true, true, true]);
    });
  });

  it('is nothing in an office without a board and racks', () => {
    expect(drawn((g) => drawWork(g, { ...layout, furniture: [] }, COUNTS, 2, 'day'))).toEqual([]);
  });
});

describe('a way in the plan', () => {
  // Mia's on the artboard, from her chair to the board: "M481 531H392V256H648V284", dots of 2.5 px.
  const [, points] = /<path d="(M481 531H392V256H648V284)" fill="none" stroke="#2F55D4" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="0.1 7">/.exec(html)!;
  const way: Pt[] = [[481, 531], [392, 531], [392, 256], [648, 256], [648, 284]];
  const trip = (stops: readonly Pt[]): Trip => ({
    stops: [...stops, [0, 0] as Pt].map(([x, y], i) => ({ tile: i, x: x / TILE, y: y / TILE, arrive: i, leave: i })),
    goal: stops.length - 1,
  });

  it('is dotted as on the artboard, from the edge of a seat to a chevron', () => {
    expect(points).toBe('M481 531H392V256H648V284');
    const shapes = drawn((g) => drawRoute(g, trip(way), 'day'));
    const dots = shapes.filter((s) => s.kind === 'ellipse');
    const lengths = way.slice(1).map(([x, y], i) => Math.hypot(x - way[i][0], y - way[i][1]));
    const total = lengths.reduce((a, b) => a + b);
    const at = (s: number): Pt => {
      let [rest, leg] = [s, 0];
      while (rest > lengths[leg]) rest -= lengths[leg++];
      return [0, 1].map((axis) => way[leg][axis] + ((way[leg + 1][axis] - way[leg][axis]) * rest) / lengths[leg]) as unknown as Pt;
    };
    // Every 7.1 px, but not on the token of whoever sets out and not on the tip.
    const all = Array.from({ length: Math.ceil(total / 7.1) }, (_, i) => at(i * 7.1));
    const wanted = all.filter(([x, y]) => Math.hypot(x - 481, y - 531) > AVATAR / 2 && Math.hypot(x - 648, y - 284) > 5);
    expect(dots.map((s) => s.at.map(round))).toEqual(wanted.map(([x, y]) => [round(x), round(y), 1.25, 1.25]));
    expect(all.length - wanted.length).toBeGreaterThan(3);
    // "M642 280 648 289 654 280": that points 5 px past the end of its line.
    const [, chevron, stroke] = /<path d="M(642 280 648 289 654 280)" fill="none" stroke="([^"]*)" stroke-width="2"/.exec(html)!;
    const line = shapes.filter((s) => s.kind === 'line');
    expect(line).toEqual([{ kind: 'line', at: chevron.split(' ').map((v, i) => expect.closeTo(Number(v) - (i % 2 ? 5 : 0), 9)), colour: parseColor(stroke).hex, opacity: 1, width: 2 }]);
    expect(new Set(shapes.map((s) => s.colour))).toEqual(new Set([parseColor(getFloorPalette('day').path).hex]));
  });

  it('ends where it leads, and not where they go afterwards', () => {
    const shapes = drawn((g) => drawRoute(g, trip([[100, 100], [100, 300]]), 'night'));
    expect(shapes.every((s) => pointsOf(s).slice(0, s.kind === 'line' ? 3 : 1).every(([x, y]) => x >= 93 && x <= 107 && y > 100 && y <= 300))).toBe(true);
    expect(new Set(shapes.map((s) => s.colour))).toEqual(new Set([parseColor(getFloorPalette('night').path).hex]));
  });
});
