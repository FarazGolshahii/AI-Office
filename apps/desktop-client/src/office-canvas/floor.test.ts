// @vitest-environment node
// The floor as its host sees it (plan P3): it shows the last model, frame by frame, and then rests.
// The renderer is played by the test; the real one has its own tests. So is the time, apart from
// what the baking of the room measures.

import { Container, Mesh, Sprite, type MeshGeometry } from 'pixi.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VisibleState } from '../design/status';
import { WALK_MS_PER_TILE } from '../data/state';
import { claimFrame } from '../lib/frames';
import { Camera } from './camera';
import { floorLayout, officeScene, type OfficeScene } from './fixtures';
import { createFloor, type FloorOptions, type FloorView } from './floor';
import { floorModel, type FloorModel, type FloorPerspective, type FloorSettings } from './floorModel';
import { ENTRY_MS, REFIT_MS } from './growth';
import { parseColor } from './palette';
import { BURST_MS, PAUSE_MS, STOP_FADE_MS } from './pathfinding/walker';
import { planBounds } from './planView';
import { depthKey, floorBounds, project, type Pt } from './projection';
import type { OfficeRenderer, OfficeRendererOptions, RendererState } from './renderer';
import { LED_BUSY } from './scene/racks';
import { scenePictures } from './scene/room';
import { drawnBy, RecordingRenderer } from './scene/testing';
import { BLINK_MS, BLINKS, LED_MS, PULSE_MS } from './signals';
import { random } from './testing';

/** From one frame to the next, in ms. */
const FRAME = 16;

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

  dispose(): void {
    if (this.state === 'starting') this.settle('disposed');
    this.state = 'disposed';
    this.stage.destroy({ children: true });
  }

  /** One frame, if it was asked for. The floor may leave it to others, and then has the next. */
  frame(): boolean {
    if (!this.wanted) return false;
    if (this.options.givesWay?.(Date.now())) return true;
    this.wanted = false;
    if (this.options.onFrame?.(Date.now()) !== false) this.drawn++;
    this.options.onWorked?.(Date.now(), 1, !this.wanted);
    return true;
  }

  /** Runs frames until none is asked for. Gives how many there were. */
  run(max = 300): number {
    let frames = 0;
    while (this.wanted && frames < max) frames += this.wait(FRAME);
    return frames;
  }

  /** Lets time go by, with a frame whenever one is asked for. Gives how many there were. */
  wait(ms: number): number {
    let frames = 0;
    for (const end = Date.now() + ms; Date.now() < end; ) {
      vi.advanceTimersByTime(FRAME);
      if (this.frame()) frames++;
    }
    return frames;
  }
}

let renderer: FakeRenderer;
vi.mock('./renderer', () => ({ createOfficeRenderer: (_: HTMLElement, options: OfficeRendererOptions) => (renderer = new FakeRenderer(options)) }));

const model = (over: Partial<FloorModel> = {}): FloorModel => ({
  layout: floorLayout(8),
  mode: 'day',
  perspective: 'iso',
  board: { backlog: 4, ready: 2, in_progress: 2, in_review: 2, blocked: 1, done: 6 },
  runnersBusy: 0,
  desks: [],
  people: [],
  reducedMotion: false,
  ...over,
});

const SETTINGS: FloorSettings = { mode: 'day', perspective: 'iso', selectedId: null, reducedMotion: false };

/** A floor in a stage of the reference window's size, whose renderer has started. */
async function open(options: Partial<FloorOptions> = {}): Promise<FloorView> {
  const floor = createFloor({} as HTMLElement, { camera: new Camera(), ...options });
  renderer.settle('ready');
  await renderer.ready;
  renderer.options.onResize?.(934, 624, 1);
  renderer.requestRender();
  return floor;
}

/**
 * A floor that shows this. No time goes by while its room is built, however long that takes: two of
 * them, one after the other, are opened at the same moment.
 */
async function openWith(shown: FloorModel): Promise<FloorView> {
  const floor = await open();
  floor.update(shown);
  while (floor.pending) renderer.frame();
  return floor;
}

const world = () => renderer.stage.children[0] as Container;
/** The room, and the plan that takes its place. */
const room = () => world().children[0] as Container;
const standing = () => room().children[2] as Container;

/** All that can be seen of a node: what is where, in which colour and how strong. */
function picture(node: Container, seen: (string | number)[] = []): (string | number)[] {
  if (!node.visible || !node.renderable || node.alpha === 0) return seen;
  seen.push(node.x, node.y, node.scale.x, node.alpha);
  if (node instanceof Sprite) seen.push(node.texture.label ?? '', node.texture.source.width, node.tint);
  if (node instanceof Mesh) seen.push(node.tint, ...(node.geometry as MeshGeometry).positions.slice(0, 4));
  for (const child of node.children) picture(child as Container, seen);
  return seen;
}

beforeEach(() => {
  // A pulse begins.
  vi.useFakeTimers({ now: 1000 * PULSE_MS, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  vi.useRealTimers();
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
    // The same office again: one frame, and nothing is built.
    floor.update(model());
    expect(renderer.run()).toBe(1);
    expect(floor.builds).toBe(1);
  });

  // Issue #4: "without tearing or dropping frames". A frame has 16.7 ms for everything.
  it('takes about 6 ms of a frame for its room, and shows it in one that bakes nothing', async () => {
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const floor = await open();
    renderer.recording.onDraw = () => (clock += 1.7);
    floor.update(model());
    const spent: number[] = [];
    while (floor.pending) {
      const before = clock;
      renderer.wait(FRAME);
      spent.push(clock - before);
    }
    vi.restoreAllMocks();
    // Four drawings are more than 6 ms. Where one page is finished, the next may begin.
    expect(spent.filter((ms) => ms > 4.5 * 1.7).length).toBeLessThanOrEqual(1);
    expect(Math.max(...spent)).toBeLessThan(5.5 * 1.7);
    expect(spent.length).toBeGreaterThan(10);
    expect(spent[spent.length - 1]).toBe(0);
    expect(floor.builds).toBe(1);
  });

  it('takes a model before the renderer has started', async () => {
    const floor = createFloor({} as HTMLElement, { camera: new Camera() });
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
    const cards = () => drawnBy(room().children[0].children[room().children[0].children.length - 1]).length;
    floor.update(model());
    renderer.run();
    floor.update(model({ runnersBusy: 1 }));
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
    renderer.options.onFrame?.(Date.now() + FRAME);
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
    // A world px is 0.79 CSS px here and twice as many on the screen: too many for the pictures at
    // half size.
    const [page] = renderer.recording.used.targets.filter((t) => !t.destroyed).sort((a, b) => b.width - a.width);
    expect((standing().children[0].children[0] as Sprite).texture.source).toBe(page.source);
  });

  // Cards, lights and halos need no baked picture. Without the room they would hang in empty space.
  it('builds its room again after the graphics context came back, shows nothing until then, and tells its host', async () => {
    const states: RendererState[] = [];
    const floor = await open({ onState: (state) => states.push(state) });
    // Without rings that come and go there is as much to see at any moment.
    const busy = { ...floorModel(officeScene('live'), SETTINGS), runnersBusy: 2, reducedMotion: true };
    floor.update(busy);
    while (floor.pending) renderer.wait(FRAME);
    const seen = picture(world()).length;
    renderer.state = 'lost';
    renderer.options.onContextLost?.();
    floor.update({ ...busy, runnersBusy: 1 });
    renderer.state = 'ready';
    renderer.options.onContextRestored?.();
    renderer.requestRender();
    let frames = 0;
    for (; floor.pending; frames++) {
      // Only where the camera is.
      expect(picture(world())).toHaveLength(4);
      renderer.wait(FRAME);
    }
    expect(frames).toBeGreaterThan(1);
    expect(picture(world())).toHaveLength(seen);
    expect(floor.builds).toBe(2);
    expect(states).toEqual(['ready', 'lost', 'ready']);
    floor.dispose();
  });

  it('tells its host when it cannot draw, and leaves the camera and the walks alone from then on', async () => {
    const states: RendererState[] = [];
    const camera = new Camera();
    const floor = createFloor({} as HTMLElement, { camera, onState: (state) => states.push(state) });
    renderer.settle('failed');
    renderer.options.onFailed?.(new Error('no WebGL'));
    await renderer.ready;
    expect(states).toEqual(['failed']);
    floor.update(model());
    floor.walk({ ...officeScene('live').walks[0], startedAt: Date.now() });
    floor.stopWalks();
    const { version } = camera;
    expect(floor.look((camera) => camera.step(1))).toBe(false);
    expect([camera.version, floor.walker('mia'), floor.pending, renderer.wanted]).toEqual([version, undefined, false, false]);
  });

  it('uses the camera of its host, and tells it the size of the stage and of the office', async () => {
    const camera = new Camera();
    const floor = await open({ camera });
    floor.update(model());
    renderer.run();
    expect([camera.base, camera.zoom]).toEqual([Math.min(934 / floorBounds(18, 13).w, 624 / floorBounds(18, 13).h), 1]);
    camera.zoomTo(1.2);
    renderer.requestRender();
    renderer.run();
    const { x, y, scale } = world();
    expect([x, y, scale.x, scale.y]).toEqual([camera.x, camera.y, camera.scale, camera.scale]);
    floor.dispose();
    // It is the host's: what lies over the canvas goes on with it.
    expect(camera.step(-1)).toBe(true);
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
  const done = (desks?: number) => floorModel(officeScene('done', desks), SETTINGS);
  /** Mia brings Ravi a bug report: 432 ms to the tile beside him, 800 ms there, and back. */
  const [walk] = officeScene('live').walks;
  const ROUND = 2 * 432 + 800;
  /** Whoever is on their feet, by how much of them is there. */
  const upright = () => standing().children.filter((c) => c.visible && c.children.length > 8);

  it('are there with their room, and in a new wing not before it', async () => {
    const floor = await open();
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
    const floor = await open();
    floor.update(done());
    renderer.run();
    const drawn = renderer.recording.draws.length;
    floor.update(floorModel(officeScene('frozen'), { ...SETTINGS, selectedId: 'kai', reducedMotion: true }));
    expect(renderer.run()).toBe(1);
    expect([floor.builds, renderer.recording.draws.length]).toEqual([1, drawn]);
  });

  it('walk by the office’s clock, and the canvas rests while they stand still and when they are back', async () => {
    const floor = await open();
    floor.update(done());
    renderer.run();
    const places = () => upright().map((c) => c.x).join();
    const [from, drawn] = [Date.now(), renderer.drawn];
    floor.walk({ ...walk, startedAt: from });
    let [last, steps, at] = [0, 0, places()];
    const seen: (string | undefined)[] = [];
    while (Date.now() < from + 2 * ROUND) {
      if (renderer.wait(FRAME)) last = Date.now() - from;
      if (places() !== at) steps++;
      at = places();
      // Her name goes with her: whoever puts it there asks where she is.
      const mia = floor.walker('mia');
      if (seen[seen.length - 1] !== mia?.phase) seen.push(mia?.phase);
      if (mia?.away === 1) expect(at.split(',').map(Number)).toContain(project(mia.x, mia.y)[0]);
    }
    expect(seen).toEqual(['waiting', 'out', 'burst', 'pause', 'home', undefined]);
    expect(floor.walker('kai')).toBeUndefined();
    expect(last).toBeGreaterThanOrEqual(ROUND);
    expect(last).toBeLessThan(ROUND + 2 * FRAME);
    // She is somewhere else in every frame that she walks.
    expect(steps).toBeGreaterThan((2 * 432) / FRAME - 3);
    expect(upright()).toHaveLength(1);
    // All but the pause after the burst.
    expect(renderer.drawn - drawn).toBeGreaterThan((ROUND - PAUSE_MS) / FRAME - 2);
    expect(renderer.drawn - drawn).toBeLessThan((ROUND - PAUSE_MS) / FRAME + 4);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stay at their desks when they are stuck, whatever was asked of them', async () => {
    const floor = await open();
    floor.update(floorModel(officeScene('live'), { ...SETTINGS, reducedMotion: true }));
    renderer.run();
    floor.walk({ ...walk, agentId: 'ravi', toAgentId: 'mia', startedAt: Date.now() });
    expect(renderer.run()).toBe(1);
    expect(upright()).toHaveLength(1);
  });

  it('do not set out while a room is baked if they are to stay, as it turns out', async () => {
    const floor = await open();
    floor.update(done());
    renderer.run();
    const counters = globalThis.__officeFloor!;
    counters.reset();
    // Night falls and Mia is told to stop, just as she has something for Ravi.
    const { people, ...night } = floorModel(officeScene('done'), { ...SETTINGS, mode: 'night' });
    floor.update({ ...night, people: people.map((p) => (p.id === 'mia' ? { ...p, state: 'paused' } : p)) });
    floor.walk({ ...walk, startedAt: Date.now() });
    floor.walk({ ...walk, agentId: 'kai', startedAt: Date.now() });
    const { drawn, recording } = renderer;
    recording.gl.late = 8;
    let frames = 0;
    while (floor.pending) {
      expect([floor.walker('mia'), floor.walker('kai')]).toEqual([undefined, undefined]);
      frames += renderer.wait(FRAME);
    }
    // One picture with the news and one with the new room. Kai waits, and that looks the same.
    expect(renderer.drawn - drawn).toBe(2);
    expect(frames).toBeGreaterThan(8);
    renderer.run();
    expect([floor.builds, counters.made().map((w) => w.id)]).toEqual([2, ['kai']]);
    floor.dispose();
  });

  it('are as fast as they are told to be', async () => {
    const roundsOf = async (walkMsPerTile?: number) => {
      const floor = await open({ walkMsPerTile });
      floor.update(done());
      renderer.run();
      floor.walk({ ...walk, startedAt: Date.now() });
      do renderer.wait(FRAME);
      while (floor.walker('mia'));
      const [{ trip }] = globalThis.__officeFloor!.made();
      floor.dispose();
      return trip.stops[trip.stops.length - 1].arrive - trip.stops[0].leave;
    };
    expect([await roundsOf(), await roundsOf(WALK_MS_PER_TILE / 2)]).toEqual([ROUND, (ROUND + BURST_MS + PAUSE_MS) / 2]);
  });

  it('go home when the office is read afresh', async () => {
    const floor = await open();
    floor.update(done());
    renderer.run();
    floor.walk({ ...walk, startedAt: Date.now() });
    renderer.run(10);
    expect(upright()).toHaveLength(2);
    floor.stopWalks();
    const from = Date.now();
    renderer.run();
    expect(Date.now() - from).toBeLessThan(STOP_FADE_MS + 3 * FRAME);
    expect(upright()).toHaveLength(1);
  });

  // Plan P3.1: "render on demand". A walk under a clock that stands still, as in a test, costs
  // nothing.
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

  it('are not drawn again for a frame in which nobody has anything new to show, although time goes by', async () => {
    const floor = await open();
    floor.update(done());
    renderer.run();
    const { drawn, recording } = renderer;
    // The room is baked again, and once more, since the graphics are slow and lose a piece of it.
    // Only the frames with the news and with the new room differ from the one before.
    Object.assign(recording.gl, { late: 8, errors: [recording.gl.INVALID_OPERATION] });
    let ms = 0;
    const watch = vi.spyOn(performance, 'now').mockImplementation(() => ms++);
    floor.update({ ...done(), mode: 'night' });
    expect(renderer.run()).toBeGreaterThan(2 * (20 + 8));
    watch.mockRestore();
    expect(renderer.drawn).toBe(drawn + 2);
  });

  it('do not walk back when the clock does, and go home when somebody sets it', async () => {
    let shift = 0;
    const floor = await open({ clock: () => Date.now() + shift });
    floor.update(done());
    renderer.run();
    floor.walk({ ...walk, startedAt: Date.now() });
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
    const [from, { drawn }] = [Date.now(), renderer];
    renderer.run();
    expect(Date.now() - from).toBeLessThan(STOP_FADE_MS + 3 * FRAME);
    expect(upright()).toHaveLength(1);
    // By the new time they have not even left: the very next picture has them at home.
    expect(renderer.drawn - drawn).toBe(1);
  });
});

// Board, #9: "Hiring agents past 8 and 16 seats expands wings cleanly, updates A* walkable grid, and
// refits camera smoothly."
describe('an office that grows', () => {
  /** So many people at desks, and more who were hired just now. */
  const staff = (desks: number, hires = 0, over: Partial<FloorSettings> = {}) => floorModel(officeScene('done', desks, Date.now(), Array.from({ length: hires }, () => Date.now())), { ...SETTINGS, ...over });
  /** How much there is of each desk that is coming in. */
  const comingIn = () => standing().children.flatMap(({ children }) => (children.length === 2 && children[1].alpha > 0 && children[1].alpha < 1 ? [children[1].alpha] : []));
  const view = () => [world().x, world().y, world().scale.x];
  /** Runs frames until none is asked for, and gives what `see` finds in each. */
  function each<T>(see: () => T): T[] {
    const seen: T[] = [];
    while (renderer.wanted && seen.length < 300) {
      renderer.wait(FRAME);
      seen.push(see());
    }
    return seen;
  }
  /** A floor that has shown this for a while. */
  async function settled(first: FloorModel) {
    const camera = new Camera();
    const floor = await open({ camera });
    floor.update(first);
    renderer.run();
    return { floor, camera };
  }

  it('lets a new desk come in, in the room that is there', async () => {
    const { floor } = await settled(staff(9));
    const [before, draws] = [view(), renderer.recording.draws.length];
    floor.update(staff(9, 1));
    const shares = each(() => comingIn());
    // It is all there with the first frame after 220 ms, and then the floor rests.
    expect(shares.length).toBe(Math.ceil(ENTRY_MS / FRAME) + 1);
    const steps = shares.slice(1, -1).flat();
    expect(steps).toHaveLength(shares.length - 2);
    expect(steps.every((share, i) => i === 0 || share > steps[i - 1])).toBe(true);
    expect([floor.builds, renderer.recording.draws.length, view()]).toEqual([1, draws, before]);
  });

  // "Rebuild cached static scene layer once when wing count increases."
  it('opens a wing with the ninth desk: one new room, and from the frame it is there the desk comes in and the view goes to fit it', async () => {
    const { floor, camera } = await settled(staff(8));
    const [before, old] = [view(), floor.model?.layout];
    // Every step of the bake takes a ms.
    let ms = 0;
    const watch = vi.spyOn(performance, 'now').mockImplementation(() => ms++);
    floor.update(staff(8, 1));
    const frames = each(() => ({ at: Date.now(), wings: floor.model?.layout.wings, builds: floor.builds, desks: comingIn().length, moving: camera.moving, view: view() }));
    watch.mockRestore();
    const built = frames.findIndex((f) => f.builds === 2);
    expect(built).toBeGreaterThan(5);
    expect(frames.slice(0, built).every((f) => f.wings === 0 && f.desks === 0 && !f.moving && f.view.join() === before.join())).toBe(true);
    expect(old?.desk_slots).toHaveLength(10);
    expect(floor.model?.layout.desk_slots.filter((s) => !s.agent_id).map((s) => s.id)).toEqual(Array.from({ length: 9 }, (_, i) => `E${i + 2}`));
    // The first frame with the new room still has the old view, then there is no jump.
    expect(frames[built]).toMatchObject({ wings: 1, moving: true, view: before });
    expect(frames[built + 1].desks).toBe(1);
    const scales = frames.slice(built).map((f) => f.view[2]);
    expect(scales.every((s, i) => i === 0 || s < scales[i - 1])).toBe(true);
    expect(frames[frames.length - 1].at - frames[built].at).toBe(Math.ceil(REFIT_MS / FRAME) * FRAME);
    expect([camera.fitted, camera.zoom]).toEqual([true, camera.fitZoom]);
    expect(camera.zoom).toBeLessThan(0.75);
    expect(floor.builds).toBe(2);
  });

  // "respecting user zoom if unchanged"
  it('leaves a view alone that somebody has moved', async () => {
    const { floor, camera } = await settled(staff(8));
    floor.look((c) => c.zoomTo(1.25));
    renderer.run();
    const before = view();
    floor.update(staff(8, 1));
    renderer.run();
    expect([floor.builds, view(), camera.fitted]).toEqual([2, before, false]);
  });

  // "Reduced motion skips scale/pan animations and settles immediately."
  it('is there at once with reduced motion: the frame with the new room is the last one', async () => {
    const { floor, camera } = await settled(staff(8, 0, { reducedMotion: true }));
    // Its host says so to the camera.
    camera.instant = true;
    floor.update(staff(8, 1, { reducedMotion: true }));
    const frames = each(() => ({ builds: floor.builds, desks: comingIn().length, moving: camera.moving, zoom: camera.zoom }));
    expect(frames.filter((f) => f.builds === 2)).toEqual([{ builds: 2, desks: 0, moving: false, zoom: camera.fitZoom }]);
  });

  it('shows the first floor plan at once, with a wing and somebody who was just hired', async () => {
    const camera = new Camera();
    const floor = await open({ camera });
    floor.update(staff(8, 1));
    const frames = each(() => ({ builds: floor.builds, desks: comingIn().length, moving: camera.moving, fits: camera.zoom === camera.fitZoom }));
    expect(frames.filter((f) => f.builds > 0)).toEqual([{ builds: 1, desks: 0, moving: false, fits: true }]);
  });

  it('shows people at once who were hired while it was out of touch', async () => {
    const { floor } = await settled(floorModel(officeScene('done', 9, Date.now()), SETTINGS));
    floor.update(floorModel(officeScene('done', 9, Date.now(), [Date.now() - 60_000]), SETTINGS));
    expect(renderer.run()).toBe(1);
    expect(comingIn()).toEqual([]);
  });

  it('forgets nobody when much happens between two frames', async () => {
    const { floor } = await settled(staff(9));
    floor.update(staff(9, 1));
    floor.update(staff(9, 3));
    floor.update(staff(9, 3, { selectedId: 'ben' }));
    renderer.run(3);
    expect(comingIn()).toHaveLength(3);
  });

  it('fits the view again when a wing is taken down', async () => {
    const { floor, camera } = await settled(staff(9));
    floor.update(staff(8));
    renderer.run();
    expect([floor.builds, camera.zoom, camera.moving, floor.model?.layout.wings]).toEqual([2, 1, false, 0]);
  });

  it('grows from 8 to 9, 17 and 25 people while everybody walks', { timeout: 30_000 }, async () => {
    const { floor } = await settled(staff(8));
    const ids = () => floor.model!.layout.desk_slots.flatMap((s) => (s.agent_id && s.agent_id !== 'theo' ? [s.agent_id] : []));
    let most = 0;
    for (const desks of [9, 17, 25]) {
      const everybody = ids();
      for (const [i, agentId] of everybody.entries()) floor.walk({ ...walkBetween(agentId, everybody[(i + 5) % everybody.length]), startedAt: Date.now() });
      renderer.wait(400);
      most = Math.max(most, standing().children.filter((c) => c.visible && c.children.length > 8).length);
      floor.update(staff(desks - 1, 1));
      renderer.wait(600);
      expect([floor.pending, floor.model?.layout.wings]).toEqual([false, (desks - 1) / 8]);
      // Somebody goes to see the new colleague, in the wing that was not there a moment ago.
      const [newest] = ids().slice(-1);
      floor.walk({ ...walkBetween('sam', newest), startedAt: Date.now() });
      renderer.wait(3 * FRAME);
      const { goal, stops } = floor.walker('sam')!.trip;
      const { seat } = floor.model!.layout.desk_slots.find((s) => s.agent_id === newest)!;
      // The tile beside the chair. Desks in the wings stand a little off the tiles.
      expect(Math.hypot(stops[goal].x - seat.x, stops[goal].y - seat.y)).toBeLessThan(1.75);
      renderer.run(20_000);
      expect([...everybody, 'sam'].filter((id) => floor.walker(id))).toEqual([]);
    }
    expect(floor.builds).toBe(4);
    expect(most).toBeGreaterThan(8);
    expect(standing().children.filter((c) => c.visible && c.children.length > 8)).toHaveLength(1);
  });

  const walkBetween = (agentId: string, toAgentId: string) => ({ ...officeScene('live').walks[0], agentId, toAgentId });
});

// Plan P3.11, acceptance of #12: "Toggling Iso ↔ Plan switches instantaneously with zero lost
// selections, walks, or state."
describe('the plan of the office', () => {
  const STATES: VisibleState[] = ['idle', 'working', 'working', 'waiting', 'paused', 'error'];
  const plan = () => world().children[1] as Container;
  const as = (perspective: FloorPerspective, model: FloorModel): FloorModel => ({ ...model, perspective });
  const done = (over: Partial<FloorModel> = {}) => ({ ...floorModel(officeScene('done', 8, Date.now()), SETTINGS), ...over });
  const live = (over: Partial<FloorModel> = {}) => ({ ...floorModel(officeScene('live', 8, Date.now()), SETTINGS), ...over });
  const between = (agentId: string, toAgentId: string) => ({ ...officeScene('live').walks[0], agentId, toAgentId, startedAt: Date.now() });
  /**
   * All that can be seen of the room. What stands as far away as something beside it may be painted
   * before or after that: `painter.test.ts` shows that the two are never over one another. Marks on
   * the floor are in the order in which they were first needed.
   */
  const pictureOfRoom = (stage: Container) => {
    const [back, marks, things] = (stage.children[0].children[0] as Container).children;
    const [routes, ...halos] = marks.children as Container[];
    const each = (nodes: readonly Container[]) => nodes.map((node) => picture(node).join()).filter(Boolean).sort();
    return JSON.stringify([picture(back), routes.visible && each(routes.children), each(halos), each(things.children)]);
  };
  /** A floor that shows this and has nothing left to do. */
  async function settled(first: FloorModel, options: Partial<FloorOptions> = {}) {
    const camera = new Camera();
    const floor = await open({ camera, ...options });
    floor.update(first);
    renderer.run();
    return { floor, camera };
  }

  it('takes the place of the room with the next frame, and the view fits it', async () => {
    const { floor, camera } = await settled(live({ people: [], runnersBusy: 0 }));
    expect([room().visible, plan().visible]).toEqual([true, false]);
    const { drawn } = renderer;
    floor.update(as('plan', live({ people: [], runnersBusy: 0 })));
    expect(renderer.run()).toBe(1);
    expect([room().visible, plan().visible, renderer.drawn - drawn, floor.model?.perspective]).toEqual([false, true, 1, 'plan']);
    const { x, y, w, h } = planBounds(18, 13);
    expect([camera.zoom, camera.fitted, camera.moving, camera.scale]).toEqual([1, true, false, Math.min(934 / w, 624 / h)]);
    expect(world().x + (x + w / 2) * world().scale.x).toBeCloseTo(934 / 2, 6);
    expect(world().y + (y + h / 2) * world().scale.y).toBeCloseTo(624 / 2, 6);
    // And back, without baking anything.
    floor.update(live({ people: [], runnersBusy: 0 }));
    expect(renderer.run()).toBe(1);
    expect([room().visible, plan().visible, floor.builds, renderer.drawn - drawn]).toEqual([true, false, 1, 2]);
  });

  it('shows the same office as the room when one comes back to it, whatever has happened meanwhile', { timeout: 30_000 }, async () => {
    const seen = { compared: 0, walking: 0, plan: 0 };
    for (const seed of [4, 5, 6]) {
      const next = random(seed);
      const pick = <T,>(of: readonly T[]) => of[Math.floor(next() * of.length)];
      const states: Record<string, VisibleState> = {};
      let staff = 8;
      let looks: Partial<FloorModel> = {};
      const model = (): FloorModel => {
        const office = floorModel(officeScene('done', staff, Date.now()), SETTINGS);
        return { ...office, people: office.people.map((p) => ({ ...p, state: states[p.id] ?? p.state, selected: p.id === 'kai' })), ...looks };
      };
      // Pulses begin with an office.
      const steady = await openWith(model());
      const steadyRenderer = renderer;
      const turning = await openWith(model());
      const turningRenderer = renderer;
      for (const r of [steadyRenderer, turningRenderer]) r.run();
      let view: FloorPerspective = 'iso';
      const wrong: string[] = [];
      for (const end = Date.now() + 25_000; Date.now() < end; ) {
        const what = next();
        if (what < 0.03) view = view === 'iso' ? 'plan' : 'iso';
        else if (what < 0.05) states[pick(Object.keys(officeScene('done', staff).agents))] = pick(STATES);
        else if (what < 0.053) looks = { mode: pick(['day', 'night'] as const), runnersBusy: pick([0, 1, 2]) };
        else if (what < 0.055) staff = pick([8, 9, 16, 17]);
        if (what < 0.055) {
          steady.update(model());
          turning.update(as(view, model()));
          // News waits for a room that is being baked, but not for one under the plan. So no time goes
          // by until both have theirs.
          while (steady.pending) steadyRenderer.frame();
          while (turning.pending) turningRenderer.frame();
        } else if (what < 0.075) {
          const ids = Object.keys(officeScene('done', staff).agents);
          const walk = between(pick(ids), pick(ids));
          for (const floor of [steady, turning]) floor.walk(walk);
        } else if (what < 0.076) for (const floor of [steady, turning]) floor.stopWalks();
        vi.advanceTimersByTime(FRAME);
        steadyRenderer.wanted = true;
        steadyRenderer.frame();
        turningRenderer.frame();
        // Everybody is where they would be, in either view, and on the same way.
        const [there, here] = [steady, turning].map((floor) =>
          turning.model!.people.flatMap(({ id }) => {
            const w = floor.walker(id);
            return w ? [[id, w.phase, w.x, w.y, w.away, w.trip]] : [];
          }),
        );
        if (JSON.stringify(there) !== JSON.stringify(here)) wrong.push(`${seed}: walks at ${end - Date.now()}`);
        seen.walking += Number(here.length > 0);
        if (turning.model!.perspective === 'plan') {
          seen.plan++;
          continue;
        }
        seen.compared++;
        const [wanted, screen] = [steadyRenderer, turningRenderer].map((r) => pictureOfRoom(r.stage));
        if (screen !== wanted) wrong.push(`${seed}: picture at ${end - Date.now()}`);
      }
      expect(wrong.slice(0, 5)).toEqual([]);
      for (const floor of [steady, turning]) floor.dispose();
      expect(vi.getTimerCount()).toBe(0);
    }
    expect(Math.min(seen.compared, seen.walking, seen.plan)).toBeGreaterThan(500);
  });

  // "low-power floor mode"
  it('is drawn when somebody sets out and while a packet lands, and not while they walk', async () => {
    const seen: Pt[] = [];
    const { floor } = await settled(as('plan', done()), {
      onFrame: (floor) => {
        const mia = floor.walker('mia');
        if (mia) seen.push([mia.x, mia.y]);
      },
    });
    floor.walk(between('mia', 'nora'));
    const pictures: Record<string, number> = {};
    let frames = 0;
    do {
      const { drawn } = renderer;
      frames += renderer.wait(FRAME);
      const phase = floor.walker('mia')?.phase ?? 'back';
      pictures[phase] = (pictures[phase] ?? 0) + renderer.drawn - drawn;
    } while (floor.walker('mia'));
    // The news itself, her way, four specks for 400 ms, and the end of them.
    expect(pictures).toEqual({ waiting: 1, out: 1, burst: BURST_MS / FRAME, pause: 1, home: 0, back: 0 });
    expect(frames).toBeGreaterThan(100);
    // Whoever puts her on the page hears of every step.
    expect(new Set(seen.map(String)).size).toBeGreaterThan(80);
    expect([renderer.wanted, vi.getTimerCount()]).toEqual([false, 0]);
  });

  // Under a clock that stands still, as in a test, this would keep a computer without a graphics card
  // busy for good.
  it('is drawn once for each moment, however many frames that has', async () => {
    let now = 5000;
    const floor = await open({ clock: () => now });
    const staff = (scene: 'live' | 'done', hires: number[]) => as('plan', floorModel(officeScene(scene, 9, now, hires), SETTINGS));
    floor.update(staff('done', []));
    renderer.run();
    // Somebody gets stuck, somebody new comes in, and Mia has something for Nora.
    floor.update(staff('live', [now]));
    floor.walk({ ...between('mia', 'nora'), startedAt: now });
    const [seen, again] = [new Set<string>(), [] as number[]];
    do {
      renderer.wait(3 * FRAME);
      const { drawn } = renderer;
      renderer.wait(3 * FRAME);
      if (renderer.drawn > drawn) again.push(now);
      seen.add(floor.walker('mia')!.phase);
      now += FRAME;
      renderer.wait(FRAME);
    } while (floor.walker('mia'));
    expect([again, [...seen]]).toEqual([[], ['waiting', 'out', 'burst', 'pause', 'home']]);
  });

  // DS-Layout: "Three slow blinks when an agent needs you, then a steady red halo."
  it('blinks for whoever is stuck, on the button over their desk: for the canvas that is no picture', async () => {
    const seen: number[] = [];
    const { floor } = await settled(as('plan', done()), { onFrame: (floor) => seen.push(floor.beacon('ravi')) });
    expect([renderer.wanted, floor.beacon('ravi')]).toEqual([false, 1]);
    const { drawn } = renderer;
    seen.length = 0;
    floor.update(as('plan', live()));
    const frames = renderer.run();
    // Whoever shows the button hears of each frame, and the canvas has one new picture: the news.
    expect([seen.length, renderer.drawn - drawn, seen[frames - 1]]).toEqual([frames, 1, 1]);
    expect(frames * FRAME).toBeGreaterThan(BLINKS * BLINK_MS - FRAME);
    expect(frames * FRAME).toBeLessThan(BLINKS * BLINK_MS + 3 * FRAME);
    expect(Math.min(...seen)).toBeCloseTo(0.35, 2);
    // It goes on in the room where it was, and the other way round.
    floor.update(as('plan', live({ people: [] })));
    renderer.run();
    floor.update(as('plan', live()));
    renderer.wait(500);
    const halfway = floor.beacon('ravi');
    floor.update(live());
    renderer.frame();
    expect(halfway).toBeLessThan(0.5);
    expect(floor.beacon('ravi')).toBe(halfway);
  });

  it('has a new colleague’s desk come in, and then rests', async () => {
    const staff = (hires: number[]) => as('plan', floorModel(officeScene('done', 9, Date.now(), hires), SETTINGS));
    const { floor } = await settled(staff([]));
    const { drawn } = renderer;
    floor.update(staff([Date.now()]));
    const frames = renderer.run();
    // 220 ms.
    expect(frames * FRAME).toBeGreaterThan(ENTRY_MS - FRAME);
    expect(frames * FRAME).toBeLessThan(ENTRY_MS + 3 * FRAME);
    expect([renderer.drawn - drawn, renderer.wanted, vi.getTimerCount()]).toEqual([frames, false, 0]);
    // With reduced motion it is there with one picture.
    const { floor: still } = await settled({ ...staff([]), reducedMotion: true });
    const before = renderer.drawn;
    still.update({ ...staff([Date.now()]), reducedMotion: true });
    renderer.run();
    expect(renderer.drawn - before).toBe(1);
  });

  it('rests while people work: nothing pulses in it', async () => {
    const { floor } = await settled(as('plan', live({ runnersBusy: 2 })));
    expect([renderer.wanted, vi.getTimerCount()]).toEqual([false, 0]);
    vi.advanceTimersByTime(3_600_000);
    expect(renderer.wanted).toBe(false);
    const { drawn } = renderer;
    floor.update(as('plan', live({ board: { ...live().board, done: 1 } })));
    expect([renderer.run(), renderer.drawn - drawn]).toEqual([1, 1]);
    floor.look((camera) => camera.step(1));
    renderer.run();
    expect(renderer.drawn - drawn).toBeGreaterThan(10);
    // The room goes on where it would be by now.
    floor.update(live({ runnersBusy: 2 }));
    renderer.run(1);
    expect(renderer.wanted || vi.getTimerCount() > 0).toBe(true);
  });

  it('is there at once when an office opens with it, and the room is ready under it', async () => {
    let ms = 0;
    const watch = vi.spyOn(performance, 'now').mockImplementation(() => ms++);
    const floor = await open();
    floor.update(as('plan', done()));
    renderer.wait(FRAME);
    expect([floor.pending, floor.builds, floor.model?.perspective, plan().visible, renderer.drawn]).toEqual([false, 0, 'plan', true, 1]);
    expect(plan().children[2].children).toHaveLength(10);
    // Nobody waits for the room, and its baking is no picture.
    expect(renderer.run()).toBeGreaterThan(10);
    expect([floor.builds, renderer.drawn]).toEqual([1, 1]);
    floor.update(done());
    expect(renderer.run()).toBe(1);
    watch.mockRestore();
    const mine = pictureOfRoom(renderer.stage);
    await settled(done());
    expect(mine).toBe(pictureOfRoom(renderer.stage));
  });

  it('stays until the room is there for whoever turns to it too soon', async () => {
    let ms = 0;
    const watch = vi.spyOn(performance, 'now').mockImplementation(() => ms++);
    const floor = await open();
    floor.update(as('plan', done()));
    renderer.run(2);
    floor.update(done());
    const seen: string[] = [];
    while (renderer.wanted) {
      renderer.wait(FRAME);
      seen.push(`${floor.model?.perspective} ${floor.builds} ${floor.pending}`);
    }
    watch.mockRestore();
    const first = seen.indexOf('iso 1 false');
    expect(first).toBeGreaterThan(10);
    expect(new Set(seen.slice(0, first))).toEqual(new Set(['plan 0 true']));
    expect(room().visible).toBe(true);
  });

  it('does not wait for a new wing or another theme, and bakes the room for them without a new picture', async () => {
    const { floor, camera } = await settled(as('plan', done()));
    const grown = (over: Partial<FloorModel> = {}) => ({ ...floorModel(officeScene('done', 9, Date.now()), SETTINGS), perspective: 'plan' as const, ...over });
    const { zoom } = camera;
    let [{ drawn }, ms] = [renderer, 0];
    const watch = vi.spyOn(performance, 'now').mockImplementation(() => ms++);
    floor.update(grown());
    renderer.wait(FRAME);
    // The desks of the wing are there, and the view is on its way.
    expect([floor.model?.layout.wings, plan().children[2].children.length, camera.moving, camera.zoom]).toEqual([1, 18, true, zoom]);
    renderer.wait(REFIT_MS + 2 * FRAME);
    expect([camera.moving, camera.zoom, camera.fitted]).toEqual([false, camera.fitZoom, true]);
    renderer.run();
    expect(floor.builds).toBe(2);
    ({ drawn } = renderer);
    floor.update(grown({ mode: 'night' }));
    expect(renderer.run()).toBeGreaterThan(10);
    expect([floor.builds, renderer.drawn - drawn]).toEqual([3, 1]);
    watch.mockRestore();
  });

  it('is drawn again on the canvas that a lost graphics context leaves empty', async () => {
    const { floor } = await settled(as('plan', done()));
    const { drawn } = renderer;
    renderer.state = 'lost';
    renderer.options.onContextLost?.();
    renderer.state = 'ready';
    renderer.options.onContextRestored?.();
    renderer.requestRender();
    renderer.wait(FRAME);
    expect(renderer.drawn).toBe(drawn + 1);
    renderer.run();
    // And the room under it has its pictures again.
    expect([renderer.drawn, floor.builds]).toEqual([drawn + 1, 2]);
  });

  it('is no picture of the room for whoever counts, but people walk through it as well', async () => {
    const { floor } = await settled(as('plan', done()));
    const counters = globalThis.__officeFloor!;
    counters.reset();
    floor.walk(between('mia', 'nora'));
    do renderer.wait(FRAME);
    while (floor.walker('mia'));
    expect(counters.report()).toMatchObject({ walking: 0, mostWalking: 1, arrived: 1, collisions: 0, closest: null });
    expect(counters.made()).toMatchObject([{ id: 'mia', fade: false, stoppedAt: null }]);
    floor.dispose();
  });
});

// Plan P3.9: "One ticker drives them all, and the canvas renders on demand when nothing animates."
// How each signal goes is in `signals.test.ts`.
describe('sleep', () => {
  const HOUR = 3_600_000;
  const live = (over: Partial<FloorModel> = {}) => ({ ...floorModel(officeScene('live'), SETTINGS), ...over });
  /** This scene, with these people in other states. */
  const but = (scene: OfficeScene, states: Readonly<Record<string, VisibleState>>, over: Partial<FloorModel> = {}): FloorModel => {
    const office = floorModel(officeScene(scene), SETTINGS);
    return { ...office, people: office.people.map((p) => ({ ...p, state: states[p.id] ?? p.state })), ...over };
  };
  /** A floor that shows this and has built its room. */
  async function show(shown: FloorModel, options?: Partial<FloorOptions>): Promise<FloorView> {
    const floor = await open(options);
    floor.update(shown);
    for (let i = 0; floor.pending && i < 300; i++) renderer.run(1);
    expect(floor.pending).toBe(false);
    return floor;
  }

  it('is all there is in an idle office, for hours, until something happens: then the next frame shows it', async () => {
    const floor = await show(but('done', {}));
    renderer.run();
    const wakes: [string, () => void][] = [
      ['somebody starts to work', () => floor.update(but('done', { kai: 'working' }))],
      ['somebody is stuck', () => floor.update(but('done', { ravi: 'error' }))],
      ['a build runs', () => floor.update(but('done', {}, { runnersBusy: 1 }))],
      ['somebody brings something', () => floor.walk({ ...officeScene('live').walks[0], startedAt: Date.now() })],
      ['the camera moves', () => void floor.look((camera) => camera.step(1))],
      ['a pointer drags the floor', () => void floor.look((camera) => camera.panBy(-5, 0))],
      ['the office is read afresh', () => floor.stopWalks()],
    ];
    for (const [what, wake] of wakes) {
      const { drawn } = renderer;
      expect([what, renderer.wanted, vi.getTimerCount()]).toEqual([what, false, 0]);
      vi.advanceTimersByTime(HOUR);
      expect([what, renderer.wanted]).toEqual([what, false]);
      wake();
      expect([what, renderer.wanted]).toEqual([what, true]);
      renderer.run(1);
      expect([what, renderer.drawn]).toEqual([what, drawn + 1]);
      floor.update(but('done', {}));
      floor.stopWalks();
      renderer.run();
    }
  });

  it('comes between the pulses of whoever is working, and between the steps of a pulse', async () => {
    await show(but('done', { kai: 'working' }));
    renderer.wait(3 * PULSE_MS - (Date.now() % PULSE_MS) - FRAME);
    const { drawn } = renderer;
    const frames = renderer.wait(10 * PULSE_MS);
    // A ring grows in 40 steps, the quick ones two or three to a frame.
    expect((renderer.drawn - drawn) / 10).toBeGreaterThan(20);
    expect((renderer.drawn - drawn) / 10).toBeLessThan(35);
    // Now and then a frame comes a few ms too early for the next step.
    expect(frames / 10).toBeLessThan(45);
  });

  // The baselines of whole screens show an office at a time of today's.
  it('ends with the same picture so long after a floor was opened, whatever day that is', async () => {
    const seen: ReturnType<typeof picture>[] = [];
    for (const day of [0, 1, 2]) {
      const opened = 1000 * PULSE_MS + day * 24 * HOUR;
      vi.setSystemTime(opened);
      const floor = await show(but('done', { kai: 'working' }, { runnersBusy: 1 }));
      // However long the room took.
      renderer.wait(opened + 5000 - Date.now());
      seen.push(picture(renderer.stage));
      floor.dispose();
    }
    expect(seen.slice(1)).toEqual([seen[0], seen[0]]);
  });

  it('comes after the three blinks of a beacon, which stays on', async () => {
    const floor = await show(but('done', {}));
    renderer.run();
    floor.update(but('done', { ravi: 'error' }));
    const from = Date.now();
    renderer.run();
    expect(Date.now() - from).toBeGreaterThanOrEqual(BLINKS * BLINK_MS);
    expect(Date.now() - from).toBeLessThan(BLINKS * BLINK_MS + 3 * FRAME);
    vi.advanceTimersByTime(HOUR);
    expect(renderer.wanted).toBe(false);
  });

  it('is not disturbed by anything with reduced motion', async () => {
    await show(live({ reducedMotion: true, runnersBusy: 2 }));
    renderer.run();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(HOUR);
    expect(renderer.wanted).toBe(false);
  });

  it('lasts while the clock stands still, whatever there is to see', async () => {
    const now = 5000;
    const floor = await show(live(), { clock: () => now });
    renderer.run();
    const { drawn } = renderer;
    renderer.wait(1000);
    expect(renderer.drawn).toBe(drawn);
    floor.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('shows the lights of the racks as bright as they are by now', async () => {
    const floor = await show(but('done', {}, { runnersBusy: 1 }));
    const lights = () => standing().children[0].children.flatMap((part) => part.children.map((light) => light.alpha));
    const seen = new Set<string>();
    for (let i = 0; i < LED_MS / FRAME; i++) {
      renderer.wait(FRAME);
      for (const alpha of lights()) seen.add(alpha.toFixed(2));
    }
    // From bright to dark and back, by 5 % at a time.
    expect([...seen].sort()).toEqual(Array.from({ length: 15 }, (_, i) => (0.3 + i / 20).toFixed(2)));
    floor.update(but('done', {}));
    renderer.run();
    expect(lights().every((alpha) => alpha === 1)).toBe(true);
  });

  // TC-UI-01: "Assert via CDP Performance Timeline that no main-thread JavaScript task exceeds
  // 16.0ms", while the inspector lays out new code thirty times a second.
  describe('gives way to whoever needs a frame', () => {
    let turns: FrameRequestCallback[] = [];
    beforeEach(() => {
      vi.stubGlobal('requestAnimationFrame', (turn: FrameRequestCallback) => turns.push(turn));
    });
    afterEach(() => {
      turns = [];
      vi.unstubAllGlobals();
    });

    /** The next frame, which somebody may have claimed. Gives whether the floor was drawn. */
    function frame(claimed: boolean, claimFirst = true): boolean {
      if (claimed) claimFrame();
      const { drawn } = renderer;
      vi.advanceTimersByTime(FRAME);
      const others = () => turns.splice(0).forEach((turn) => turn(Date.now()));
      if (claimFirst) others();
      renderer.frame();
      others();
      return renderer.drawn > drawn;
    }

    for (const claimFirst of [true, false]) {
      it(`pulses, beacons and lights take the next one, when the floor’s turn comes ${claimFirst ? 'after' : 'before'} the other’s`, async () => {
        await show(but('done', { kai: 'working', ravi: 'error' }, { runnersBusy: 1 }));
        renderer.run(1);
        const drawn = Array.from({ length: 300 }, (_, i) => frame(i % 2 === 1, claimFirst));
        expect(drawn.filter((yes, i) => yes && i % 2 === 1)).toEqual([]);
        // The beacon blinks for 3 s, and after that no step of the others is lost.
        const free = drawn.filter((_, i) => i % 2 === 0);
        expect(free.slice(0, 90).every(Boolean)).toBe(true);
        expect(free.slice(100).filter(Boolean).length).toBeGreaterThan(20);
      });
    }

    it('and nothing waits twice, however many are claimed', async () => {
      const floor = await show(but('done', {}));
      renderer.run();
      floor.update(but('done', { ravi: 'error' }));
      renderer.run(1);
      const drawn = Array.from({ length: 100 }, () => frame(true));
      expect(drawn).toEqual(drawn.map((_, i) => i % 2 === 1));
      // The same for a room: it is ready after twice as many frames at most.
      floor.update(but('done', {}, { mode: 'night' }));
      const { builds } = floor;
      let frames = 0;
      for (; floor.pending; frames++) frame(true);
      expect(floor.builds).toBe(builds + 1);
      expect(frames).toBeLessThan(300);
    });

    it('but news, a moving camera and people on their way do not wait', async () => {
      const camera = new Camera();
      const floor = await show(but('done', {}), { camera });
      renderer.run();
      floor.update(but('done', { kai: 'paused' }));
      expect(frame(true)).toBe(true);
      renderer.run();
      floor.look((camera) => camera.step(1));
      let moves = 0;
      for (; moves === 0 || camera.moving; moves++) expect(frame(true)).toBe(true);
      expect(moves).toBeGreaterThan(10);
      renderer.run();
      const [walk] = officeScene('live').walks;
      floor.walk({ ...walk, startedAt: Date.now() });
      renderer.wait(3 * FRAME);
      let steps = 0;
      for (; floor.walker(walk.agentId)?.phase === 'out'; steps++) expect(frame(true)).toBe(true);
      expect(steps).toBeGreaterThan(20);
    });
  });

  // The proof of all the rest: whoever sleeps too long, or does not draw what has changed, is found
  // out.
  it('is invisible: at every moment the screen shows what it would if every frame were drawn', { timeout: 30_000 }, async () => {
    const STATES: VisibleState[] = ['idle', 'working', 'working', 'waiting', 'paused', 'error'];
    let [frames, drawn] = [0, 0];
    for (const seed of [1, 2, 3]) {
      const next = random(seed);
      const states: Record<string, VisibleState> = {};
      const team = officeScene('done').agents;
      const ids = Object.keys(team);
      const pick = <T,>(of: readonly T[]) => of[Math.floor(next() * of.length)];

      // Pulses begin with an office.
      const lazy = await openWith(but('done', {}));
      const lazyRenderer = renderer;
      const eager = await openWith(but('done', {}));
      const eagerRenderer = renderer;
      const both = (act: (floor: FloorView) => void) => [lazy, eager].forEach(act);
      lazyRenderer.run();
      eagerRenderer.run();

      let [screen, news] = [picture(lazyRenderer.stage), 0];
      const wrong: string[] = [];
      const before = lazyRenderer.drawn;
      for (const [from, end] = [Date.now(), Date.now() + 40_000]; Date.now() < end; ) {
        if (Date.now() >= news) {
          news = Date.now() + next() * (next() < 0.5 ? 300 : 6000);
          const what = next();
          if (what < 0.4) {
            const [a, b] = [pick(ids), pick(ids)];
            both((floor) => floor.walk({ ...officeScene('live').walks[0], agentId: a, toAgentId: b, startedAt: Date.now() }));
          } else if (what < 0.5) both((floor) => floor.look((camera) => camera.panBy(3, 2)));
          else if (what < 0.55) both((floor) => floor.stopWalks());
          else {
            states[pick(ids)] = pick(STATES);
            const shown = but('done', states, { runnersBusy: next() < 0.2 ? 1 : 0, reducedMotion: next() < 0.1 });
            both((floor) => floor.update(shown));
          }
        }
        vi.advanceTimersByTime(FRAME);
        eagerRenderer.wanted = true;
        eagerRenderer.frame();
        const had = lazyRenderer.drawn;
        lazyRenderer.frame();
        if (lazyRenderer.drawn > had) screen = picture(lazyRenderer.stage);
        const wanted = picture(eagerRenderer.stage);
        if (screen.length !== wanted.length || screen.some((v, i) => v !== wanted[i])) wrong.push(`${seed}: ${Date.now() - from}`);
        frames++;
      }
      expect(wrong).toEqual([]);
      drawn += lazyRenderer.drawn - before;
      both((floor) => floor.dispose());
      expect(vi.getTimerCount()).toBe(0);
    }
    // It did sleep, and it was not asleep all the time.
    expect(drawn / frames).toBeLessThan(0.9);
    expect(drawn / frames).toBeGreaterThan(0.3);
  });
});

// Issue #11: "Export frame-time histograms (p50, p95, p99, dropped frames) via CDP performance
// tracing and in-app dev counters".
describe('what the floor counts', () => {
  const live = () => officeScene('live', 16, Date.now());

  it('is what was drawn: frames while something moved, people where their figures are, and the pictures', async () => {
    const floor = await open();
    const data = live();
    floor.update(floorModel(data, SETTINGS));
    renderer.run();
    const counters = globalThis.__officeFloor!;
    counters.reset();
    // Eight people set out, one after the other, and come back.
    const team = ['nora', 'omar', 'lena', 'kai', 'mia', 'sara', 'ana', 'ben'];
    for (const [i, id] of team.entries()) floor.walk({ ...data.walks[0], agentId: id, toAgentId: team[(i + 3) % 8], startedAt: Date.now() });
    let [least, most] = [Infinity, 0];
    for (let n = 0; n < 1500; n++) {
      renderer.wait(FRAME);
      const people = [...data.layout.desk_slots.flatMap(({ agent_id, seat }) => (agent_id ? [{ id: agent_id, ...seat }] : [])), { id: 'sam', ...data.layout.board_station }];
      const walkers = team.flatMap((id) => (floor.walker(id)?.away ? [{ ...floor.walker(id)!, id }] : []));
      const there = [...people.filter(({ id }) => !walkers.some((w) => w.id === id)), ...walkers];
      for (const a of walkers) for (const b of there) if (a.id !== b.id) least = Math.min(least, Math.hypot(a.x - b.x, a.y - b.y));
      most = Math.max(most, walkers.length);
    }
    const report = counters.report();
    expect(report).toMatchObject({ walking: 0, mostWalking: most, arrived: 8, stopped: 0, collisions: 0, dropped: 0 });
    expect(counters.made().map((w) => w.id)).toEqual(team);
    expect(most).toBeGreaterThan(4);
    expect(report.closest).toBeCloseTo(least, 6);
    expect(report.frames).toMatchObject({ p50: FRAME, max: FRAME });
    expect(report.frames.count).toBeGreaterThan(500);
    expect(report.scripts).toMatchObject({ p50: 1, max: 1 });
    const kept = renderer.recording.used.targets.filter((t) => !t.destroyed);
    expect(report.textures).toBe(kept.reduce((sum, { source }) => sum + source.pixelWidth * source.pixelHeight * 4, 0));
    expect(report.textures).toBeGreaterThan(1e6);
    floor.dispose();
  });

  it('is gone with the floor, but not with the floor before it', async () => {
    const first = await open();
    const old = globalThis.__officeFloor;
    const second = await open();
    expect(globalThis.__officeFloor).not.toBe(old);
    first.dispose();
    expect(globalThis.__officeFloor).toBeDefined();
    second.dispose();
    expect(globalThis.__officeFloor).toBeUndefined();
  });
});

describe('the end of the floor', () => {
  it('takes everybody with it, on their way or not', async () => {
    const floor = await open();
    floor.update(floorModel(officeScene('live'), SETTINGS));
    renderer.run();
    for (const w of officeScene('live', 8, Date.now()).walks) floor.walk(w);
    renderer.run(20);
    const all = (node: Container): Container[] => [node, ...node.children.flatMap((c) => all(c as Container))];
    const nodes = all(renderer.stage);
    expect(nodes.length).toBeGreaterThan(200);
    floor.dispose();
    expect(nodes.filter((n) => !n.destroyed)).toEqual([]);
    renderer.wanted = false;
    floor.walk({ ...officeScene('live').walks[0], startedAt: Date.now() });
    floor.stopWalks();
    expect(renderer.wanted).toBe(false);
  });

  it('leaves no timer when it comes between two pulses', async () => {
    const floor = await open();
    floor.update({ ...floorModel(officeScene('live'), SETTINGS), runnersBusy: 0 });
    renderer.run();
    renderer.wait(4 * PULSE_MS - (Date.now() % PULSE_MS) - 200);
    expect([renderer.wanted, vi.getTimerCount()]).toEqual([false, 1]);
    floor.dispose();
    expect(vi.getTimerCount()).toBe(0);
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
    const floor = createFloor({} as HTMLElement, { camera: new Camera(), onState: (state) => states.push(state) });
    floor.update(model());
    floor.dispose();
    await renderer.ready;
    expect(states).toEqual([]);
  });
});
