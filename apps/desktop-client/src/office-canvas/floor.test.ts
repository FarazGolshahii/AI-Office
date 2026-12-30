// @vitest-environment node
// The floor as its host sees it (plan P3): it shows the last model, frame by frame, and then rests.
// The renderer is played by the test; the real one has its own tests.

import { Container, type Sprite } from 'pixi.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyLayout } from '../data/state';
import { floorLayout } from './fixtures';
import { createFloor, type FloorOptions, type FloorView } from './floor';
import type { FloorModel } from './floorModel';
import { parseColor } from './palette';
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

  /** Draws frames until none is asked for. Gives how many there were. */
  run(max = 300): number {
    let frames = 0;
    while (this.wanted && frames < max) {
      this.wanted = false;
      this.options.onFrame?.((time += 1000 / 60));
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
const standing = () => world().children[1] as Container;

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
    const seen = standing().children.map((node) => node.children[0]);
    expect(seen).toHaveLength(12 + 8);
    seen.forEach((sprite, i) => {
      const { x, y, w, d } = stands[i];
      const [left, right] = [project(x, y + d)[0], project(x + w, y)[0]];
      expect(Math.abs(sprite.x + sprite.width / 2 - (left + right) / 2)).toBeLessThan(6);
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
    expect(floor.look((camera) => camera.step(1))).toBe(true);
    // 240 ms at 60 frames a second.
    expect(renderer.run()).toBeGreaterThanOrEqual(15);
    expect(world().scale.x / before).toBeCloseTo(1.12, 6);
    expect(renderer.wanted).toBe(false);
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

describe('the end of the floor', () => {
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
