// @vitest-environment node
// When the room is baked and when it is not (plan P3.3: "rebuilt only when the layout or theme
// changes"; issue #6: "Rebuilds cleanly on theme toggle (…), wing expansion, and WebGL context
// restore").

import { Graphics, Sprite, type Container } from 'pixi.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyLayout } from '../../data/state';
import type { FloorLayout } from '../../protocol';
import { SCALE_MAX } from '../camera';
import { floorLayout, floorLayoutFor } from '../fixtures';
import type { BoardCounts } from '../floorModel';
import { parseColor, type FloorMode } from '../palette';
import { project } from '../projection';
import { avatarPictures } from './avatars';
import { deskPictures } from './desks';
import { LED_BUSY } from './racks';
import { routePictures } from './routes';
import { StaticScene } from './staticScene';
import { drawingsIn, drawnBy, RecordingRenderer } from './testing';

/** Every shadow and glow that was made. */
const soft: Sprite[] = [];
vi.mock('./glows', async (original) => {
  const glows = await original<typeof import('./glows')>();
  return { ...glows, softSprite: (...args: Parameters<typeof glows.softSprite>) => soft[soft.push(glows.softSprite(...args)) - 1] };
});

beforeEach(() => {
  soft.length = 0;
});

const COUNTS: BoardCounts = { backlog: 4, ready: 2, in_progress: 2, in_review: 2, blocked: 1, done: 6 };

function open(layout: FloorLayout = floorLayout(8), mode: FloorMode = 'day', density = 1) {
  const renderer = new RecordingRenderer();
  const scene = new StaticScene();
  scene.setScene(layout, mode, density);
  settle(scene, renderer);
  return { scene, renderer };
}

/** Lets it bake until there is nothing left to do. Gives how many frames that took. */
function settle(scene: StaticScene, renderer: RecordingRenderer): number {
  let frames = 0;
  while (scene.pending && frames < 500) {
    scene.step(renderer.pixi, 0);
    frames++;
  }
  expect(scene.pending).toBe(false);
  return frames;
}

/** The page the room is shown from. */
const page = (scene: StaticScene) => (scene.back.children[1] as Sprite).texture.source;
/** Where a sprite is drawn: its left and top edge, width and height. */
const place = (s: Sprite) => [s.x - s.anchor.x * s.width, s.y - s.anchor.y * s.height, s.width, s.height];
const cards = (scene: StaticScene) => drawnBy(scene.back.children[scene.back.children.length - 1] as Graphics).length;
/** The amber lights of each busy rack, by how bright they are. */
const amber = (scene: StaticScene) =>
  scene.standing.flatMap(({ node }) => node.children.flatMap((part) => part.children.filter((light) => drawnBy(light).some((s) => s.colour === parseColor(LED_BUSY).hex)).map((light) => light.alpha)));

describe('the room', () => {
  it('is baked once and then left alone', () => {
    const { scene, renderer } = open();
    expect(scene.builds).toBe(1);
    const drawn = renderer.draws.length;
    for (let i = 0; i < 100; i++) scene.step(renderer.pixi, 1000);
    expect(renderer.draws).toHaveLength(drawn);
    expect(scene.builds).toBe(1);
  });

  it('waits for a floor plan', () => {
    const scene = new StaticScene();
    const renderer = new RecordingRenderer();
    scene.setBoard(COUNTS);
    scene.setRunners(1);
    scene.step(renderer.pixi, 1000);
    expect([scene.pending, scene.builds, renderer.draws.length]).toEqual([false, 0, 0]);
  });

  it.each<[string, (scene: StaticScene) => void]>([
    ['the other theme', (s) => s.setScene(floorLayout(8), 'night', 1)],
    ['a wing', (s) => s.setScene(floorLayout(9), 'day', 1)],
    ['another screen density', (s) => s.setScene(floorLayout(8), 'day', 2)],
    ['a restored graphics context', (s) => s.contextRestored()],
    ['a plant in another place', (s) => s.setScene({ ...floorLayout(8), furniture: floorLayout(8).furniture.map((f) => (f.id === 'plant-2' ? { ...f, x: 16 } : f)) }, 'day', 1)],
    ['one window less', (s) => s.setScene({ ...floorLayout(8), furniture: floorLayout(8).furniture.filter((f) => f.id !== 'window-2') }, 'day', 1)],
    ['a smaller glass office', (s) => s.setScene({ ...floorLayout(8), zones: floorLayout(8).zones.map((z) => (z.kind === 'CEO_OFFICE' ? { ...z, w: 4 } : z)) }, 'day', 1)],
  ])('is baked again, once, for %s', (_, change) => {
    const { scene, renderer } = open();
    const before = page(scene);
    change(scene);
    expect(scene.pending).toBe(true);
    settle(scene, renderer);
    expect(scene.builds).toBe(2);
    expect(page(scene)).not.toBe(before);
    expect(before.destroyed).toBe(true);
  });

  it.each<[string, (scene: StaticScene) => void]>([
    ['the same floor plan, sent again', (s) => s.setScene(structuredClone(floorLayout(8)), 'day', 1)],
    ['a hire into an open desk', (s) => s.setScene(floorLayoutFor({ A1: 'agt_kai', B2: 'agt_mia' }), 'day', 1)],
    ['desks and chairs that move', (s) => s.setScene({ ...floorLayout(8), furniture: floorLayout(8).furniture.map((f) => (f.kind === 'DESK' || f.kind === 'CHAIR' ? { ...f, x: f.x + 1 } : f)) }, 'day', 1)],
    ['cards on the board', (s) => s.setBoard({ ...COUNTS, done: 2 })],
    ['a build in the sandbox', (s) => s.setRunners(2)],
    ['blinking lights', (s) => s.setBrightness(0.4)],
    ['zoom', (s) => s.prints.setScale(0.2)],
  ])('is not baked again for %s', (_, change) => {
    const { scene, renderer } = open();
    scene.setBoard(COUNTS);
    scene.setRunners(1);
    const drawn = renderer.draws.length;
    change(scene);
    expect(scene.pending).toBe(false);
    settle(scene, renderer);
    scene.step(renderer.pixi, 1000);
    expect(scene.builds).toBe(1);
    expect(renderer.draws).toHaveLength(drawn);
  });

  it('stays as it was until the new one is ready, then changes in a single frame', () => {
    const { scene, renderer } = open();
    const [before, standing] = [page(scene), scene.standing];
    scene.setScene(floorLayout(16), 'night', 1);
    let frames = 0;
    while (scene.pending) {
      expect(page(scene)).toBe(before);
      expect(scene.standing).toBe(standing);
      expect(before.destroyed).toBe(false);
      scene.step(renderer.pixi, 0);
      frames++;
    }
    expect(frames).toBeGreaterThan(10);
    expect(page(scene)).not.toBe(before);
    expect(standing.every((s) => s.node.destroyed)).toBe(true);
  });

  it('takes up the memory of both while the new one is made', () => {
    const { scene, renderer } = open();
    const old = scene.bytes;
    scene.setScene(floorLayout(16), 'night', 1);
    let most = 0;
    while (scene.pending) {
      most = Math.max(most, scene.bytes);
      scene.step(renderer.pixi, 0);
    }
    expect(old).toBeGreaterThan(1e6);
    expect(scene.bytes).toBeGreaterThan(old);
    expect(most).toBe(old + scene.bytes);
  });

  // For another theme the browser styles and paints the whole page again, and in the frame that shows
  // the room desks, people and names are drawn anew. Together with a bake those were the longest of all.
  it('has no work in the frame of a change, nor in the one that shows it, however much time they have', () => {
    const { scene, renderer } = open();
    scene.setScene(floorLayout(9), 'day', 1);
    const frames: [builds: number, shadows: boolean, pages: boolean][] = [];
    while (scene.pending) {
      const [shadows, draws] = [soft.length, renderer.draws.length];
      scene.step(renderer.pixi, 10_000);
      frames.push([scene.builds, soft.length > shadows, renderer.draws.length > draws]);
    }
    expect(frames).toEqual([
      [1, false, false],
      [1, true, false],
      [1, true, true],
      [2, false, false],
    ]);
  });

  it('is begun at once when there is nothing to see yet', () => {
    const scene = new StaticScene();
    scene.setScene(floorLayout(8), 'day', 1);
    scene.step(new RecordingRenderer().pixi, 0);
    expect(soft.length).toBeGreaterThan(0);
  });

  it('is ready as soon when the same is asked for again in every frame', () => {
    const [once, often] = [open(), open()];
    once.scene.setScene(floorLayout(8), 'night', 1);
    const frames = settle(once.scene, once.renderer);
    for (let i = 0; i < frames; i++) {
      expect(often.scene.builds).toBe(1);
      often.scene.setScene(floorLayout(8), 'night', 1);
      often.scene.step(often.renderer.pixi, 0);
    }
    expect(often.scene.builds).toBe(2);
  });

  it('waits out of sight until the graphics are through with it, and bakes nothing meanwhile', () => {
    const { scene, renderer } = open();
    const before = page(scene);
    renderer.gl.late = 7;
    scene.setScene(floorLayout(8), 'night', 1);
    for (const budget of [0, 0, 10_000]) scene.step(renderer.pixi, budget);
    const drawn = renderer.draws.length;
    for (let i = 0; i < 7; i++) {
      scene.step(renderer.pixi, 10_000);
      expect([scene.pending, scene.builds, page(scene) === before]).toEqual([true, 1, true]);
    }
    scene.step(renderer.pixi, 10_000);
    expect([scene.pending, scene.builds, page(scene) === before]).toEqual([false, 2, false]);
    expect(renderer.draws).toHaveLength(drawn);
  });

  /** How often it draws for this room when all goes well. */
  const drawsFor = (layout: FloorLayout, mode: FloorMode) => open(layout, mode).renderer.draws.length;

  it('is baked again when the graphics have lost some of it, and nobody sees the one with the fault', () => {
    const once = drawsFor(floorLayout(8), 'night');
    const { scene, renderer } = open();
    const [before, drawn] = [page(scene), renderer.draws.length];
    soft.length = 0;
    scene.setScene(floorLayout(8), 'night', 1);
    renderer.gl.errors = [renderer.gl.INVALID_OPERATION];
    const pages = new Set([before]);
    while (scene.pending) {
      scene.step(renderer.pixi, 0);
      pages.add(page(scene));
    }
    expect(scene.builds).toBe(2);
    expect([...pages].map((p) => p.destroyed)).toEqual([true, false]);
    expect(renderer.draws).toHaveLength(drawn + 2 * once);
    // Of the one with the fault nothing is left: no page, no drawing, no light and no shadow.
    const { targets, containers, drawings } = renderer.used;
    expect(targets.filter((t) => !t.destroyed)).toHaveLength(4);
    expect([...containers, ...drawings].filter((c) => !c.destroyed)).toEqual([]);
    expect(soft.filter((s) => !s.destroyed).map((s) => s === scene.back.children[0])).toEqual([true]);
  });

  it('is shown as it is when they lose something every time', () => {
    const { scene, renderer } = open();
    const drawn = renderer.draws.length;
    renderer.onDraw = () => (renderer.gl.errors = [renderer.gl.INVALID_OPERATION]);
    scene.setScene(floorLayout(8), 'night', 1);
    settle(scene, renderer);
    expect(scene.builds).toBe(2);
    expect(renderer.draws).toHaveLength(drawn + 3 * drawsFor(floorLayout(8), 'night'));
    // The next one gets as many tries, however many the last one took.
    const next = renderer.draws.length;
    scene.setScene(floorLayout(9), 'night', 1);
    settle(scene, renderer);
    expect(scene.builds).toBe(3);
    expect(renderer.draws).toHaveLength(next + 3 * drawsFor(floorLayout(9), 'night'));
  });

  /**
   * How much time each frame has until something happens in the middle of a bake, or between it and
   * the swap.
   */
  const SO_FAR = [
    ['is half done', Array.from({ length: 30 }, () => 0)],
    ['is all baked and not yet shown', [0, 0, 10_000]],
  ] as const;

  it.each(SO_FAR)('lets the frame of a change go by although an older one %s', (_, budgets) => {
    const { scene, renderer } = open();
    scene.setScene(floorLayout(8), 'night', 1);
    for (const budget of budgets) scene.step(renderer.pixi, budget);
    const [shadows, draws] = [soft.length, renderer.draws.length];
    scene.setScene(floorLayout(9), 'night', 1);
    scene.step(renderer.pixi, 10_000);
    expect([soft.length, renderer.draws.length]).toEqual([shadows, draws]);
    scene.step(renderer.pixi, 10_000);
    expect(soft.length).toBeGreaterThan(shadows);
  });

  it.each(SO_FAR)('follows the last wish: what %s for an older one is thrown away', (_, budgets) => {
    const { scene, renderer } = open();
    scene.setScene(floorLayout(8), 'night', 1);
    for (const budget of budgets) scene.step(renderer.pixi, budget);
    const half = renderer.used.targets.filter((t) => !t.destroyed);
    expect(half.length).toBeGreaterThan(4);
    scene.setScene(floorLayout(16), 'night', 1);
    settle(scene, renderer);
    expect(scene.builds).toBe(2);
    // The page of the room, that of desks and people, their half-size copies, and nothing of the
    // older ones.
    expect(renderer.used.targets.filter((t) => !t.destroyed)).toHaveLength(4);
  });

  it.each(SO_FAR)('bakes nothing when the last wish is what is there already, although another %s', (_, budgets) => {
    const { scene, renderer } = open();
    const before = page(scene);
    scene.setScene(floorLayout(8), 'night', 1);
    for (const budget of budgets) scene.step(renderer.pixi, budget);
    scene.setScene(floorLayout(8), 'day', 1);
    expect(scene.pending).toBe(false);
    scene.step(renderer.pixi, 0);
    expect([scene.builds, page(scene)]).toEqual([1, before]);
    expect(renderer.used.targets.filter((t) => !t.destroyed)).toHaveLength(4);
  });

  it.each(SO_FAR)('starts over when the graphics context is lost while the room %s', (_, budgets) => {
    const { scene, renderer } = open();
    scene.setScene(floorLayout(8), 'night', 1);
    for (const budget of budgets) scene.step(renderer.pixi, budget);
    scene.contextRestored();
    const drawn = renderer.draws.length;
    settle(scene, renderer);
    expect(scene.builds).toBe(2);
    expect(renderer.draws.length - drawn).toBeGreaterThan(50);
  });

  it('draws only what the floor plan has', () => {
    const { scene } = open(emptyLayout());
    expect(scene.standing).toEqual([]);
    scene.setBoard(COUNTS);
    scene.setRunners(2);
    scene.setBrightness(0.5);
    expect([cards(scene), amber(scene)]).toEqual([0, []]);
  });
});

describe('what everything else on the floor is made of', () => {
  it.each(['day', 'night'] as const)('is baked with the room, in the light of the %s', (mode) => {
    const renderer = new RecordingRenderer();
    const coloursOf = (drawings: readonly Container[]) => drawings.flatMap((d) => (d instanceof Graphics ? drawnBy(d).map((s) => s.colour) : []));
    const baked = new Set<unknown>();
    renderer.onDraw = ({ children }) => {
      for (const colour of coloursOf(children)) baked.add(colour);
    };
    const scene = new StaticScene();
    scene.setScene(floorLayout(8), mode, 1);
    settle(scene, renderer);
    for (const pictures of [deskPictures, avatarPictures, routePictures]) {
      const missing = (light: FloorMode) => coloursOf(pictures(light).flatMap(({ parts }) => parts.map((draw) => draw()))).filter((c) => !baked.has(c));
      expect(missing(mode)).toEqual([]);
      expect(missing(mode === 'day' ? 'night' : 'day')).not.toEqual([]);
    }
  });
});

describe('on top of the room', () => {
  it('cards and lights are there from the first frame of a new room on, whenever they were set', () => {
    const renderer = new RecordingRenderer();
    const scene = new StaticScene();
    scene.setBoard(COUNTS);
    scene.setRunners(1);
    scene.setScene(floorLayout(8), 'day', 1);
    settle(scene, renderer);
    expect(cards(scene)).toBe(4 + 2 + 2 + 2 + 1 + 5);
    expect(amber(scene)).toEqual([1]);
    scene.setScene(floorLayout(8), 'night', 1);
    settle(scene, renderer);
    expect(cards(scene)).toBe(16);
    expect(amber(scene)).toEqual([1]);
    scene.setRunners(2);
    scene.setBrightness(0.3);
    expect(amber(scene)).toEqual([0.3, 0.3]);
    scene.setRunners(0);
    expect(amber(scene)).toEqual([]);
  });

  it('cards keep the theme of the room until the room changes', () => {
    const { scene, renderer } = open();
    scene.setBoard(COUNTS);
    const wall = scene.back.children[scene.back.children.length - 1] as Graphics;
    const day = drawnBy(wall);
    scene.setScene(floorLayout(8), 'night', 1);
    scene.setBoard(COUNTS);
    scene.step(renderer.pixi, 0);
    expect(drawnBy(wall)).toEqual(day);
    settle(scene, renderer);
    expect(drawnBy(wall).map((s) => s.colour)).not.toEqual(day.map((s) => s.colour));
  });
});

describe('what stands in the room', () => {
  it('has a place in the order from far to near: long glass walls one for every tile', () => {
    const { scene } = open();
    const glass = [0.5, 1.5, 2.5, 3.3];
    // Racks, your desk and its chair, two shelves, table, sofa, lamp and three plants: their middles.
    const others = [0.675 + 0.6, 1.575 + 0.6, 15.8 + 1.5, 15.8 + 2.55, 0.325 + 9.05, 0.325 + 11.2, 3 + 11.6, 5.7 + 12.05, 7.45 + 12.05, 0.6 + 6.9, 17.5 + 4.6, 17.5 + 12.5];
    const expected = [...others, ...glass.map((y) => 13 + y), ...glass.map((x) => 14.4 + x + 3.6)];
    const sorted = (keys: number[]) => keys.map((k) => +k.toFixed(6)).sort((a, b) => a - b);
    expect(sorted(scene.standing.map((s) => s.k))).toEqual(sorted(expected));
  });

  it('is cut where its places meet: each pane of glass is seen where it stands', () => {
    const { scene } = open();
    const panes = [
      ...[0.5, 1.5, 2.5, 3.3].map((y) => ({ k: 13 + y, x: project(13, y)[0] })),
      ...[0.5, 1.5, 2.5, 3.3].map((x) => ({ k: 14.4 + x + 3.6, x: project(14.4 + x, 3.6)[0] })),
    ];
    for (const { k, x } of panes) {
      const [left, , width] = place(scene.standing.find((s) => Math.abs(s.k - k) < 1e-9)!.node.children[0] as Sprite);
      expect(Math.abs(left + width / 2 - x)).toBeLessThan(2);
    }
  });

  it('shows the pictures at half size when they are drawn at less than half, and is back in time', () => {
    const { scene } = open();
    const sprites = () => [...scene.back.children.slice(1, -1), ...scene.standing.map((s) => s.node.children[0])] as Sprite[];
    const places = () => sprites().map((s) => place(s).map((v) => +v.toFixed(6)));
    const [full, at] = [page(scene), places()];
    expect(sprites().length).toBeGreaterThan(25);
    scene.prints.setScale(SCALE_MAX / 2 + 0.001);
    expect(new Set(sprites().map((s) => s.texture.source))).toEqual(new Set([full]));
    scene.prints.setScale(SCALE_MAX / 2);
    const half = page(scene);
    expect(new Set(sprites().map((s) => s.texture.source))).toEqual(new Set([half]));
    expect(half.width).toBe(full.width / 2);
    // In the same places, to the px.
    expect(places()).toEqual(at);
    scene.prints.setScale(1);
    expect(page(scene)).toBe(full);
    expect(places()).toEqual(at);
  });

  it('opens a new room at the size the view has', () => {
    const { scene, renderer } = open();
    scene.prints.setScale(0.3);
    scene.setScene(floorLayout(8), 'night', 1);
    settle(scene, renderer);
    const [half] = renderer.used.targets.filter((t) => !t.destroyed).sort((a, b) => a.width - b.width);
    expect(page(scene)).toBe(half.source);
  });
});

describe('the end', () => {
  // The slab's shadow is made first, then the light of the lamp and of your screen. The page of desks
  // and people follows, with the light of four screens and of the beacon.
  it.each([
    { when: 'before a bake', first: 0, second: 0, glows: 0 },
    { when: 'while its drawings are prepared', first: 8, second: 0, glows: 1 },
    { when: 'while they are put on the page', first: 30, second: 0, glows: 3 },
    { when: 'while desks and people are baked', first: 110, second: 0, glows: 8 },
    { when: 'after it', first: 500, second: 0, glows: 8 },
    { when: 'in the middle of the next one', first: 500, second: 8, glows: 9 },
  ])('leaves nothing, also when it comes $when', ({ first, second, glows }) => {
    const renderer = new RecordingRenderer();
    const scene = new StaticScene();
    const bake = (steps: number) => {
      for (let i = 0; i < steps && scene.pending; i++) scene.step(renderer.pixi, 0);
    };
    scene.setScene(floorLayout(8), 'night', 1);
    bake(first);
    expect(scene.pending).toBe(first < 500);
    if (second) scene.setScene(floorLayout(16), 'night', 1);
    bake(second);
    const nodes = [scene.back, ...scene.back.children, ...scene.standing.map((s) => s.node), ...soft];
    const lights = scene.standing.flatMap((s) => drawingsIn(s.node));
    expect(soft).toHaveLength(glows);
    scene.destroy();
    const { targets, containers, drawings } = renderer.used;
    expect(targets.filter((t) => !t.destroyed)).toEqual([]);
    expect([...nodes, ...containers, ...lights, ...drawings].filter((c) => !c.destroyed)).toEqual([]);
    expect(scene.pending).toBe(false);
  });
});
