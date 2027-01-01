// @vitest-environment node
// The painter's order of plan P3.4 and §1.5: everything on the floor is sorted by one number, the
// sum of its place along x and y. Here that is held against the exact rule, at every place somebody
// can walk to, in offices with up to three wings.

import { describe, expect, it } from 'vitest';
import type { FloorLayout, FloorPoint } from '../../protocol';
import { floorLayout } from '../fixtures';
import { beside, dockAt, tileCentre, walkGrid } from '../pathfinding/grid';
import { depthKey } from '../projection';
import { random } from '../testing';
import { Workplace } from './desks';
import { Prints } from './prints';
import { scenePictures } from './room';

/** What part of the floor something stands on, and its key. */
interface Thing {
  name: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  k: number;
}

/** Half of a person: with their arms, Office-Iso's figures are 31 px wide. */
const PERSON = 15.5 / 72;
/** Half of a chair. */
const CHAIR = 0.28;
const NEAR = 1e-9;

const around = (name: string, { x, y }: FloorPoint, r: number, k = depthKey(x, y)): Thing => ({ name, x0: x - r, y0: y - r, x1: x + r, y1: y + r, k });

/**
 * The exact rule for two upright things: -1 if `a` is behind `b`, 1 if it is in front of it. 0 if
 * they are beside each other on the screen, where their order does not matter; null if they stand in
 * one another, where there is none.
 */
function order(a: Thing, b: Thing): -1 | 0 | 1 | null {
  if (a.x1 - a.y0 <= b.x0 - b.y1 + NEAR || b.x1 - b.y0 <= a.x0 - a.y1 + NEAR) return 0;
  if (a.x1 <= b.x0 + NEAR || a.y1 <= b.y0 + NEAR) return -1;
  if (b.x1 <= a.x0 + NEAR || b.y1 <= a.y0 + NEAR) return 1;
  return null;
}

/** Everything that stands in an office, with people at all of its desks or at none. */
function standing(layout: FloorLayout, busy: boolean): Thing[] {
  const furniture = scenePictures(layout, 'day').flatMap(({ id, stands }) =>
    stands.map(({ x, y, w, d, bias }): Thing => ({ name: id, x0: x, y0: y, x1: x + w, y1: y + d, k: depthKey(x + w / 2, y + d / 2) + (bias ?? 0) })),
  );
  const desks = layout.desk_slots.flatMap(({ id, x, y, seat }): Thing[] => {
    const place = new Workplace(new Prints());
    place.show({ id, x, y, seat, state: busy ? 'idle' : null, papers: 0 });
    const desk = { name: 'desk', x0: x, y0: y, x1: x + 2, y1: y + 1, k: place.desk.k };
    return place.chair.node.visible ? [desk, around(`chair ${id}`, seat, CHAIR, place.chair.k)] : [desk];
  });
  return [...furniture, ...desks, around('Scrum Master', layout.board_station, PERSON)];
}

/** Every way somebody can take: from a tile to the next, and from their own place to the tiles beside it. */
function ways(layout: FloorLayout, busy: boolean): { whose: string; from: FloorPoint; to: FloorPoint }[] {
  const grid = walkGrid(layout);
  const places = [...(busy ? layout.desk_slots.map(({ id, seat }) => ({ whose: `chair ${id}`, at: seat })) : []), { whose: 'Scrum Master', at: layout.board_station }];
  const docks = places.map(({ whose, at }) => ({ whose, dock: dockAt(grid, at) }));
  // Nobody walks where somebody else sits. Your own chair is kept free, too.
  const open = grid.open.slice();
  for (const { tiles } of [dockAt(grid, layout.ceo_desk), ...docks.map((d) => d.dock)]) for (const tile of tiles) open[tile] = 0;
  const steps = grid.next.flatMap((next, tile) => next.filter((n) => n > tile && open[tile] && open[n]).map((n) => ({ whose: '', from: tileCentre(grid, tile), to: tileCentre(grid, n) })));
  return [...steps, ...docks.flatMap(({ whose, dock }) => beside(grid, dock, open).map((n) => ({ whose, from: { x: dock.x, y: dock.y }, to: tileCentre(grid, n) })))];
}

describe('the painter’s order', () => {
  it.each([0, 1, 2, 3])('is right for everything that stands in an office with %i wings', (wings) => {
    const layout = floorLayout(8 + 8 * wings);
    expect(layout.wings).toBe(wings);
    for (const busy of [true, false]) {
      const things = standing(layout, busy);
      const wrong: string[] = [];
      let pairs = 0;
      things.forEach((a, i) => {
        for (const b of things.slice(i + 1)) {
          const rule = order(a, b);
          if (rule !== 0) pairs++;
          if (rule === null || (rule !== 0 && rule !== Math.sign(a.k - b.k))) wrong.push(`${a.name} / ${b.name}`);
        }
      });
      expect(wrong).toEqual([]);
      expect(pairs).toBeGreaterThan(50);
    }
  });

  // Acceptance of #7: "Correct painter's-order depth sorting for seated agents, Scrum Master at the
  // board, and walking agents passing behind/in front of desks."
  it.each([0, 1, 2, 3])('is right for whoever walks, wherever they go, with %i wings', (wings) => {
    const layout = floorLayout(8 + 8 * wings);
    for (const busy of [true, false]) {
      const things = standing(layout, busy);
      const wrong = new Set<string>();
      let [places, before, behind] = [0, 0, 0];
      for (const { whose, from, to } of ways(layout, busy)) {
        for (let i = 0; i <= 20; i++) {
          const at = { x: from.x + ((to.x - from.x) * i) / 20, y: from.y + ((to.y - from.y) * i) / 20 };
          const walker = around('walker', at, PERSON);
          places++;
          for (const thing of things) {
            const rule = order(walker, thing);
            // Whoever gets up from their chair, or steps away from the board, starts in their own place.
            if (rule === 0 || thing.name === whose) continue;
            if (rule === null || rule !== Math.sign(walker.k - thing.k)) wrong.add(`${thing.name} at ${at.x.toFixed(2)}, ${at.y.toFixed(2)}`);
            else if (rule < 0) behind++;
            else before++;
          }
        }
      }
      expect([...wrong]).toEqual([]);
      expect(places).toBeGreaterThan(4000 * (wings + 1));
      expect(Math.min(before, behind)).toBeGreaterThan(places);
    }
  });

  it('is right for two people anywhere, however close they pass', () => {
    const next = random(31);
    const wrong: Thing[][] = [];
    let pairs = 0;
    for (let i = 0; i < 200_000; i++) {
      const [a, b] = [0, 1].map(() => around('walker', { x: next() * 2, y: next() * 2 }, PERSON));
      const rule = order(a, b);
      if (!rule) continue;
      pairs++;
      if (rule !== Math.sign(a.k - b.k)) wrong.push([a, b]);
    }
    expect(wrong).toEqual([]);
    expect(pairs).toBeGreaterThan(20_000);
  });
});
