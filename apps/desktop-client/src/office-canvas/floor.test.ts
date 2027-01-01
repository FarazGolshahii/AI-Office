// @vitest-environment node
// The floor as its host sees it (plan P3): it shows the last model, frame by frame, and then rests.
// The renderer is played by the test; the real one has its own tests.

import { Container, type Sprite } from 'pixi.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyLayout } from '../data/state';
import { floorLayout, officeScene } from './fixtures';
import { createFloor, type FloorOptions, type FloorView } from './floor';
import { floorModel, type FloorModel, type FloorSettings } from './floorModel';
import { parseColor } from './palette';
import { STOP_FADE_MS } from './pathfinding/walker';
import { depthKey, floorBounds, project } from './projection';
import type { OfficeRenderer, OfficeRendererOptions, RendererState } from './renderer';
import { LED_BUSY } from './scene/racks';
import { scenePictures } from './scene/room';
import { drawnBy, RecordingRenderer } from './scene/testing';

class FakeRenderer implements OfficeRenderer {
  state: RendererState = 'starting';
  readonly stage = new Container();
  readonly recording = new RecordingRenderer();
  readonly ready: Promise<RendererState>;
  settle!: (state: RendererState) => void;
  wanted = false;
  /** How many of its frames had a new picture. */
  drawn = 0;

  constructor(readonly options: OfficeRendererOptions) {
    this.ready = new Promise((resolve) => {
      this.settle = (state) => {
        this.state = state;
        resolve(state);
      };
    });
  }

  get pixi() {
    return this.state === 'ready' ? this.recording.pixi : null;
  }

  requestRender(): void {
    this.wanted = true;
  }

  animating = false;
  setAnimating(on: boolean): void {
    this.animating = on;
  }

  dispose(): void {
    if (this.state === 'starting') this.settle('disposed');
    this.state = 'disposed';
    this.stage.destroy({ children: true });
  }

  /** Runs frames until none is asked for. Gives how many there were. */
  run(max = 300): number {
    let frames = 0;
    while (this.wanted && frames < max) {
      this.wanted = false;
      if (this.options.onFrame?.((time += 1000 / 60)) !== false) this.drawn++;
      frames++;
    }
    return frames;
  }
}

let renderer: FakeRenderer;
let time = 0;
vi.mock('./renderer', () => ({ createOfficeRenderer: (_: HTMLElement, options: OfficeRendererOptions) => (renderer = new FakeRenderer(options)) }));

const model = (over: Partial<FloorModel> = {}): FloorModel => ({
  layout: floorLayout(8),
  mode: 'day',
  board: { backlog: 4, ready: 2, in_progress: 2, in_review: 2, blocked: 1, done: 6 },
  runnersBusy: 1,
  desks: [],
  people: [],
  reducedMotion: false,
  ...over,
});

/** A floor in a stage of the reference window's size, whose renderer has started. */
async function open(options: FloorOptions = {}): Promise<FloorView> {
  const floor = createFloor({} as HTMLElement, options);
  renderer.settle('ready');
  await renderer.ready;
  renderer.options.onResize?.(934, 624, 1);
  renderer.requestRender();
  return floor;
}

const world = () => renderer.stage.children[0] as Container;
const standing = () => world().children[2] as Container;

beforeEach(() => {
  time = 1000;
});

describe('the floor', () => {
  it('stays empty until it is given a model', async () => {
    const floor = await open();
    expect(renderer.run()).toBe(1);
    expect([floor.builds, renderer.recording.draws.length]).toEqual([0, 0]);
  });

  it('builds its room over a few frames and then draws no more', async () => {
    const floor = await open();
    floor.update(model());
    expect(floor.pending).toBe(true);
    const frames = renderer.run();
    expect(frames).toBeGreaterThan(1);
    expect(frames).toBeLessThan(300);
    expect([floor.builds, floor.pending, renderer.wanted]).toEqual([1, false, false]);
    // The same office again: nothing changed, so no extra frame is requested.
    floor.update(model());
    expect(renderer.wanted).toBe(false);
    expect(renderer.run()).toBe(0);
    expect(floor.builds).toBe(1);
  });

  it('handles emptyLayout() without crashing and expands cleanly to floorLayout(8)', async () => {
    const floor = await open();
    floor.update(model({ layout: emptyLayout() }));
    expect(renderer.run()).toBeGreaterThan(0);
    expect(floor.builds).toBe(1);
    expect(standing().children).toHaveLength(0);
    floor.update(model({ layout: floorLayout(8) }));
    renderer.run();
    expect(floor.builds).toBe(2);
    expect(standing().children.length).toBeGreaterThan(0);
  });

  it('delegates setAnimating and guards ready callback if disposed before microtask', async () => {
    const states: RendererState[] = [];
    const floor = createFloor({} as HTMLElement, { onState: (state) => states.push(state) });
    floor.setAnimating(true);
    expect(renderer.animating).toBe(true);
    renderer.settle('ready');
    floor.dispose();
    await renderer.ready;
    expect(states).toEqual([]);
  });

  it('cleans up scene on contextLost and onFailed', async () => {
    const states: RendererState[] = [];
    const floor = await open({ onState: (state) => states.push(state) });
    floor.update(model());
    renderer.run();
    renderer.state = 'lost';
    renderer.options.onContextLost?.();
    expect(standing().children).toHaveLength(0);
    renderer.state = 'failed';
    renderer.options.onFailed?.(new Error('fatal'));
    expect(renderer.recording.used.targets.filter((t) => !t.destroyed)).toEqual([]);
    expect(states).toEqual(['ready', 'lost', 'failed']);
  });

  it('takes a model before the renderer has started', async () => {
    const floor = createFloor({} as HTMLElement);
    floor.update(model());
    expect(floor.state).toBe('starting');
    renderer.settle('ready');
    renderer.options.onResize?.(934, 624, 1);
    renderer.run();
    expect(floor.builds).toBe(1);
  });

  it('paints what stands farther away first', async () => {
    const floor = await open();
    floor.update(model());
    renderer.run();
    // Twelve things and eight tiles of glass, by where each of them is on the screen.
    const stands = scenePictures(floorLayout(8), 'day').flatMap((p) => p.stands);
    stands.sort((a, b) => depthKey(a.x + a.w / 2, a.y + a.d / 2) - depthKey(b.x + b.w / 2, b.y + b.d / 2));
    const seen = standing().children.map((node) => node.children[0] as Sprite);
    expect(seen).toHaveLength(12 + 8);
    seen.forEach((sprite, i) => {
      const { x, y, w, d } = stands[i];
      const [left, right] = [project(x, y + d)[0], project(x + w, y)[0]];
      expect(Math.abs(sprite.x + (0.5 - sprite.anchor.x) * sprite.width - (left + right) / 2)).toBeLessThan(6);
    });
  });

  it('shows the cards and the running builds of the last model', async () => {
    const floor = await open();
    const amber = () => standing().children.map((node) => drawnBy(node).filter((s) => s.colour === parseColor(LED_BUSY).hex).length);
    const cards = () => drawnBy(world().children[0].children[world().children[0].children.length - 1]).length;
    floor.update(model());
    renderer.run();
    expect([amber()[0], amber()[1], cards()]).toEqual([6, 0, 16]);
    floor.update(model({ runnersBusy: 2, board: { backlog: 1, ready: 0, in_progress: 0, in_review: 0, blocked: 0, done: 2 } }));
    expect([amber()[0], amber()[1], cards()]).toEqual([6, 6, 3]);
    expect([floor.builds, floor.pending]).toEqual([1, false]);
  });

  it('shows the whole floor, and more of it when the office grows', async () => {
    const floor = await open();
    floor.update(model());
    renderer.run();
    const fits = (tiles: number) => {
      const b = floorBounds(tiles, 13);
      const { x, y, scale } = world();
      return [b.x * scale.x + x, b.y * scale.y + y, 934 - (b.x + b.w) * scale.x - x, 624 - (b.y + b.h) * scale.y - y].every((gap) => gap > -1e-6);
    };
    expect(fits(18)).toBe(true);
    expect(fits(30)).toBe(false);
    floor.update(model({ layout: floorLayout(16) }));
    // The old room stays in view until the new one is there.
    renderer.wanted = false;
    renderer.options.onFrame?.((time += 16));
    expect(fits(30)).toBe(false);
    renderer.run();
    expect(fits(30)).toBe(true);
  });

  it('bakes sharper pictures on a sharper screen, and none for another size of the stage', async () => {
    const floor = await open();
    floor.update(model());
    renderer.run();
    renderer.options.onResize?.(700, 500, 1);
    renderer.requestRender();
    renderer.run();
    expect(floor.builds).toBe(1);
    renderer.options.onResize?.(934, 624, 2);
    renderer.requestRender();
    renderer.run();
    expect(floor.builds).toBe(2);
    // A world px is 0.79 CSS px here and twice as many on the screen: too many for the pictures at half size.
    const [page] = renderer.recording.used.targets.filter((t) => !t.destroyed).sort((a, b) => b.width - a.width);
    expect((standing().children[0].children[0] as Sprite).texture.source).toBe(page.source);
  });

  it('builds its room again after the graphics context came back, and tells its host', async () => {
    const states: RendererState[] = [];
    const floor = await open({ onState: (state) => states.push(state) });
    floor.update(model());
    renderer.run();
    renderer.state = 'lost';
    renderer.options.onContextLost?.();
    renderer.state = 'ready';
    renderer.options.onContextRestored?.();
    renderer.requestRender();
    renderer.run();
    expect(floor.builds).toBe(2);
    expect(states).toEqual(['ready', 'lost', 'ready']);
  });

  it('tells its host when it cannot draw', async () => {
    const states: RendererState[] = [];
    createFloor({} as HTMLElement, { onState: (state) => states.push(state) });
    renderer.settle('failed');
    renderer.options.onFailed?.(new Error('no WebGL'));
    await renderer.ready;
    expect(states).toEqual(['failed']);
  });

  it('moves its camera for the host and draws until it has arrived', async () => {
    const floor = await open();
    floor.update(model());
    renderer.run();
    expect(floor.look((camera) => camera.step(-1))).toBe(false);
    expect(renderer.wanted).toBe(false);
    const before = world().scale.x;
    const { drawn } = renderer;
    expect(floor.look((camera) => camera.step(1))).toBe(true);
    const frames = renderer.run();
    // 240 ms at 60 frames a second.
    expect(frames).toBeGreaterThanOrEqual(15);
    expect(renderer.drawn - drawn).toBe(frames);
    expect(world().scale.x / before).toBeCloseTo(1.12, 6);
    expect(renderer.wanted).toBe(false);
  });

  it('shows the small pictures in a small view', async () => {
    const floor = await open();
    floor.update(model());
    renderer.run();
    const width = () => (standing().children[0].children[0] as Sprite).texture.source.width;
    const full = width();
    floor.look((camera) => camera.zoomTo(0.5));
    renderer.run();
    expect(width()).toBe(full / 2);
    floor.look((camera) => camera.fit());
    renderer.run();
    expect(width()).toBe(full);
  });

  it('reports each frame to its host just before it is drawn', async () => {
    const seen: [number, boolean][] = [];
    const floor = await open({ onFrame: ({ builds, pending }) => seen.push([builds, pending]) });
    renderer.run();
    floor.update(model());
    renderer.run();
    expect(seen[0]).toEqual([0, false]);
    expect(seen[1]).toEqual([0, true]);
    expect(seen[seen.length - 1]).toEqual([1, false]);
    expect(seen.filter(([, pending]) => !pending)).toHaveLength(2);
  });
});

describe('people on the floor', () => {
  const SETTINGS: FloorSettings = { mode: 'day', selectedId: null, reducedMotion: false };
  const FRAME = 1000 / 60;
  const done = (desks?: number) => floorModel(officeScene('done', desks), SETTINGS);
  /** Mia brings Ravi a bug report: 432 ms to the tile beside him, 800 ms there, and back. */
  const [walk] = officeScene('live', 8, 1000).walks;
  const ROUND = 2 * 432 + 800;
  /** Whoever is on their feet, by how much of them is there. */
  const upright = () => standing().children.filter((c) => c.visible && c.children.length > 8);

  it('are there with their room, and in a new wing not before it', async () => {
    const floor = await open({ clock: () => time });
    floor.update(done());
    renderer.run(1);
    expect([floor.pending, standing().children.length]).toEqual([true, 0]);
    renderer.run();
    // Twenty pieces of furniture, ten desks with a chair each, and the Scrum Master.
    expect(standing().children).toHaveLength(20 + 2 * 10 + 1);
    floor.update(done(16));
    renderer.run(1);
    expect([floor.pending, standing().children.length]).toEqual([true, 20 + 2 * 10 + 1]);
    renderer.run();
    expect([floor.pending, standing().children.length]).toEqual([false, 20 + 2 * 18 + 1]);
  });

  it('change without a new room, in one frame', async () => {
    const floor = await open({ clock: () => time });
    floor.update(done());
    renderer.run();
    const drawn = renderer.recording.draws.length;
    floor.update(floorModel(officeScene('frozen'), { ...SETTINGS, selectedId: 'kai' }));
    expect(renderer.run()).toBe(1);
    expect([floor.builds, renderer.recording.draws.length]).toEqual([1, drawn]);
  });

  it('walk by the office’s clock, and the canvas rests again when they are back', async () => {
    const floor = await open({ clock: () => time });
    floor.update(done());
    renderer.run();
    const places = new Set<number>();
    floor.walk({ ...walk, startedAt: time });
    const from = time;
    while (renderer.wanted) {
      renderer.run(1);
      for (const { x } of upright()) places.add(x);
    }
    expect(time - from).toBeGreaterThanOrEqual(ROUND);
    expect(time - from).toBeLessThan(ROUND + 3 * FRAME);
    // In a new place in every frame that she walks; the Scrum Master is in one.
    expect(places.size).toBeGreaterThan((2 * 432) / FRAME - 3);
    expect(upright()).toHaveLength(1);
  });

  it('stay at their desks when they are stuck, whatever was asked of them', async () => {
    const floor = await open({ clock: () => time });
    floor.update(floorModel(officeScene('live'), SETTINGS));
    renderer.run();
    floor.walk({ ...walk, agentId: 'ravi', toAgentId: 'mia', startedAt: time });
    expect(renderer.run()).toBe(1);
    expect(upright()).toHaveLength(1);
  });

  it('go home when the office is read afresh', async () => {
    const floor = await open({ clock: () => time });
    floor.update(done());
    renderer.run();
    floor.walk({ ...walk, startedAt: time });
    renderer.run(10);
    expect(upright()).toHaveLength(2);
    floor.stopWalks();
    const from = time;
    renderer.run();
    expect(time - from).toBeLessThan(STOP_FADE_MS + 3 * FRAME);
    expect(upright()).toHaveLength(1);
  });

  // Plan P3.1: "render on demand". A walk under a clock that stands still, as in a test, costs nothing.
  it('are drawn once for each moment: not again while the room is baked or the clock stands still', async () => {
    let [now, ms] = [5000, 0];
    const floor = await open({ clock: () => now });
    floor.update(done());
    // Every step of the bake takes a ms.
    const watch = vi.spyOn(performance, 'now').mockImplementation(() => ms++);
    expect(renderer.run()).toBeGreaterThan(10);
    watch.mockRestore();
    // The stage before there is a room, and the room.
    expect(renderer.drawn).toBe(2);
    floor.walk({ ...walk, startedAt: now });
    renderer.run(20);
    expect([renderer.drawn, renderer.wanted]).toEqual([3, true]);
    now += 108;
    renderer.run(20);
    expect([renderer.drawn, renderer.wanted, upright().length]).toEqual([4, true, 2]);
    // The very last frame takes her off the floor: that is news, too.
    now += ROUND;
    renderer.run();
    expect([renderer.drawn, renderer.wanted, upright().length]).toEqual([5, false, 1]);
    renderer.requestRender();
    renderer.run();
    expect(renderer.drawn).toBe(5);
  });

  it('do not walk back when the clock does, and go home when somebody sets it', async () => {
    let shift = 0;
    const floor = await open({ clock: () => time + shift });
    floor.update(done());
    renderer.run();
    floor.walk({ ...walk, startedAt: time });
    renderer.run(10);
    const mia = () => upright().find((c) => c.x !== project(1.35, 3.85)[0])!;
    const at = mia().x;
    shift = -300;
    renderer.run(1);
    expect(mia().x).toBe(at);
    shift = 0;
    renderer.run(5);
    expect(mia().x).toBeLessThan(at);
    shift = -3_600_000;
    const from = time;
    renderer.run();
    expect(time - from).toBeLessThan(STOP_FADE_MS + 3 * FRAME);
    expect(upright()).toHaveLength(1);
  });

  it('survives mid-walk contextLost and contextRestored without throwing or sticking on empty textures', async () => {
    const floor = await open({ clock: () => time });
    floor.update(done());
    renderer.run();
    floor.walk({ ...walk, startedAt: time });
    renderer.run(10);
    expect(upright()).toHaveLength(2);
    renderer.options.onContextLost?.();
    renderer.requestRender();
    renderer.run(2);
    renderer.options.onContextRestored?.();
    renderer.requestRender();
    renderer.run();
    expect(floor.builds).toBe(2);
    expect(floor.pending).toBe(false);
    expect(upright()).toHaveLength(1);
    const allSprites = (node: Container): Sprite[] => [
      ...((node as Sprite).texture ? [node as Sprite] : []),
      ...node.children.flatMap((c) => allSprites(c as Container)),
    ];
    const stuckEmpty = allSprites(world()).filter((s) => s.visible && s.texture.label === 'EMPTY');
    expect(stuckEmpty).toEqual([]);
  });

  it('keeps drawing when setAnimating(true) is active even on a static scene', async () => {
    const floor = await open({ clock: () => time });
    floor.update(done());
    renderer.run();
    const before = renderer.drawn;
    floor.setAnimating(true);
    renderer.wanted = true;
    renderer.run(5);
    expect(renderer.drawn - before).toBeGreaterThanOrEqual(1);
    floor.setAnimating(false);
  });

  it('waits to start queued walks until a pending wing bake completes', async () => {
    const floor = await open({ clock: () => time });
    floor.update(done(8));
    renderer.run();
    const grown = done(16);
    floor.update(grown);
    expect(floor.pending).toBe(true);
    // Walk targets a desk in the new wing (E1) while the room is still baking.
    floor.walk({ ...walk, agentId: 'mia', toAgentId: 'ana', startedAt: time });
    renderer.run(2);
    expect(floor.pending).toBe(true);
    expect(upright()).toHaveLength(1);
    renderer.run();
    expect(floor.pending).toBe(false);
    expect(upright()).toHaveLength(2);
  });
});

describe('the end of the floor', () => {
  it('takes everybody with it, on their way or not', async () => {
    const floor = await open({ clock: () => time });
    floor.update(floorModel(officeScene('live'), { mode: 'day', selectedId: null, reducedMotion: false }));
    renderer.run();
    for (const w of officeScene('live', 8, time).walks) floor.walk(w);
    renderer.run(20);
    const all = (node: Container): Container[] => [node, ...node.children.flatMap((c) => all(c as Container))];
    const nodes = all(renderer.stage);
    expect(nodes.length).toBeGreaterThan(200);
    floor.dispose();
    expect(nodes.filter((n) => !n.destroyed)).toEqual([]);
    renderer.wanted = false;
    floor.walk({ ...officeScene('live').walks[0], startedAt: time });
    floor.stopWalks();
    expect(renderer.wanted).toBe(false);
  });

  it('gives everything back at any moment, and ignores later calls', async () => {
    for (const frames of [0, 1, 300]) {
      const floor = await open();
      floor.update(model());
      renderer.run(frames);
      floor.dispose();
      floor.dispose();
      expect(floor.state).toBe('disposed');
      const { targets, containers } = renderer.recording.used;
      expect(targets.filter((t) => !t.destroyed)).toEqual([]);
      expect(containers.filter((c) => !c.destroyed)).toEqual([]);
      renderer.wanted = false;
      floor.update(model({ mode: 'night' }));
      expect(floor.look((camera) => camera.step(1))).toBe(false);
      expect([renderer.wanted, floor.pending]).toEqual([false, false]);
    }
  });

  it('may come before the renderer has started', async () => {
    const states: RendererState[] = [];
    const floor = createFloor({} as HTMLElement, { onState: (state) => states.push(state) });
    floor.update(model());
    floor.dispose();
    await renderer.ready;
    expect(states).toEqual([]);
  });
});
