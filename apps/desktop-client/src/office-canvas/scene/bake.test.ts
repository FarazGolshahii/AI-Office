// @vitest-environment node
// The bake of plan P3.3: short steps, everything on one page, and nothing left behind, whenever it
// ends. What it looks like is checked in a browser, in e2e/ds/floor.spec.ts.

import { Container, Graphics, type GraphicsContext } from 'pixi.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Bake, type Picture } from './bake';
import { drawing, fill } from './isoBox';
import { BORDER } from './pagePlan';
import { RecordingRenderer } from './testing';

/** A filled rectangle in world px. */
const box = (x: number, y: number, w: number, h: number) => (): Graphics => {
  const g = drawing();
  fill(g, [[[x, y], [x + w, y], [x + w, y + h], [x, y + h]]], '#FFFFFF');
  return g;
};
const PICTURES: readonly Picture[] = [
  { id: 'wall', parts: [box(0, 0, 300, 80), box(20, 20, 40, 40), box(90, 20, 40, 40)] },
  { id: 'glass', parts: [box(400, 100, 108, 60)], cuts: [436, 472] },
  { id: 'plant', parts: [box(10, 200, 30, 44)] },
];

/** Bakes to the end, a step at a time. Gives how many there were. */
function finish(bake: Bake): number {
  let steps = 1;
  while (!bake.step(0)) steps++;
  return steps;
}

afterEach(() => vi.restoreAllMocks());

describe('a bake', () => {
  it('prepares every part in a step of its own before it draws the first piece', () => {
    const renderer = new RecordingRenderer();
    const bake = new Bake(renderer.pixi, PICTURES, 1);
    for (let i = 1; i <= 5; i++) {
      expect(bake.step(0)).toBe(false);
      const last = renderer.draws[renderer.draws.length - 1];
      expect(renderer.draws).toHaveLength(i);
      expect([last.children, last.width, last.height]).toEqual([1, 1, 1]);
    }
  });

  it('works until its time is up, and always at least one step', () => {
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const renderer = new RecordingRenderer();
    renderer.onDraw = () => (clock += 2.5);
    const bake = new Bake(renderer.pixi, PICTURES, 1);
    bake.step(6);
    expect(renderer.draws).toHaveLength(3);
    bake.step(0);
    expect(renderer.draws).toHaveLength(4);
  });

  it('puts every picture on one page, at full size and at half, and knows where it belongs', () => {
    const renderer = new RecordingRenderer();
    const bake = new Bake(renderer.pixi, PICTURES, 1);
    finish(bake);
    expect([...bake.baked].map(([id, pieces]) => [id, pieces.length])).toEqual([['wall', 1], ['glass', 3], ['plant', 1]]);
    const all = [...bake.baked.values()].flat();
    const [page, half] = [all[0].full.source, all[0].half.source];
    expect([half.width, half.height]).toEqual([page.width / 2, page.height / 2]);
    for (const { full, half: small, bounds } of all) {
      expect([full.source, small.source]).toEqual([page, half]);
      expect([small.frame.x, small.frame.y, small.frame.width, small.frame.height]).toEqual([full.frame.x / 2, full.frame.y / 2, full.frame.width / 2, full.frame.height / 2]);
      expect(bounds.w * bake.scale).toBeCloseTo(full.frame.width, 6);
      expect(bounds.h * bake.scale).toBeCloseTo(full.frame.height, 6);
    }
    const plant = bake.baked.get('plant')![0].bounds;
    expect(plant.x).toBeLessThanOrEqual(10);
    expect(plant.y).toBeLessThanOrEqual(200);
    expect(plant.x + plant.w).toBeGreaterThanOrEqual(40);
    expect(plant.y + plant.h).toBeGreaterThanOrEqual(244);
    // Pieces of one picture meet without a gap: a gap would show as a line.
    const glass = bake.baked.get('glass')!;
    glass.slice(1).forEach(({ bounds }, i) => expect(bounds.x).toBeCloseTo(glass[i].bounds.x + glass[i].bounds.w, 9));
  });

  it('draws each piece into the tile with its border, then prints it in its place on the page', () => {
    const renderer = new RecordingRenderer();
    const bake = new Bake(renderer.pixi, PICTURES, 1);
    finish(bake);
    const pieces = [...bake.baked.values()].flat();
    // After the parts: two draws for each piece, and one for the copy at half size.
    const work = renderer.draws.slice(5);
    expect(work).toHaveLength(2 * pieces.length + 1);
    pieces.forEach(({ bounds, full }, i) => {
      const [draw, print] = [work[2 * i], work[2 * i + 1]];
      const [x, y] = [bounds.x * bake.scale, bounds.y * bake.scale];
      expect([draw.transform!.a, draw.transform!.d, draw.transform!.tx, draw.transform!.ty]).toEqual([bake.scale, bake.scale, expect.closeTo(BORDER - x, 6), expect.closeTo(BORDER - y, 6)]);
      expect(print.at).toEqual([full.frame.x - BORDER, full.frame.y - BORDER]);
      expect([draw.clear, print.clear]).toEqual([true, i === 0]);
      expect([draw.antialias, print.antialias]).toEqual([true, false]);
      expect(draw.width).toBeGreaterThanOrEqual(full.frame.width + 2 * BORDER);
      expect(draw.height).toBeGreaterThanOrEqual(full.frame.height + 2 * BORDER);
      expect(print.target.source).toBe(full.source);
    });
  });

  it('keeps nothing but the page and its copy', () => {
    const renderer = new RecordingRenderer();
    const bake = new Bake(renderer.pixi, PICTURES, 1);
    finish(bake);
    const { targets, containers } = renderer.used;
    const kept = targets.filter((t) => !t.destroyed);
    expect(kept.map((t) => t.source)).toEqual([bake.baked.get('wall')![0].full.source, bake.baked.get('wall')![0].half.source]);
    expect(containers.every((c) => c.destroyed)).toBe(true);
    bake.destroy();
    expect(kept.every((t) => t.destroyed)).toBe(true);
    expect(bake.baked.size).toBe(0);
  });

  it('can be given up after any step, and then leaves nothing', () => {
    const steps = finish(new Bake(new RecordingRenderer().pixi, PICTURES, 1));
    expect(steps).toBeGreaterThan(8);
    for (let n = 0; n <= steps; n++) {
      const renderer = new RecordingRenderer();
      const made: Container[] = [];
      const pictures = PICTURES.map((p) => ({ ...p, parts: p.parts.map((part) => () => made[made.push(part()) - 1]) }));
      const bake = new Bake(renderer.pixi, pictures, 1);
      for (let i = 0; i < n; i++) bake.step(0);
      bake.destroy();
      bake.destroy();
      expect(renderer.used.targets.filter((t) => !t.destroyed)).toEqual([]);
      expect([...renderer.used.containers, ...made].filter((c) => !c.destroyed)).toEqual([]);
      // Nothing more is drawn, even if somebody still asks.
      const drawn = renderer.draws.length;
      bake.step(0);
      expect(renderer.draws).toHaveLength(drawn);
    }
  });

  it('destroys every owned GraphicsContext when it finishes or is cancelled mid-bake', () => {
    const made: GraphicsContext[] = [];
    const pictures = PICTURES.map((p) => ({
      ...p,
      parts: p.parts.map((part) => () => {
        const node = part();
        if (node instanceof Graphics) made.push(node.context);
        return node;
      }),
    }));
    const renderer = new RecordingRenderer();
    const bake = new Bake(renderer.pixi, pictures, 1);
    finish(bake);
    expect(made.length).toBeGreaterThan(0);
    expect(made.every((ctx) => ctx.destroyed)).toBe(true);
    bake.destroy();

    const cancelled: GraphicsContext[] = [];
    const cancelPics = PICTURES.map((p) => ({
      ...p,
      parts: p.parts.map((part) => () => {
        const node = part();
        if (node instanceof Graphics) cancelled.push(node.context);
        return node;
      }),
    }));
    const midBake = new Bake(new RecordingRenderer().pixi, cancelPics, 1);
    midBake.step(0);
    midBake.step(0);
    midBake.destroy();
    expect(cancelled.length).toBeGreaterThan(0);
    expect(cancelled.every((ctx) => ctx.destroyed)).toBe(true);
  });

  it('handles an empty picture list without hanging or allocating a tile', () => {
    const renderer = new RecordingRenderer();
    const bake = new Bake(renderer.pixi, [], 1);
    expect(bake.step(1000)).toBe(true);
    expect(bake.baked.size).toBe(0);
    expect(bake.scale).toBeGreaterThan(0);
    expect(renderer.draws).toHaveLength(0);
    bake.destroy();
  });

  it('frees the multisampled staging tile before allocating the half-size page', () => {
    const renderer = new RecordingRenderer();
    const bake = new Bake(renderer.pixi, PICTURES, 1);
    let tileTarget: { destroyed: boolean; width: number } | null = null;
    let maxPageWidth = 0;
    let tileAtHalf: boolean | null = null;
    const origRender = renderer.render.bind(renderer);
    renderer.render = (opts) => {
      if (opts.target.source.antialias) tileTarget = opts.target;
      else if (opts.target.width > maxPageWidth) maxPageWidth = opts.target.width;
      if (tileTarget && opts.target !== tileTarget && opts.clear === true && opts.target.width < maxPageWidth) {
        tileAtHalf = tileTarget.destroyed;
      }
      origRender(opts);
    };
    finish(bake);
    expect(tileAtHalf).toBe(true);
    bake.destroy();
  });

  it('respects GL MAX_TEXTURE_SIZE and MAX_RENDERBUFFER_SIZE with safe fallback for invalid values', () => {
    const makeRenderer = (limit: unknown) => {
      const rec = new RecordingRenderer();
      Object.assign(rec, {
        context: {
          gl: {
            MAX_TEXTURE_SIZE: 0x0d33,
            MAX_RENDERBUFFER_SIZE: 0x84e8,
            getParameter: () => limit,
          },
        },
      });
      return rec;
    };
    const big = [{ id: 'big', parts: [box(0, 0, 1200, 1400)] }];
    const limited = makeRenderer(2048);
    const bake = new Bake(limited.pixi, big, 2);
    finish(bake);
    const all = [...bake.baked.values()].flat();
    expect(Math.max(all[0].full.source.width, all[0].full.source.height)).toBeLessThanOrEqual(2048);
    bake.destroy();

    for (const bad of [-1, 0, null, Number.NaN]) {
      const fallback = makeRenderer(bad);
      const b = new Bake(fallback.pixi, PICTURES, 1);
      expect(() => finish(b)).not.toThrow();
      b.destroy();
    }
  });

  it('frees what it made when the graphics card refuses to draw', () => {
    const renderer = new RecordingRenderer();
    const bake = new Bake(renderer.pixi, PICTURES, 1);
    for (let i = 0; i < 8; i++) bake.step(0);
    renderer.onDraw = () => {
      throw new Error('no memory');
    };
    expect(() => bake.step(0)).toThrow('no memory');
    bake.destroy();
    expect(renderer.used.targets.filter((t) => !t.destroyed)).toEqual([]);
    expect(renderer.used.containers.filter((c) => !c.destroyed)).toEqual([]);
  });
});
