// @vitest-environment node
// The dotted way of a walk (plan P3.7), against the one in `design/Office-Iso.dc.html`.

import { describe, expect, it } from 'vitest';
import type { FloorMode } from '../palette';
import type { Trip } from '../pathfinding/astar';
import { project, type Pt } from '../projection';
import { artboardParts } from '../testing';
import { Route, routePictures } from './routes';
import { difference, moved, NONE, paintedBy, printsOf, shapesOf, shownBy, type Shape } from './testing';

const MODES: readonly FloorMode[] = ['day', 'night'];

/** A trip along these places and home again by another way. */
function trip(...way: Pt[]): Trip {
  const stops = [...way, [0, 0], way[0]].map(([x, y], i) => ({ tile: i, x, y, arrive: i, leave: i }));
  return { stops, goal: way.length - 1 };
}

describe.each(MODES)('a route by %s', (mode) => {
  const pictures = routePictures(mode);
  const shapes = shapesOf(pictures);
  const prints = printsOf(pictures);
  const shown = (route: Route) => shownBy(route.node, shapes);
  const drawn = (...way: Pt[]) => {
    const route = new Route(prints);
    route.show(trip(...way), mode);
    return shown(route);
  };
  const dotsOf = (all: readonly Shape[]) => all.filter((s) => s.kind === 'ellipse');

  it('is dotted as in the drawing, in dots of 2.5 px, with a chevron at its end', () => {
    const [line, arrow] = artboardParts('live', mode).dec.slice(6, 8);
    // A dash of 0.1 px with round ends is a dot.
    const dots = paintedBy([line]).map(({ at: [x, y], colour, opacity }): Shape => ({ kind: 'ellipse', at: [x + 0.04, y + 0.02, 1.25, 1.25], colour, opacity, width: 0 }));
    expect(dots).toHaveLength(10);
    // The drawing's chevron points 0.03 tiles past the end of its line.
    const [from, to] = [project(7.72, 10.95), project(7.75, 10.95)];
    const chevron = paintedBy([arrow]).map((s) => moved(s, to[0] - from[0], to[1] - from[1]));
    expect(difference(drawn([10, 10.95], [7.75, 10.95]), [...dots, ...chevron])).toEqual(NONE);
  });

  it('goes around corners without losing its rhythm, and ends beside the colleague', () => {
    const way: Pt[] = [[10, 10.15], [8.5, 10.5], [8.5, 7.5], [4.5, 7.5]];
    const all = drawn(...way);
    // As far apart along the way as anywhere: 9.1 px.
    const line = way.map(([x, y]) => project(x, y));
    const lengths = line.slice(1).map(([x, y], i) => Math.hypot(x - line[i][0], y - line[i][1]));
    const wrong: number[][] = [];
    dotsOf(all).forEach(({ at: [x, y] }, i) => {
      let [s, leg] = [i * 9.1, 0];
      while (s > lengths[leg]) s -= lengths[leg++];
      const t = s / lengths[leg];
      const at = [0, 1].map((axis) => line[leg][axis] + (line[leg + 1][axis] - line[leg][axis]) * t);
      if (Math.hypot(x - at[0], y - at[1]) > 1e-6) wrong.push([i, x, y]);
    });
    expect(wrong).toEqual([]);
    expect(dotsOf(all)).toHaveLength(Math.ceil(lengths.reduce((a, b) => a + b) / 9.1));
    const [{ at }] = all.filter((s) => s.kind === 'line');
    expect(at.slice(2, 4)).toEqual(line[3]);
    // Its arms point back along the last leg, 0.3 tiles, and 0.19 to each side.
    expect(at.slice(0, 2).map((v) => +v.toFixed(6))).toEqual(project(4.8, 7.31).map((v) => +v.toFixed(6)));
    expect(at.slice(4).map((v) => +v.toFixed(6))).toEqual(project(4.8, 7.69).map((v) => +v.toFixed(6)));
  });

  it('is gone when nobody walks, and used again for the next one', () => {
    const [short, long]: Pt[][] = [[[10, 10.15], [9.5, 11.5]], [[4, 6.55], [4.5, 7.5], [13.5, 7.5]]];
    const route = new Route(prints);
    expect(shown(route)).toEqual([]);
    route.show(trip(...long), mode);
    const things = route.node.children.length;
    for (const way of [short, long, short]) {
      route.show(null, mode);
      expect(shown(route)).toEqual([]);
      route.show(trip(...way), mode);
      expect(shown(route)).toEqual(drawn(...way));
      expect(route.node.children).toHaveLength(things);
    }
  });

  it('takes the colour of another theme with it', () => {
    const way = trip([10, 10.15], [9.5, 11.5]);
    const route = new Route(prints);
    route.show(way, mode === 'day' ? 'night' : 'day');
    const before = shown(route).filter((s) => s.kind === 'line');
    route.show(way, mode);
    const after = shown(route).filter((s) => s.kind === 'line');
    expect(after).toEqual(drawn([10, 10.15], [9.5, 11.5]).filter((s) => s.kind === 'line'));
    expect(after[0].colour).not.toBe(before[0].colour);
  });

  it('handles degenerate trips without throwing or emitting NaN vertices', () => {
    const route = new Route(prints);
    route.show({ stops: [{ tile: 0, x: 5, y: 5, arrive: 0, leave: 0 }], goal: 0 }, mode);
    expect(route.node.visible).toBe(false);
    route.show(
      {
        stops: [
          { tile: -1, x: 5, y: 5, arrive: 0, leave: 0 },
          { tile: 0, x: 5, y: 5, arrive: 100, leave: 500 },
        ],
        goal: 1,
      },
      mode,
    );
    expect(shown(route).filter((s) => s.kind === 'line')).toEqual([]);
  });
});
