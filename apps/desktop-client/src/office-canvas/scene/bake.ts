// Bakes drawings into one texture, a few ms per frame (plan P3.3: "static layers are cached as
// textures"). PixiJS's own `cacheAsTexture` does it in one go: the page stands still for 28–37 ms,
// and a multisample buffer of 31 MB stays behind. Here every drawing is prepared on its own, then
// each piece is drawn through one small tile, and nothing but the finished page is kept.

import { Container, Matrix, Rectangle, RenderTexture, Sprite, Texture, type Renderer } from 'pixi.js';
import type { Bounds, Outline } from '../projection';
import { BORDER, planPage, type Extent } from './pagePlan';

/** How much of a frame a bake may take, in ms. */
export const BAKE_MS = 6;

export interface Picture {
  readonly id: string;
  /**
   * Each draws a share of the picture in world px, small enough for one step. Painted in this
   * order.
   */
  readonly parts: readonly (() => Container)[];
  /** World x of the vertical cuts that divide it into pieces, from left to right. */
  readonly cuts?: readonly number[];
  /** A convex outline it stays inside. Only what is inside takes space on the page. */
  readonly outline?: Outline;
}

/** One piece of a picture on the page: at full size and at half, and where it belongs. */
export interface Baked {
  readonly full: Texture;
  /** For small zooms: shrunk to less than half its size, the full picture would lose thin lines. */
  readonly half: Texture;
  /** Px per world px of the full size. */
  readonly scale: number;
  /** World px it covers. */
  readonly bounds: Bounds;
}

const CLEAR = [0, 0, 0, 0] as [number, number, number, number];
const target = (width: number, height: number, antialias = false) => RenderTexture.create({ width, height, antialias });

/** A bake under way. Call `step` in every frame until it is done, then take the pictures. */
export class Bake {
  /** The pieces of every picture, from left to right. Filled in once the bake is done. */
  readonly baked = new Map<string, readonly Baked[]>();
  private readonly work: Generator<void, void>;
  /** What is only needed while baking. */
  private readonly containers = new Set<Container>();
  private readonly buffers = new Set<Texture>();
  /** The page at full size and at half. */
  private readonly pages: Texture[] = [];

  constructor(
    private readonly renderer: Renderer,
    private readonly pictures: readonly Picture[],
    private readonly density: number,
  ) {
    this.work = this.run();
  }

  /** Works until `budget` ms are used up, at least one step. True once everything is baked. */
  step(budget: number): boolean {
    const start = performance.now();
    do {
      if (this.work.next().done) return true;
    } while (performance.now() - start < budget);
    return false;
  }

  /** What the finished pages take up on the graphics card. */
  get bytes(): number {
    return this.pages.reduce((sum, { source }) => sum + source.pixelWidth * source.pixelHeight * 4, 0);
  }

  /** Gives up everything: a bake that is no longer wanted, or pictures nobody shows any more. */
  destroy(): void {
    this.work.return();
    this.tidy();
    for (const pieces of this.baked.values()) {
      for (const { full, half } of pieces) {
        full.destroy();
        half.destroy();
      }
    }
    this.baked.clear();
    for (const page of this.pages) page.destroy(true);
    this.pages.length = 0;
  }

  private *run(): Generator<void, void> {
    // The very first draw compiles the graphics program, and PixiJS triangulates a drawing when it
    // is first drawn. That takes longest, so each part goes into a single px first, in its own step.
    const probe = this.root();
    const dot = this.buffer(1, 1);
    const roots: Container[] = [];
    const extents: Extent[] = [];
    for (const { parts, cuts, outline } of this.pictures) {
      const root = this.root();
      roots.push(root);
      for (const part of parts) {
        const drawing = probe.addChild(part());
        this.renderer.render({ container: probe, target: dot, clear: true, clearColor: CLEAR });
        root.addChild(drawing);
        yield;
      }
      const { x, y, width: w, height: h } = root.getLocalBounds();
      extents.push({ bounds: { x, y, w, h }, cuts, outline });
    }
    yield;

    const { scale, width, height, pieces } = planPage(extents, this.density);
    yield;

    const full = this.page(width, height);
    const all = pieces.flat();
    const tile = this.buffer(Math.max(...all.map((p) => p.w)) + 2 * BORDER, Math.max(...all.map((p) => p.h)) + 2 * BORDER, true);
    const stamp = this.root();
    const print = stamp.addChild(new Sprite());
    print.blendMode = 'none';
    yield;

    for (let i = 0; i < roots.length; i++) {
      for (const { left, top, w, h, x, y } of pieces[i]) {
        const transform = new Matrix(scale, 0, 0, scale, BORDER - left, BORDER - top);
        this.renderer.render({ container: roots[i], target: tile, transform, clear: true, clearColor: CLEAR });
        const cut = new Texture({ source: tile.source, frame: new Rectangle(0, 0, w + 2 * BORDER, h + 2 * BORDER) });
        print.texture = cut;
        print.position.set(x - BORDER, y - BORDER);
        this.renderer.render({ container: stamp, target: full, clear: false });
        cut.destroy();
        yield;
      }
    }

    const half = this.page(width / 2, height / 2);
    print.texture = full;
    print.position.set(0, 0);
    print.scale.set(0.5);
    this.renderer.render({ container: stamp, target: half, clear: true, clearColor: CLEAR });
    yield;

    this.tidy();
    this.pictures.forEach(({ id }, i) => {
      const baked = pieces[i].map(({ left, top, w, h, x, y }): Baked => ({
        full: new Texture({ source: full.source, frame: new Rectangle(x, y, w, h), label: id }),
        half: new Texture({ source: half.source, frame: new Rectangle(x / 2, y / 2, w / 2, h / 2), label: id }),
        scale,
        bounds: { x: left / scale, y: top / scale, w: w / scale, h: h / scale },
      }));
      this.baked.set(id, baked);
    });
  }

  private root(): Container {
    const root = new Container();
    this.containers.add(root);
    return root;
  }

  private buffer(width: number, height: number, antialias = false): Texture {
    const buffer = target(width, height, antialias);
    this.buffers.add(buffer);
    return buffer;
  }

  private page(width: number, height: number): Texture {
    const page = target(width, height);
    this.pages.push(page);
    return page;
  }

  private tidy(): void {
    // PixiJS keeps every drawing, cut into triangles, until it is told to give up that as well.
    for (const root of this.containers) root.destroy({ children: true, context: true });
    this.containers.clear();
    for (const buffer of this.buffers) buffer.destroy(true);
    this.buffers.clear();
  }
}
