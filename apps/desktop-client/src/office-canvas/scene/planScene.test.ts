// @vitest-environment node
// The plan on the canvas (plan P3.11): it draws what has changed and nothing else, and never because
// somebody walks.

import { Graphics, type Container } from 'pixi.js';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { officeScene } from '../fixtures';
import { floorModel, type FloorModel } from '../floorModel';
import { parseColor, type FloorMode } from '../palette';
import { BURST_MS, type Walker, type WalkPhase } from '../pathfinding/walker';
import { papersAt, PLAN } from '../planView';
import { burstAt } from '../signals';
import { SPECKS } from './avatars';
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
  const [room, work, places, ways, bursts] = scene.node.children;
  const at = ({ x, y }: { x: number; y: number }) => `${x} ${y}`;
  const seen = (node: Container) => node.children.filter((child) => child.visible) as Container[];
  return {
    room: drawnBy(room),
    work: drawnBy(work),
    desks: new Map(places.children.map((desk) => [at(desk.position), seen(desk).map((part) => ({ share: part.alpha, scale: part.scale.x, drawn: drawnBy(part) }))])),
    ways: seen(ways).map((way) => drawnBy(way)),
    bursts: seen(bursts),
  };
}
/** What it has to show. */
const wanted = ({ layout, mode, board, runnersBusy, desks }: FloorModel) => ({
  room: alone((g) => drawRoom(g, layout, mode)),
  work: alone((g) => drawWork(g, layout, board, runnersBusy, mode)),
  desks: new Map(desks.map((desk) => [PLAN.project(desk.x, desk.y).join(' '), [{ share: 1, scale: 1, drawn: alone((g) => drawDesk(g, desk, mode)) }]])),
  ways: [],
  bursts: [],
});

const open = (model: FloorModel): PlanScene => {
  const scene = new PlanScene();
  scene.show(model);
  return scene;
};
/**
 * The next frame, with everybody's desk where it belongs unless it is said to be coming in. The floor
 * has its walkers in a map, whose values one can go through once.
 */
const update = (scene: PlanScene, walkers: Walker[], arriving: Readonly<Record<string, number>> = {}) => scene.update(walkers.values(), (desk) => arriving[desk] ?? 1);
/** Somebody in the middle of a trip of their own. */
const walker = (phase: WalkPhase = 'out', fade = false, over: Partial<Walker> = {}): Walker =>
  ({ phase, fade, since: 0, x: 9.5, y: 8.5, walk: { toAgentId: 'ravi', to: { x: 7, y: 10.15 } }, ...over, trip: { stops: [[4, 6.55], [4.5, 8.5], [9.5, 8.5], [4, 6.55]].map(([x, y], i) => ({ tile: i, x, y, arrive: i, leave: i })), goal: 2 } }) as unknown as Walker;

describe('the plan', () => {
  it('is hidden until somebody wants to see it, and PixiJS goes through it only when it changes', () => {
    const { node } = new PlanScene();
    expect([node.visible, node.isRenderGroup]).toEqual([false, true]);
    // Not through room and desks either when somebody sets out or a packet lands.
    const [room, work, places, ways, bursts] = node.children;
    expect([room, work, places, ways, bursts].map((part) => part.isRenderGroup)).toEqual([false, false, false, true, true]);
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
    const desk = (id: string, x: number, seat: number) => ({ desks: live.desks.map((d) => (d.id === id ? { ...d, x: d.x + x, seat: { ...d.seat, x: d.seat.x + seat } } : d)) });
    expect(change({ layout: { ...layout, zones: layout.zones.map((z) => (z.kind === 'LIBRARY' ? { ...z, h: 3 } : z)) } })).toEqual([1, 1]);
    // The cards go with their board.
    expect(change({ layout: { ...layout, furniture: layout.furniture.map((f) => (f.kind === 'SPRINT_BOARD' ? { ...f, y: f.y + 1 } : f)) } })).toEqual([2, 2]);
    expect(change({ layout: { ...layout, desk_slots: layout.desk_slots.filter((slot) => slot.wing === 0) } })).toEqual([1, 1]);
    // Where somebody works, one sees them and not their chair.
    expect([change(desk('E1', 0, 0.5)), change(desk('B1', 0, 0.5))]).toEqual([[1, 1], [0, 0]]);
    // A desk that takes its chair along is the same picture at another place.
    expect([change(desk('E1', 0.5, 0.5)), change(desk('B1', 0.5, 0.5))]).toEqual([[0, 0], [0, 0]]);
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
    const drawings = all.flatMap((desk) => desk.children as Graphics[]).map((g) => [g, g.context] as const);
    scene.show(office('done', 8));
    expect(places.children).toHaveLength(10);
    expect(all.filter((desk) => desk.destroyed)).toHaveLength(8);
    // PixiJS keeps what a drawing is made of, unless it is told not to.
    const gone = drawings.filter(([g]) => g.destroyed);
    expect([gone.length, gone.filter(([, context]) => !context.destroyed).length]).toEqual([16, 0]);
  });

  // Plan P3.8: "a new desk fades and scales in". So it does in the room.
  it('lets a new desk come in where the outline of an open one was, from its middle', () => {
    for (const mode of ['day', 'night'] as const) {
      const [before, after] = [office('done', 9, mode), office('done', 9, mode, [NOW])];
      const scene = open(before);
      const place = after.desks.find((desk) => desk.id === 'E2')!;
      const key = PLAN.project(place.x, place.y).join(' ');
      const [outline, desk] = [{ ...place, state: null }, place].map((what) => alone((g) => drawDesk(g, what, mode)));
      const e2 = () => shown(scene).desks.get(key);
      expect(e2()).toEqual([{ share: 1, scale: 1, drawn: outline }]);
      scene.show(after);
      const steps = [0, 0.25, 0.25, 0.75, 1, 1].map((share) => {
        // Nothing is drawn anew for it.
        let changed = false;
        expect(drawnAnew(() => (changed = update(scene, [], { E2: share })))).toBe(0);
        const parts = [
          { share: 1 - share, scale: 1, drawn: outline },
          { share, scale: expect.closeTo(0.9 + 0.1 * share, 9), drawn: desk },
        ];
        expect(e2()).toEqual(parts.filter((part) => part.share > 0));
        return changed;
      });
      expect(steps).toEqual([true, true, false, true, true, false]);
      // It gets larger around its middle.
      const drawing = scene.node.children[2].children[after.desks.indexOf(place)].children[1];
      update(scene, [], { E2: 0 });
      drawing.updateLocalTransform();
      const { a, d, tx, ty } = drawing.localTransform;
      expect([a, d, 64 * a + tx, 32 * d + ty]).toEqual([0.9, 0.9, 64, 32].map((v) => expect.closeTo(v, 9)));
      // Nobody waits for an open desk, and the others are there.
      expect([...shown(scene).desks].filter(([at, parts]) => at !== key && parts[0].share < 1)).toEqual([]);
      expect(update(scene, [], { E2: 1 })).toBe(true);
      expect(shown(scene)).toEqual(wanted(after));
    }
  });
});

// DS-Floor-Kit, which shows it in the plan: "Handoff burst. Four blue specks for 400 ms when a packet
// lands."
describe('a packet that lands', () => {
  const landed = (scene: PlanScene) => shown(scene).bursts.map((burst) => ({ opacity: burst.alpha, specks: burst.children.map(({ x, y }) => [x, y]) }));
  /** The middle of what four specks have flown off, after so much of the burst. */
  const middle = (specks: number[][], share: number) => SPECKS.map(({ x, y }, i) => [specks[i][0] - x * burstAt(share).reach, specks[i][1] - y * burstAt(share).reach].map((v) => +v.toFixed(6)));

  it('lets four specks fly off the papers of whoever gets it, for as long as in the room', () => {
    const scene = open(office('done'));
    const ravi = papersAt(office('done').desks.find((desk) => desk.id === 'B2')!);
    expect(landed(scene)).toEqual([]);
    for (const since of [0, 100, 200, 399]) {
      expect(update(scene, [walker('burst', false, { since })])).toBe(true);
      const [{ opacity, specks }, ...more] = landed(scene);
      expect([more, opacity]).toEqual([[], burstAt(since / BURST_MS).opacity]);
      expect(middle(specks, since / BURST_MS)).toEqual(Array(4).fill(ravi));
    }
    const [burst] = shown(scene).bursts;
    expect(drawnBy(burst).map(({ colour, at }) => [colour, at[2] * 2])).toEqual(SPECKS.map(({ size, css }) => [parseColor(css).hex, size]));
    // Then they are gone, with one more picture.
    expect([update(scene, [walker('pause')]), landed(scene), update(scene, [walker('pause')])]).toEqual([true, [], false]);
    // Whoever fades over to a colleague lets nothing fly.
    expect([update(scene, [walker('burst', true)]), landed(scene)]).toEqual([false, []]);
  });

  it('lands on your desk, or between the two if whoever gets it has none', () => {
    const model = office('done');
    const scene = open(model);
    const at = (walk: object) => {
      update(scene, [walker('burst', false, { walk: { to: { x: 1.35, y: 3.85 }, ...walk } } as Partial<Walker>)]);
      return middle(landed(scene)[0].specks, 0)[0];
    };
    expect(at({ toAgentId: null })).toEqual(papersAt(model.layout.furniture.find((f) => f.kind === 'CEO_DESK')!));
    expect(at({ toAgentId: 'sam' })).toEqual(PLAN.project((9.5 + 1.35) / 2, (8.5 + 3.85) / 2).map((v) => +v.toFixed(6)));
    // Kai moves to another desk.
    scene.show({ ...model, people: model.people.map((p) => (p.id === 'kai' ? { ...p, desk: 'E1' } : p)) });
    expect(at({ toAgentId: 'kai' })).toEqual(papersAt(model.desks.find((desk) => desk.id === 'E1')!));
  });

  // ADR-0031: "A frame whose picture would be the same is not drawn."
  it('is another picture only when time has gone by, or somebody sits elsewhere', () => {
    const model = office('done');
    const scene = open(model);
    const [first, second] = [100, 116].map((since) => [walker('burst', false, { since }), walker('burst', false, { since: 40 })]);
    const changes = [first, first, second, second].map((walkers) => update(scene, walkers));
    expect(changes).toEqual([true, false, true, false]);
    scene.show({ ...model, people: model.people.map((p) => (p.id === 'ravi' ? { ...p, desk: 'E1' } : p)) });
    expect([update(scene, second), update(scene, second)]).toEqual([true, false]);
  });

  it('may do so in many places at once, with the same specks as before', () => {
    const scene = open(office('done'));
    const [, , , , bursts] = scene.node.children;
    for (const count of [1, 3, 2, 0, 3]) {
      update(scene, Array.from({ length: count }, () => walker('burst')));
      expect(shown(scene).bursts).toHaveLength(count);
    }
    expect(bursts.children).toHaveLength(3);
  });
});

describe('ways in the plan', () => {
  it('are there while somebody is on their way to a colleague, and only then', () => {
    const scene = open(office('done'));
    const [mia, nora] = [walker(), walker()];
    expect([update(scene, []), update(scene, [mia]), update(scene, [mia]), update(scene, [mia, nora])]).toEqual([false, true, false, true]);
    const way = alone((g) => drawRoute(g, mia.trip, 'day'));
    expect(shown(scene).ways).toEqual([way, way]);
    for (const phase of ['waiting', 'burst', 'pause', 'home', 'stopped'] as const) {
      expect([update(scene, [{ ...mia, phase }]), shown(scene).ways]).toEqual([true, []]);
      expect(update(scene, [{ ...mia, phase }])).toBe(false);
      update(scene, [mia, nora]);
    }
    // Whoever fades over to a colleague does not take any way.
    update(scene, []);
    expect([update(scene, [walker('out', true)]), shown(scene).ways]).toEqual([false, []]);
  });

  it('are drawn once each, and again only in the colours of another theme', () => {
    const scene = open(office('done'));
    const going = [walker(), walker(), walker()];
    expect(drawnAnew(() => update(scene, going))).toBe(3);
    // Wherever they are by now.
    expect(drawnAnew(() => update(scene, going.map((w) => ({ ...w, x: 1, y: 1, walked: 0.5 }))))).toBe(0);
    expect(drawnAnew(() => scene.show(office('done')))).toBe(0);
    scene.show(office('done', 8, 'night'));
    const night = alone((g) => drawRoute(g, going[0].trip, 'night'));
    expect(shown(scene).ways).toEqual([night, night, night]);
    // The next one is drawn in them from the start.
    update(scene, []);
    update(scene, [walker()]);
    expect(shown(scene).ways).toEqual([night]);
  });

  it('take over the drawings of those that are over', () => {
    const scene = open(office('done'));
    const [, , , ways] = scene.node.children;
    for (let round = 0; round < 20; round++) {
      update(scene, [walker(), walker()]);
      expect(shown(scene).ways).toHaveLength(2);
      if (round % 3 === 0) update(scene, []);
    }
    expect(ways.children).toHaveLength(2);
  });
});
