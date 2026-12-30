// @vitest-environment node
// The room of plan P3.3 against `design/Office-Iso.dc.html`: shape by shape, colour by colour.

import { Container } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import type { BoardColumn } from '../../design/status';
import { drawnLayout } from '../fixtures';
import { getFloorPalette, opaqueOn, parseColor, type FloorMode } from '../palette';
import { contains, project } from '../projection';
import { artboardParts, artboardTables } from '../testing';
import { BoardWall } from './boardWall';
import { RackLeds } from './racks';
import { roomKey, scenePictures, slabShadow } from './room';
import { difference, drawnBy, paintedBy } from './testing';

const MODES: readonly FloorMode[] = ['day', 'night'];
const BOARD: Record<BoardColumn, number> = { backlog: 4, ready: 2, in_progress: 2, in_review: 2, blocked: 1, done: 6 };
/** What stands in the drawn room, in the order the artboard's script makes it, and which of our pictures shows it. */
const STANDING: readonly (readonly string[])[] = [
  ['rack-1'],
  ['rack-2'],
  ['plant-1'],
  [],
  [],
  ['glass-side'],
  ['ceo-desk'],
  ['ceo-desk-chair'],
  ['glass-front', 'glass-door'],
  ['shelf-1'],
  ['shelf-2'],
  ['table'],
  ['sofa'],
  ['lamp'],
];

function drawn(layout: ReturnType<typeof drawnLayout>, mode: FloorMode) {
  const pictures = new Map(scenePictures(layout, mode).map((p) => [p.id, p]));
  return (id: string) => {
    const node = new Container();
    for (const part of pictures.get(id)?.parts ?? []) node.addChild(part());
    return drawnBy(node);
  };
}

describe.each(MODES)('the room by %s', (mode) => {
  const layout = drawnLayout();
  const parts = artboardParts('live', mode);
  const picture = drawn(layout, mode);
  const C = getFloorPalette(mode);

  it('is Office-Iso’s: slab, floor, grid, light, rug, walls, windows and board', () => {
    const wall = new BoardWall();
    wall.show(layout.furniture.find((f) => f.kind === 'SPRINT_BOARD'), BOARD, C);
    const ours = [...drawnBy(slabShadow(layout, mode)), ...picture('room'), ...drawnBy(wall.node)];
    // Of what lies on the floor, the first six are the room's; halos and routes follow.
    const theirs = paintedBy([...parts.base, ...parts.dec.slice(0, 6), ...parts.wl]);
    // The grid is one translucent path in the drawing. Ours is opaque and looks the same.
    const grid = parseColor(artboardTables(mode).C.grid as string);
    const opaque = parseColor(opaqueOn(C.grid, C.floor)).hex;
    const wanted = theirs.map((s) => (s.kind === 'line' && s.colour === grid.hex && s.opacity === grid.alpha ? { ...s, colour: opaque, opacity: 1 } : s));
    expect(wanted.filter((s) => s.colour === opaque)).toHaveLength(17 + 12);
    expect(difference(ours, wanted)).toEqual({ extra: [], missing: [] });
  });

  it.each(STANDING.map((ids, i) => [ids.join(' and '), ids, i] as const).filter(([name]) => name))('has the drawing’s %s', (_, ids, i) => {
    const ours = ids.flatMap(picture);
    if (i < 2) {
      const { x, y } = layout.furniture.find((f) => f.id === ids[0])!;
      const leds = new RackLeds(i, x, y);
      leds.setRunners(1);
      ours.push(...drawnBy(leds.node));
    }
    expect(difference(ours, paintedBy(parts.objs[i].sh))).toEqual({ extra: [], missing: [] });
  });

  it('includes Window 4 sunlight patch inside the room outline and hashes furniture order-independently', () => {
    const room = scenePictures(layout, mode).find((p) => p.id === 'room')!;
    expect(contains(room.outline!, ...project(14.4 + 2.6 + 1.5, 2.7))).toBe(true);
    const reversed = { ...layout, furniture: [...layout.furniture].reverse(), zones: [...layout.zones].reverse() };
    expect(roomKey(reversed, mode)).toBe(roomKey(layout, mode));
  });
});
