// @vitest-environment node
// The plan on the canvas (plan P3.11): it draws what has changed and nothing else, and never because
// somebody walks.

import { Graphics } from 'pixi.js';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { officeScene } from '../fixtures';
import { floorModel, type FloorModel } from '../floorModel';
import type { FloorMode } from '../palette';
import type { Walker, WalkPhase } from '../pathfinding/walker';
import { PLAN } from '../planView';
import { drawing } from './isoBox';
import { drawDesk, drawRoom, drawRoute, drawWork } from './planRoom';
import { PlanScene } from './planScene';
import { drawnBy, type Shape } from './testing';

const NOW = Date.UTC(2026, 0, 5, 9);
const office = (scene: Parameters<typeof officeScene>[0], desks = 8, mode: FloorMode = 'day', hires: number[] = []) =>
  floorModel(officeScene(scene, desks, NOW, hires), { mode, perspective: 'plan', selectedId: null, reducedMotion: false });

/** How often something was drawn anew. */
let drawings: MockInstance<Graphics['clear']>;
beforeEach(() => {
  drawings = vi.spyOn(Graphics.prototype, 'clear');
});
afterEach(() => {
  drawings.mockRestore();
});
const drawnAnew = (change: () => void): number => {
  drawings.mockClear();
  change();
  return drawings.mock.calls.length;
};

const alone = (draw: (g: Graphics) => void): Shape[] => {
  const g = drawing();
  draw(g);
  return drawnBy(g);
};
/** What the scene shows, part by part. Desks are where they stand. */
function shown(scene: PlanScene) {
  const [room, work, places, ways] = scene.node.children;
  const at = ({ x, y }: { x: number; y: number }) => `${x} ${y}`;
  return {
    room: drawnBy(room),
    work: drawnBy(work),
    desks: new Map(places.children.map((desk) => [at(desk.position), drawnBy(desk)])),
    ways: ways.children.filter((way) => way.visible).map((way) => drawnBy(way)),
  };
}
/** What it has to show. */
const wanted = ({ layout, mode, board, runnersBusy, desks }: FloorModel) => ({
  room: alone((g) => drawRoom(g, layout, mode)),
  work: alone((g) => drawWork(g, layout, board, runnersBusy, mode)),
  desks: new Map(desks.map((desk) => [PLAN.project(desk.x, desk.y).join(' '), alone((g) => drawDesk(g, desk, mode))])),
  ways: [],
});

const open = (model: FloorModel): PlanScene => {
  const scene = new PlanScene();
  scene.show(model);
  return scene;
};
/** Somebody in the middle of a trip of their own. */
const walker = (phase: WalkPhase = 'out', fade = false): Walker =>
  ({ phase, fade, trip: { stops: [[4, 6.55], [4.5, 8.5], [9.5, 8.5], [4, 6.55]].map(([x, y], i) => ({ tile: i, x, y, arrive: i, leave: i })), goal: 2 } }) as unknown as Walker;

describe('the plan', () => {
  it('is hidden until somebody wants to see it, and PixiJS goes through it only when it changes', () => {
    const { node } = new PlanScene();
    expect([node.visible, node.isRenderGroup]).toEqual([false, true]);
  });

  it.each(['kickoff', 'live', 'tap', 'frozen', 'done'] as const)('shows room, board and desks of the office: %s', (scene) => {
    for (const mode of ['day', 'night'] as const) {
      const model = office(scene, 8, mode);
      expect(shown(open(model))).toEqual(wanted(model));
    }
  });

  it('shows the same whatever it has shown before', () => {
    const all = [office('live'), office('done', 16, 'night'), office('kickoff'), office('frozen', 24), office('tap', 9, 'night'), office('done', 32)];
    const used = new PlanScene();
    const wrong: string[] = [];
    all.forEach((from, i) =>
      all.forEach((to, k) => {
        used.show(from);
        used.show(to);
        const [is, should] = [shown(used), wanted(to)];
        if (JSON.stringify([is.room, is.work, [...is.desks].sort()]) !== JSON.stringify([should.room, should.work, [...should.desks].sort()])) wrong.push(`${i} → ${k}`);
      }),
    );
    expect(wrong).toEqual([]);
  });

  it('draws only what is another picture now', () => {
    const live = office('live');
    const scene = open(live);
    const change = (over: Partial<FloorModel>) => drawnAnew(() => scene.show({ ...live, ...over }));
    const desks = (id: string, over: object) => live.desks.map((desk) => (desk.id === id ? { ...desk, ...over } : desk));
    expect(change({})).toBe(0);
    // Who is selected and who is where does not concern it, and neither does the time.
    expect(change({ people: [], reducedMotion: true })).toBe(0);
    expect(change({ desks: desks('B1', { state: 'idle' }) })).toBe(1);
    expect(change({})).toBe(1);
    // Two sheets lie on a desk whether one task waits there or many. The overlay says how many.
    expect([change({ desks: desks('B1', { papers: 7 }) }), change({ desks: desks('B1', { papers: 0 }) }), change({})]).toEqual([0, 1, 1]);
    expect(change({ board: { ...live.board, done: 0 } })).toBe(1);
    expect(change({ board: { ...live.board, done: 0 }, runnersBusy: 2 })).toBe(1);
    // Room, board and ten desks.
    expect(change({ mode: 'night' })).toBe(12);
  });

  it('draws anew whatever the office puts somewhere else', () => {
    const live = office('live');
    const { layout } = live;
    const scene = open(live);
    /** What it draws for this, and then for the office as it was. */
    const change = (over: Partial<FloorModel>) => {
      const model = { ...live, ...over };
      const there = drawnAnew(() => scene.show(model));
      expect(shown(scene)).toEqual(wanted(model));
      return [there, drawnAnew(() => scene.show(live))];
    };
    const desk = (x: number, seat: number) => ({ desks: live.desks.map((d) => (d.id === 'B1' ? { ...d, x: d.x + x, seat: { ...d.seat, x: d.seat.x + seat } } : d)) });
    expect(change({ layout: { ...layout, zones: layout.zones.map((z) => (z.kind === 'LIBRARY' ? { ...z, h: 3 } : z)) } })).toEqual([1, 1]);
    // The cards go with their board.
    expect(change({ layout: { ...layout, furniture: layout.furniture.map((f) => (f.kind === 'SPRINT_BOARD' ? { ...f, y: f.y + 1 } : f)) } })).toEqual([2, 2]);
    expect(change({ layout: { ...layout, desk_slots: layout.desk_slots.filter((slot) => slot.wing === 0) } })).toEqual([1, 1]);
    expect(change(desk(0, 0.5))).toEqual([1, 1]);
    // A desk that takes its chair along is the same picture at another place.
    expect(change(desk(0.5, 0.5))).toEqual([0, 0]);
  });

  it('draws a desk for somebody who is hired, and the room only for a new wing', () => {
    const scene = open(office('done', 9));
    // Ben's desk was an open one.
    expect(drawnAnew(() => scene.show(office('done', 9, 'day', [NOW])))).toBe(1);
    const [before, after] = [office('done', 16), office('done', 17)];
    scene.show(before);
    // Eight more desks. One of the two that were to come has somebody now, and two others are to come.
    const added = after.desks.filter((desk) => !before.desks.some((old) => old.id === desk.id)).length;
    const changed = after.desks.filter((desk) => before.desks.some((old) => old.id === desk.id && old.state !== desk.state)).length;
    expect(added + changed).toBe(9);
    expect(drawnAnew(() => scene.show(after))).toBe(1 + added + changed);
    expect(shown(scene)).toEqual(wanted(after));
  });

  it('gives back the desks of a wing that is taken down', () => {
    const scene = open(office('done', 16));
    const [, , places] = scene.node.children;
    const all = [...places.children];
    scene.show(office('done', 8));
    expect(places.children).toHaveLength(10);
    expect(all.filter((desk) => desk.destroyed)).toHaveLength(8);
  });
});

describe('ways in the plan', () => {
  it('are there while somebody is on their way to a colleague, and only then', () => {
    const scene = open(office('done'));
    const [mia, nora] = [walker(), walker()];
    expect([scene.update([]), scene.update([mia]), scene.update([mia]), scene.update([mia, nora])]).toEqual([false, true, false, true]);
    const way = alone((g) => drawRoute(g, mia.trip, 'day'));
    expect(shown(scene).ways).toEqual([way, way]);
    for (const phase of ['waiting', 'burst', 'pause', 'home', 'stopped'] as const) {
      expect([scene.update([{ ...mia, phase }]), shown(scene).ways]).toEqual([true, []]);
      expect(scene.update([{ ...mia, phase }])).toBe(false);
      scene.update([mia, nora]);
    }
    // Whoever fades over to a colleague does not take any way.
    scene.update([]);
    expect([scene.update([walker('out', true)]), shown(scene).ways]).toEqual([false, []]);
  });

  it('are drawn once each, and again only in the colours of another theme', () => {
    const scene = open(office('done'));
    const going = [walker(), walker(), walker()];
    expect(drawnAnew(() => scene.update(going))).toBe(3);
    // Wherever they are by now.
    expect(drawnAnew(() => scene.update(going.map((w) => ({ ...w, x: 1, y: 1, walked: 0.5 }))))).toBe(0);
    expect(drawnAnew(() => scene.show(office('done')))).toBe(0);
    scene.show(office('done', 8, 'night'));
    const night = alone((g) => drawRoute(g, going[0].trip, 'night'));
    expect(shown(scene).ways).toEqual([night, night, night]);
    // The next one is drawn in them from the start.
    scene.update([]);
    scene.update([walker()]);
    expect(shown(scene).ways).toEqual([night]);
  });

  it('take over the drawings of those that are over', () => {
    const scene = open(office('done'));
    const [, , , ways] = scene.node.children;
    for (let round = 0; round < 20; round++) {
      scene.update([walker(), walker()]);
      expect(shown(scene).ways).toHaveLength(2);
      if (round % 3 === 0) scene.update([]);
    }
    expect(ways.children).toHaveLength(2);
  });
});
