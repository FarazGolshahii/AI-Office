// @vitest-environment node
// Desks, people and walks together (plan P3.4, P3.7): the whole floor of each of the artboard's
// scenes, and that nothing of an earlier moment is left on it.

import type { Container } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { WALK_MS_PER_TILE, type WalkInfo } from '../../data/state';
import { VISIBLE_STATES } from '../../design/status';
import { floorLayoutFor, OFFICE_SCENES, officeScene, type OfficeScene } from '../fixtures';
import { floorModel, type FloorModel, type Look, type PersonModel } from '../floorModel';
import { getFloorPalette, parseColor, type FloorMode, type HairStyle } from '../palette';
import { BURST_MS, PAUSE_MS, STOP_FADE_MS, VISIT_FADE_MS } from '../pathfinding/walker';
import { diffLayout, ENTRY_MS, entryAt } from '../growth';
import { depthKey, project, TH } from '../projection';
import { BLINK_MS, Signals } from '../signals';
import { artboardParts, artboardTables, artboardWalk, random, ROOM_THINGS, WALKING_MIA, type ArtboardShape } from '../testing';
import { avatarPictures } from './avatars';
import { deskPictures, PAPERS_MAX } from './desks';
import { DynamicScene } from './dynamicScene';
import { routePictures } from './routes';
import { difference, moved, NONE, paintedBy, printsOf, shapesOf, shownBy, type Shape } from './testing';

const MODES: readonly FloorMode[] = ['day', 'night'];
const pictures = (mode: FloorMode) => [...deskPictures(mode), ...avatarPictures(mode), ...routePictures(mode)];
const SHAPES = { day: shapesOf(pictures('day')), night: shapesOf(pictures('night')) };
const PRINTS = { day: printsOf(pictures('day')), night: printsOf(pictures('night')) };

/** How the artboard dresses its people. */
const LOOKS = Object.values(artboardTables('day').PPL).map(({ shirt, hi, lo, skin, hair, style }): Look => ({ shirt, hi, lo, skin, hair, style: style as HairStyle }));
const IDS = Object.keys(artboardTables('day').PPL);
/** From Mia’s chair to the tile beside it: 1.54 tiles, and how many ms she takes for them. */
const [SEAT, BESIDE] = [{ x: 10, y: 10.15 }, { x: 8.5, y: 10.5 }];
const FIRST_LEG = Math.ceil(WALK_MS_PER_TILE * Math.hypot(BESIDE.x - SEAT.x, BESIDE.y - SEAT.y));

function drawnModel(name: OfficeScene, mode: FloorMode = 'day', over: Partial<FloorModel> = {}, selectedId: string | null = null): FloorModel {
  const model = floorModel(officeScene(name), { mode, perspective: 'iso', selectedId, reducedMotion: false });
  return { ...model, people: model.people.map((p) => ({ ...p, look: LOOKS[IDS.indexOf(p.id)] })), ...over };
}

/** What lies on the floor and what stands on it. */
const shown = (scene: DynamicScene, mode: FloorMode = 'day') => ({ marks: shownBy(scene.marks, SHAPES[mode]), standing: shownBy(scene.standing, SHAPES[mode]) });

function open(model: FloorModel, now = 0, signals = new Signals(now)): DynamicScene {
  const scene = new DynamicScene(PRINTS[model.mode], signals);
  scene.show(model, now);
  scene.update(now);
  return scene;
}

/** How many things there are below these nodes, seen or not. */
const count = (...nodes: Container[]): number => nodes.reduce((sum, node) => sum + 1 + count(...node.children), 0);

const walk = (agentId: string, toAgentId: string | null, startedAt = 0, over: Partial<WalkInfo> = {}): WalkInfo => ({
  agentId,
  toAgentId,
  from: { x: 0, y: 0 },
  to: { x: 0, y: 0 },
  label: '',
  handoffType: 'DEV_DONE',
  escalation: false,
  startedAt,
  until: startedAt,
  ...over,
});

/** Lets the time go by, frame by frame, until everybody is home. Gives the time then. */
function run(scene: DynamicScene, from: number, see: (now: number) => void = () => {}): number {
  for (let now = from; ; now += 16) {
    if (now > from + 120_000) throw new Error('somebody never came home');
    const due = scene.update(now);
    see(now);
    if (due === Infinity) return now;
  }
}

describe.each(MODES)('the floor by %s', (mode) => {
  // Acceptance of #7 on the board: "All 5 visible states (…), open dashed desks, queue paper
  // stacks, and selection rings match Office-Iso across all Appendix D scenes (kickoff, live, tap,
  // frozen, done)".
  it.each(OFFICE_SCENES)('is the artboard’s in “%s”, from far to near', (name) => {
    for (const selected of ['', 'kai', 'sam', 'mia']) {
      const parts = artboardParts(name, mode, selected);
      const drawn = artboardWalk(parts, selected);
      const { walks } = officeScene(name);
      const scene = new DynamicScene(PRINTS[mode], new Signals(0));
      scene.show(drawnModel(name, mode, {}, selected || null), 0);
      for (const w of walks) scene.walk(w);
      scene.update(0);
      expect(scene.update(FIRST_LEG / 4)).toBe(walks.length > 0 ? FIRST_LEG / 4 : Infinity);
      const { marks, standing } = shown(scene, mode);

      // In the drawing Mia is almost there. We have her where our own way takes her: she has just
      // got up.
      const at = { x: SEAT.x + (BESIDE.x - SEAT.x) / 4, y: SEAT.y + (BESIDE.y - SEAT.y) / 4 };
      const [from, to] = [project(WALKING_MIA.x, WALKING_MIA.y), project(at.x, at.y)];
      const hers = (shapes: readonly ArtboardShape[]) => paintedBy(shapes).map((s) => moved(s, to[0] - from[0], to[1] - from[1]));
      const objs = drawn.standing.slice(ROOM_THINGS).map(({ k, sh }) => ({ k, shapes: paintedBy(sh) }));
      if (walks.length) objs.push({ k: depthKey(at.x, at.y), shapes: hers(drawn.mia.figure) });
      objs.sort((a, b) => a.k - b.k);
      expect(difference(standing, objs.flatMap((o) => o.shapes))).toEqual(NONE);

      // Her route is our own, too: `routes.test.ts` has a look at it.
      const isRoute = (s: Shape) => (s.kind === 'line' && s.width === 2.2) || (s.kind === 'ellipse' && s.at[2] === 1.25);
      expect(marks.some(isRoute)).toBe(walks.length > 0);
      expect(difference(marks.filter((s) => !isRoute(s)), [...paintedBy(drawn.halos), ...hers(drawn.mia.halo)])).toEqual(NONE);
    }
  });
});

describe('what changes', () => {
  /** Any office the engine could send: some desks taken, any states, papers and looks. */
  function anyModel(next: () => number): FloorModel {
    const pick = <T,>(of: readonly T[]) => of[Math.floor(next() * of.length)];
    const ids = ['A1', 'A2', 'A3', 'A4', 'B1', 'B2', 'B3', 'B4', ...Array.from({ length: 8 * Math.floor(next() * 3) }, (_, i) => `E${i + 1}`)];
    const seated = Object.fromEntries(ids.filter(() => next() < 0.7).map((id) => [id, `at-${pick(['x', 'y'])}-${id}`]));
    const layout = floorLayoutFor(seated);
    const people: PersonModel[] = layout.desk_slots.flatMap(({ id: desk, seat, agent_id }) =>
      agent_id ? [{ id: agent_id, state: pick(VISIBLE_STATES), look: pick(LOOKS), hired: 0, desk, at: seat, selected: next() < 0.1 }] : [],
    );
    // Now and then the Scrum Master is somebody who had a desk before.
    const master = pick(['sam', 'max', 'at-x-A1', 'at-y-B2']);
    if (!people.some((p) => p.id === master)) people.push({ id: master, state: pick(VISIBLE_STATES), look: pick(LOOKS), hired: 0, desk: null, at: layout.board_station, selected: next() < 0.2 });
    const states = new Map(people.map((p) => [p.desk, p.state]));
    const desks = layout.desk_slots.map(({ id, x, y, seat }) => ({ id, x, y, seat, state: states.get(id) ?? null, papers: states.has(id) ? Math.floor(next() * (PAPERS_MAX + 1)) : 0 }));
    return { ...drawnModel('done'), layout, desks, people };
  }

  // Acceptance of #7: "avatar state updates".
  it('leaves nothing behind: after any changes the floor is what a new one would be', { timeout: 30_000 }, () => {
    const next = random(23);
    const wrong: string[] = [];
    let people = 0;
    for (let office = 0; office < 12; office++) {
      const scene = open(anyModel(next));
      for (let step = 0; step < 12; step++) {
        const model = anyModel(next);
        people += model.people.length;
        scene.show(model, 0);
        scene.update(0);
        const [ours, fresh] = [shown(scene), shown(open(model))];
        for (const part of ['marks', 'standing'] as const) {
          const { extra, missing, swapped } = difference(ours[part], fresh[part]);
          if (extra.length + missing.length + swapped.length) wrong.push(`${office}.${step} ${part}: ${extra.length} extra, ${missing.length} missing, ${swapped.length} swapped`);
        }
      }
      // And everything of the old ones is given back.
      const last = anyModel(next);
      scene.show(last, 0);
      expect(count(scene.standing)).toBe(count(open(last).standing));
    }
    expect(wrong).toEqual([]);
    expect(people).toBeGreaterThan(1000);
  });

  it('creates nothing for a change of state, papers or selection', () => {
    const scene = open(drawnModel('live'));
    const nodes = [scene.marks, scene.standing];
    const before = count(...nodes);
    const children = [...scene.standing.children];
    for (const name of ['frozen', 'done', 'tap'] as const) {
      scene.show(drawnModel(name, 'day', {}, 'lena'), 0);
      scene.update(0);
      expect(count(...nodes)).toBe(before);
    }
    expect(scene.standing.children).toEqual(children);
  });

  it('moves somebody to another desk together with their chair', () => {
    const [{ layout }, model] = [officeScene('done'), drawnModel('done')];
    const swapped = { ...model, people: model.people.map((p) => (p.id === 'nora' ? { ...p, desk: 'B4', at: layout.desk_slots[7].seat } : p.id === 'sara' ? { ...p, desk: 'A1', at: layout.desk_slots[0].seat } : p)) };
    const scene = open(model);
    scene.show(swapped, 0);
    scene.update(0);
    expect(difference(shown(scene).standing, shown(open(swapped)).standing)).toEqual(NONE);
    expect(difference(shown(scene).standing, shown(open(model)).standing)).not.toEqual(NONE);
  });
});

// Acceptance of #9: "Hiring into an existing open desk animates desk + avatar entry cleanly."
describe('a new colleague', () => {
  const NOW = Date.UTC(2026, 0, 5, 9);
  /** An office with nine people at desks, and one more for each of `hires`. The next one is Ben. */
  const staff = (hires: number[] = [], over: Partial<FloorModel> = {}) => ({ ...floorModel(officeScene('done', 9, NOW, hires), { mode: 'day', perspective: 'iso', selectedId: 'ben', reducedMotion: false }), ...over });
  /** Shows `next` in a scene that has shown `last`, as the floor does. */
  const change = (scene: DynamicScene, last: FloorModel, next: FloorModel, now = NOW) => scene.show(next, now, diffLayout(last.layout, next.layout));
  /** The office has just heard of Ben. */
  function hire(next = staff([NOW])): DynamicScene {
    const scene = open(staff(), NOW);
    change(scene, staff(), next);
    return scene;
  }
  /** What is wrong with a scene that should look as if this had been there for long. */
  const wrong = (scene: DynamicScene, model = staff([NOW])) => {
    const [ours, fresh] = [shown(scene), shown(open(model, NOW))];
    return [difference(ours.marks, fresh.marks), difference(ours.standing, fresh.standing)].filter((d) => Object.values(d).some((shapes) => shapes.length > 0));
  };
  /** How much there is of everything that is not all there. */
  const fading = (...nodes: Container[]): number[] => nodes.flatMap((n) => (n.visible ? [...(n.alpha < 1 ? [n.alpha] : []), ...fading(...n.children)] : []));

  it('comes in with desk, chair and halo in 220 ms while the outline of the open desk goes, and nobody else is touched', () => {
    const scene = hire();
    expect(scene.update(NOW)).toBe(NOW);
    // The desk is still an open one.
    expect(wrong(scene, staff())).toEqual([]);
    for (let ms = 20; ms < ENTRY_MS; ms += 20) {
      expect(scene.update(NOW + ms)).toBe(NOW + ms);
      const share = entryAt(ms);
      expect(fading(scene.marks, scene.standing)).toEqual([share, 1 - share, share, share]);
    }
    expect(scene.update(NOW + ENTRY_MS)).toBe(Infinity);
    expect(wrong(scene)).toEqual([]);
    expect(fading(scene.marks, scene.standing)).toEqual([]);
  });

  it('is simply there on the first floor plan, after a while out of touch, and with reduced motion', () => {
    const [before, still] = [staff([NOW - 5000]), staff([NOW], { reducedMotion: true })];
    for (const [scene, model] of [
      [open(staff([NOW]), NOW), staff([NOW])],
      [hire(before), before],
      [hire(still), still],
    ] as const) {
      expect(scene.update(NOW)).toBe(Infinity);
      expect(wrong(scene, model)).toEqual([]);
    }
  });

  // The plan draws its desks itself, and asks here how much of each is there.
  it('comes in while nobody sees it as well', () => {
    const scene = hire();
    const [desk] = staff([NOW]).people.filter((p) => p.id === 'ben').map((p) => p.desk!);
    for (let ms = 0; ms < ENTRY_MS; ms += 20) {
      expect(scene.pass(NOW + ms)).toBe(NOW + ms);
      expect([scene.arrived(desk), scene.arrived('E1'), scene.arrived('nowhere')]).toEqual([entryAt(ms), 1, 1]);
    }
    expect([scene.pass(NOW + ENTRY_MS), scene.arrived(desk)]).toEqual([Infinity, 1]);
    // Whoever turns to the room on the way finds as much of it.
    const other = hire();
    other.pass(NOW + 60);
    expect(other.update(NOW + 100)).toBe(NOW + 100);
    expect(fading(other.standing)).toEqual([1 - entryAt(100), entryAt(100), entryAt(100)]);
    // With reduced motion it is there at once.
    change(other, staff([NOW]), staff([NOW], { reducedMotion: true }), NOW + 120);
    expect([other.arrived(desk), other.pass(NOW + 120)]).toEqual([1, Infinity]);
    scene.update(NOW + ENTRY_MS);
    expect(wrong(scene)).toEqual([]);
  });

  it('goes on coming in whatever else changes', () => {
    const scene = hire();
    scene.update(NOW + 100);
    const next = staff([NOW], { mode: 'night', runnersBusy: 2 });
    change(scene, staff([NOW]), { ...next, people: next.people.map((p) => ({ ...p, state: 'working', selected: false })) }, NOW + 100);
    scene.update(NOW + 100);
    expect(fading(scene.standing)).toEqual([1 - entryAt(100), entryAt(100), entryAt(100)]);
    change(scene, next, staff([NOW]), NOW + 150);
    expect(scene.update(NOW + ENTRY_MS)).toBe(Infinity);
    expect(wrong(scene)).toEqual([]);
  });

  it('is there at once when motion is reduced on the way, when the clock is set back and when the office is read afresh', () => {
    const [cut, reset] = [hire(), hire()];
    for (const scene of [cut, reset]) scene.update(NOW + 100);
    change(cut, staff([NOW]), staff([NOW], { reducedMotion: true }), NOW + 100);
    reset.stopWalks(NOW - 3_600_000);
    for (const scene of [cut, reset]) {
      expect(scene.update(NOW - 3_600_000)).toBe(Infinity);
      expect(wrong(scene)).toEqual([]);
    }
  });

  it('leaves an open desk when the hire is undone on the way, and the next one begins at the beginning', () => {
    const scene = hire();
    scene.update(NOW + 100);
    change(scene, staff([NOW]), staff(), NOW + 100);
    expect(scene.update(NOW + 100)).toBe(Infinity);
    expect(wrong(scene, staff())).toEqual([]);
    change(scene, staff(), staff([NOW + 150]), NOW + 150);
    scene.update(NOW + 250);
    expect(fading(scene.standing)).toEqual([1 - entryAt(100), entryAt(100), entryAt(100)]);
    // And when its whole wing goes with it.
    const small = floorModel(officeScene('done', 8, NOW), { mode: 'day', perspective: 'iso', selectedId: null, reducedMotion: false });
    change(scene, staff([NOW + 150]), small, NOW + 260);
    expect(scene.update(NOW + 260)).toBe(Infinity);
    expect(wrong(scene, small)).toEqual([]);
  });

  it('may set out at once, and comes back to a desk that is all there', () => {
    const scene = hire();
    scene.walk(walk('ben', 'nora', NOW));
    run(scene, NOW);
    expect(wrong(scene)).toEqual([]);
  });
});

describe('walks', () => {
  /**
   * Where somebody is on the floor: at the place of their halo that can be seen, and how much of
   * it.
   */
  const halos = (scene: DynamicScene) => scene.marks.children.filter((c) => c.visible && !c.isRenderGroup).map((c) => ({ x: c.x, y: c.y, share: c.alpha }));

  it('take somebody from their chair to a colleague and back, with their packet on the way out only', () => {
    const scene = open(drawnModel('live'));
    const home = shown(scene);
    scene.walk(walk('mia', 'ravi', 0, { handoffType: 'QA_REJECT' }));
    const seen: string[] = [];
    const end = run(scene, 0, () => {
      const { marks, standing } = shown(scene);
      const carries = standing.some((s) => s.colour === 0xe5484d);
      const route = marks.some((s) => s.width === 2.2);
      // An empty group of routes would cost a draw call.
      if (scene.marks.children[0].visible !== route) seen.push('routes without a route');
      const chairs = standing.filter((s) => s.colour === 0x444b5a).length;
      const now = `${carries ? 'packet' : 'nothing'}, ${route ? 'route' : 'no route'}`;
      if (seen[seen.length - 1] !== now) seen.push(now);
      // The chairs stay where they are, hers too.
      if (chairs !== 8) seen.push(`${chairs} chairs`);
    });
    expect(seen).toEqual(['nothing, no route', 'packet, route', 'nothing, no route']);
    // The first tile is beside Ravi, too.
    expect(end).toBe(2 * FIRST_LEG + BURST_MS + PAUSE_MS);
    expect(shown(scene)).toEqual(home);
  });

  it('show how somebody changes while they are on their way', () => {
    const [before, after] = [drawnModel('done'), drawnModel('live', 'day', {}, 'mia')];
    const [scene, fresh] = [open(before), open(after)];
    for (const s of [scene, fresh]) {
      s.walk(walk('mia', 'ravi'));
      s.update(0);
      s.update(FIRST_LEG / 4);
    }
    expect(shown(scene)).not.toEqual(shown(fresh));
    scene.show(after, FIRST_LEG / 4);
    scene.update(FIRST_LEG / 4);
    expect(shown(scene)).toEqual(shown(fresh));
  });

  /** Everybody who can brings somebody else something. */
  function everybody(scene: DynamicScene, people: readonly string[], now: number): void {
    people.forEach((id, i) => scene.walk(walk(id, people[(i + 5) % people.length], now)));
  }
  const crowd = () => {
    const office = officeScene('done', 16);
    return { scene: open(floorModel(office, { mode: 'day', perspective: 'iso', selectedId: null, reducedMotion: false })), people: Object.keys(office.agents).filter((id) => id !== 'theo') };
  };

  it('keep the painter’s order in every frame', () => {
    const { scene, people } = crowd();
    everybody(scene, people, 0);
    let [last, changes] = ['', 0];
    const wrong: number[] = [];
    run(scene, 0, (now) => {
      // Nodes are where people and chairs touch the floor. Desks are drawn from their far corner,
      // 1.5 tiles behind their middle.
      const seen = scene.standing.children.filter((c) => c.visible);
      const keys = seen.map((c) => c.y + (c.children.length === 2 ? 1.5 * TH : 0));
      if (keys.some((k, i) => k < keys[i - 1] - 1e-9)) wrong.push(now);
      const order = seen.map((c) => c.uid).join();
      if (order !== last) changes++;
      last = order;
    });
    expect(wrong).toEqual([]);
    expect(changes).toBeGreaterThan(100);
  });

  // Issue #7: "Keep allocations minimal / reuse containers for steady 60 FPS under streaming."
  it('make nothing new for the next ones to set out', () => {
    const { scene, people } = crowd();
    everybody(scene, people, 0);
    let now = run(scene, 0);
    const [standing, lying] = [count(scene.standing), scene.marks.children.length];
    let most = 0;
    everybody(scene, people, now);
    now = run(scene, now, () => (most = Math.max(most, scene.standing.children.filter((c) => c.visible && c.children.length > 8).length)));
    expect([count(scene.standing), scene.marks.children.length]).toEqual([standing, lying]);
    expect(most).toBeGreaterThan(8);
    expect(halos(scene)).toHaveLength(17);
  });

  it('are not for whoever is paused or stuck, and end where these two begin', () => {
    const scene = open(drawnModel('live'));
    // Theo is paused, Ravi is stuck.
    scene.walk(walk('theo', 'kai'));
    scene.walk(walk('ravi', 'kai'));
    scene.show(drawnModel('live'), 0);
    expect(scene.update(0)).toBe(Infinity);

    scene.walk(walk('kai', 'nora'));
    run(scene, 0, () => {});
    scene.walk(walk('kai', 'nora', 5000));
    scene.update(5000);
    scene.update(5400);
    const model = drawnModel('live');
    scene.show({ ...model, people: model.people.map((p) => (p.id === 'kai' ? { ...p, state: 'paused' } : p)) }, 5400);
    expect(scene.update(5400 + STOP_FADE_MS / 2)).toBe(5400 + STOP_FADE_MS / 2);
    // Half of him is still on the way, half is back in his chair.
    expect(halos(scene).filter((h) => h.share !== 1).map((h) => +h.share.toFixed(6))).toEqual([0.5, 0.5]);
    expect(scene.update(5400 + STOP_FADE_MS)).toBe(Infinity);
    expect(halos(scene).every((h) => h.share === 1)).toBe(true);
  });

  // Plan P3.7: with reduced motion the figure cross-fades instead of walking.
  it('are visits with reduced motion: people fade over to the colleague, packet and all, and back', () => {
    const scene = open(drawnModel('done', 'day', { reducedMotion: true }));
    scene.walk(walk('mia', 'ravi'));
    scene.update(0);
    const packets = () => shown(scene).standing.filter((s) => s.colour === 0x2f55d4).map((s) => +s.opacity.toFixed(6));
    const places = () => halos(scene).filter((h) => h.x !== project(SEAT.x, SEAT.y)[0] || h.y !== project(SEAT.x, SEAT.y)[1]).length;
    const shoe = parseColor(getFloorPalette('day').shoe).hex;
    const shoes = () => shown(scene).standing.filter((s) => s.colour === shoe).map((s) => s.at);
    scene.update(VISIT_FADE_MS / 2);
    expect(packets()).toEqual([0.5]);
    expect(scene.marks.children[0].visible).toBe(false);
    const feet = shoes();
    scene.update(VISIT_FADE_MS);
    expect(packets()).toEqual([1]);
    expect(scene.marks.children[0].visible).toBe(false);
    // Hers and the Scrum Master’s: nobody takes a step.
    expect(feet).toHaveLength(4);
    expect(shoes()).toEqual(feet);
    // Still there through burst and pause, both feet on the floor.
    scene.update(VISIT_FADE_MS + BURST_MS + PAUSE_MS / 2);
    expect(packets()).toEqual([1]);
    scene.update(VISIT_FADE_MS + BURST_MS + PAUSE_MS + VISIT_FADE_MS / 2);
    expect(packets()).toEqual([]);
    run(scene, 2000);
    expect(places()).toBe(8);
    expect(shown(scene)).toEqual(shown(open(drawnModel('done'))));
  });

  it('have everybody where they are drawn: at one place, and at two while they fade', () => {
    const wrong: string[] = [];
    const at = (all: readonly { x: number; y: number }[]) => all.map(({ x, y }) => `${x} ${y}`).sort().join(', ');
    for (const [reducedMotion, places] of [
      [false, 1],
      [true, 2],
    ] as const) {
      const scene = open(drawnModel('done', 'day', { reducedMotion }));
      scene.walk(walk('mia', 'ravi'));
      let most = 0;
      run(scene, 0, (now) => {
        const found: { id: string; x: number; y: number }[] = [];
        scene.locate((id, { x, y }) => found.push({ id, x, y }));
        if (at(found) !== at(halos(scene))) wrong.push(`at ${now} ms: ${at(found)}`);
        most = Math.max(most, found.filter(({ id }) => id === 'mia').length);
      });
      expect(most).toBe(places);
    }
    expect(wrong).toEqual([]);
  });

  // ADR-0032: "whoever was dismissed fades where they are."
  it('end where they are when somebody is dismissed: they fade, and nobody is in their chair', () => {
    const model = drawnModel('done');
    const scene = open(model);
    const set = () => {
      scene.walk(walk('kai', 'nora'));
      for (const now of [0, 500]) scene.update(now);
      const { x, y } = scene.walker('kai')!;
      return project(x, y);
    };
    const [x, y] = set();
    const left = { ...model, people: model.people.filter((p) => p.id !== 'kai'), desks: model.desks.map((d) => (d.id === 'B1' ? { ...d, state: null } : d)) };
    const half = 500 + STOP_FADE_MS / 2;
    scene.show(left, 500);
    expect(scene.update(half)).toBe(half);
    expect(halos(scene).filter((h) => h.share < 1)).toEqual([{ x, y, share: expect.closeTo(0.5, 6) }]);
    expect(halos(scene)).toHaveLength(left.people.length + 1);
    const found: string[] = [];
    scene.locate((id, at) => found.push(`${id} ${at.x === x && at.y === y}`));
    expect(found.filter((who) => /kai|true/.test(who))).toEqual(['kai true']);
    // Whoever is back before that is there once: the half that went, and the half in the chair.
    scene.show(model, half);
    scene.update(half);
    expect(halos(scene).filter((h) => h.share < 1).map((h) => +h.share.toFixed(6))).toEqual([0.5, 0.5]);
    scene.show(left, half);
    expect(scene.update(500 + STOP_FADE_MS)).toBe(Infinity);
    expect(shown(scene)).toEqual(shown(open(left)));
    // And nothing is left of them that the next one could not use.
    scene.show(model, 700);
    const before = count(scene.marks, scene.standing);
    set();
    expect(count(scene.marks, scene.standing)).toBe(before);
  });

  it('end when the clock is set back', () => {
    const scene = open(drawnModel('done'));
    scene.walk(walk('mia', 'ravi'));
    for (const now of [0, 500]) scene.update(now);
    scene.stopWalks(10);
    expect(scene.update(10 + STOP_FADE_MS)).toBe(Infinity);
    expect(shown(scene)).toEqual(shown(open(drawnModel('done'))));
  });

  // Issue #10: "Handoff burst: 4 blue specks over 400 ms on arrival."
  it('end with four specks around the packet for 400 ms, and the ones that are fades with none', () => {
    const blue = (scene: DynamicScene) => shown(scene).standing.filter((s) => s.colour === 0xa9bcf4 || s.colour === 0x7d97ea);
    for (const reducedMotion of [false, true]) {
      const scene = open(drawnModel('live', 'day', { reducedMotion }));
      const before = blue(scene).length;
      scene.walk(walk('mia', 'ravi', 0, { handoffType: 'QA_REJECT' }));
      const seen: number[] = [];
      /** How far apart they are, and how much of them is there. */
      const flight: [apart: number, left: number][] = [];
      run(scene, 0, (now) => {
        const specks = blue(scene).slice(before);
        if (!specks.length) return;
        if (specks.length !== 4) throw new Error(`${specks.length} specks`);
        seen.push(now);
        flight.push([Math.max(...specks.map((s) => s.at[0])) - Math.min(...specks.map((s) => s.at[0])), specks[0].opacity]);
      });
      expect(flight.every(([apart, left], i) => !i || (apart > flight[i - 1][0] && left < flight[i - 1][1]))).toBe(true);
      if (reducedMotion) expect(seen).toEqual([]);
      else {
        expect(seen[0]).toBeGreaterThanOrEqual(FIRST_LEG);
        expect(seen[0]).toBeLessThan(FIRST_LEG + 16);
        expect(seen[seen.length - 1]).toBeLessThan(FIRST_LEG + BURST_MS);
        expect(seen).toHaveLength(BURST_MS / 16);
      }
    }
  });
});

// Plan P3.9. How the signals themselves go is in `signals.test.ts`.
describe('signals', () => {
  const rings = (scene: DynamicScene) => shown(scene).marks.filter((s) => s.kind === 'ring');
  /** The lamp of each beacon, from far to near: where it is and how bright. */
  const lamps = (scene: DynamicScene) => shown(scene).standing.filter((s) => s.kind === 'ellipse' && s.at[2] === 5.5 && s.at[3] === 4.5).map((s) => ({ x: s.at[0], level: +s.opacity.toFixed(6) }));

  /** An office with its signals, shown at `now`. */
  function office(model: FloorModel, now: number) {
    const signals = new Signals(now);
    signals.show(model, now);
    signals.update(now);
    const scene = open(model, now, signals);
    const at = (time: number) => {
      signals.update(time);
      scene.update(time);
    };
    return { scene, signals, at };
  }

  it('are a pulse around everybody who works, and it goes with them when they walk', () => {
    const model = drawnModel('live');
    const { scene, signals, at } = office(model, 0);
    at(400);
    const working = model.people.filter((p) => p.state === 'working');
    expect(working.map((p) => p.id)).toEqual(['omar', 'kai', 'mia', 'sam']);
    const drawn = rings(scene);
    expect(drawn.map((s) => s.at.slice(0, 2))).toEqual(working.map((p) => [...project(p.at.x, p.at.y)]));
    expect(new Set(drawn.map((s) => s.opacity))).toEqual(new Set([signals.ring.opacity]));
    // Sam stands, and so has a smaller halo.
    expect(drawn.map((s) => +(s.at[4] - s.at[2]).toFixed(4))).toEqual(Array(4).fill(+signals.ring.width.toFixed(4)));
    expect(drawn[3].at[2]).toBeLessThan(drawn[0].at[2]);

    scene.walk(walk('mia', 'ravi', 400));
    at(400);
    at(500);
    const under = rings(scene).filter((s) => !model.people.some((p) => project(p.at.x, p.at.y).every((v, i) => v === s.at[i])));
    expect(under).toHaveLength(1);
    expect(rings(scene)).toHaveLength(4);
    expect(under[0].opacity).toBe(signals.ring.opacity);
  });

  it('are a beacon that blinks over the desk of whoever is stuck, all but its shine, and nothing else', () => {
    const live = drawnModel('live');
    const model = { ...live, people: live.people.map((p) => (p.state === 'working' ? { ...p, state: 'idle' as const } : p)) };
    const { scene, at } = office(model, 0);
    const full = shown(scene).standing;
    expect(lamps(scene).map((l) => l.level)).toEqual([1]);
    at(BLINK_MS / 2);
    const dark = shown(scene).standing;
    expect(lamps(scene).map((l) => l.level)).toEqual([0.35]);
    // The lamp and its glow.
    expect(dark.filter((s, i) => s.opacity !== full[i].opacity).map((s, i) => [s.kind, i])).toEqual([
      ['soft', 0],
      ['ellipse', 1],
    ]);
    at(BLINK_MS);
    expect(shown(scene).standing).toEqual(full);
  });

  it('blink where somebody has just got stuck, and go with them to another desk', () => {
    const live = drawnModel('live');
    const { scene, signals } = office(live, 0);
    // Ravi has been stuck for a while. Now Kai is stuck, too, and they change places.
    const [kai, ravi] = ['kai', 'ravi'].map((id) => live.people.find((p) => p.id === id)!);
    const [kaiNow, raviNow] = [{ ...kai, state: 'error' as const, desk: ravi.desk, at: ravi.at }, { ...ravi, desk: kai.desk, at: kai.at }];
    const model = { ...live, people: live.people.map((p) => (p === kai ? kaiNow : p === ravi ? raviNow : p)), desks: live.desks.map((d) => (d.id === kai.desk ? { ...d, state: 'error' as const } : d)) };
    signals.show(model, 60_000);
    signals.update(60_000 + BLINK_MS / 2);
    scene.show(model, 60_000);
    scene.update(60_000 + BLINK_MS / 2);
    const [left, right] = lamps(scene).sort((a, b) => a.x - b.x);
    expect([left.level, right.level]).toEqual([1, 0.35]);
  });
});
