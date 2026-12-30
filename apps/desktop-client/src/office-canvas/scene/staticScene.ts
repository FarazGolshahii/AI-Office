// The room on the canvas (plan P3.3). It is baked into one texture, and baked again only when the
// floor plan, the theme or the screen's density changes, or when the graphics context was lost.
// Board cards and rack lights are drawn on top of it and never touch it.

import { Container, Sprite, type Renderer } from 'pixi.js';
import type { FloorLayout } from '../../protocol';
import type { BoardCounts } from '../floorModel';
import { getFloorPalette, type FloorMode } from '../palette';
import { depthKey } from '../projection';
import { Bake, type Baked } from './bake';
import { BoardWall } from './boardWall';
import type { SoftShape } from './glows';
import { effectiveDensity } from './pagePlan';
import { RackLeds } from './racks';
import { roomKey, scenePictures, slabShadow, slabShadowKey, slabShadowShape, type ScenePicture } from './room';

/** Something in the room people can walk around. */
export interface Standing {
  readonly node: Container;
  /** Painter's key: what has the greater one is nearer to the viewer. */
  readonly k: number;
}

interface Scene {
  layout: FloorLayout;
  mode: FloorMode;
  density: number;
  /** Changes with anything that has to be baked again. */
  key: string;
}

/** A scene that is being baked, or was. */
interface Build {
  scene: Scene;
  pictures: ScenePicture[];
  shadow: Sprite;
  bake: Bake;
}

export class StaticScene {
  /** Behind everything: the slab's shadow, the room and the cards on its board. */
  readonly back = new Container();
  /** What stands in the room. A new list whenever the room was built. */
  standing: readonly Standing[] = [];
  /** How often the room was built: once for every change that needs it. */
  builds = 0;
  private wanted: Scene | null = null;
  private coming: Build | null = null;
  private shown: Build | null = null;
  private pieces: { sprite: Sprite; baked: Baked }[] = [];
  private contexts = 0;
  private scale = Infinity;
  private readonly board = new BoardWall();
  private racks: RackLeds[] = [];
  private counts: BoardCounts | null = null;
  private runners = 0;
  private shadowMask: { key: string; shape: SoftShape } | null = null;
  /** Delays starting a replacement bake by one frame so theme restyles don't stack on top of it. */
  private deferred = false;

  /** What to show from now on. Returns true if the desired scene changed. */
  setScene(layout: FloorLayout, mode: FloorMode, density: number): boolean {
    const effDensity = effectiveDensity(density);
    const key = `${this.contexts} ${effDensity} ${roomKey(layout, mode)}`;
    const changed = this.wanted?.key !== key;
    this.wanted = { layout, mode, density: effDensity, key };
    // The newest wish wins: discard any stale in-flight bake immediately even without calling `step`.
    if (this.coming && this.coming.scene.key !== key) this.giveUp();
    if (changed) this.deferred = false;
    return changed;
  }

  /** The graphics context is gone: drop dead textures and pending staging buffers so nothing floats in space. */
  contextLost(): void {
    this.giveUp();
    this.clear();
    this.deferred = false;
  }

  /** The graphics context was lost and is back: whatever was baked is blank now. */
  contextRestored(): void {
    this.contexts++;
    this.giveUp();
    this.clear();
    this.deferred = false;
    if (this.wanted) this.setScene(this.wanted.layout, this.wanted.mode, this.wanted.density);
  }

  setBoard(counts: BoardCounts): boolean {
    this.counts = counts;
    return this.hangCards();
  }

  setRunners(busy: number): boolean {
    this.runners = busy;
    let changed = false;
    for (const rack of this.racks) if (rack.setRunners(busy)) changed = true;
    return changed;
  }

  /** Whether any light blinks. */
  get blinks(): boolean {
    return this.racks.some((rack) => rack.blinks);
  }

  /** How bright the blinking lights are right now, 0 … 1. */
  setBrightness(level: number): void {
    for (const rack of this.racks) rack.setBrightness(level);
  }

  /** How large the floor is drawn, in screen px per world px. Small views show the pictures at half size. */
  setScale(scale: number): void {
    this.scale = scale;
    const small = this.small;
    for (const { sprite, baked } of this.pieces) if (sprite.texture !== (small ? baked.half : baked.full)) place(sprite, baked, small);
  }

  /** Whether something has to be baked. Then every frame has to call `step`. */
  get pending(): boolean {
    return this.wanted !== null && this.wanted.key !== this.shown?.scene.key;
  }

  /** Bakes for about `budget` ms. What is shown stays until everything new is ready. */
  step(renderer: Renderer, budget: number): void {
    if (this.coming && this.coming.scene.key !== this.wanted?.key) {
      // The newest wish wins: what was half done for an older one is thrown away.
      this.giveUp();
    }
    if (!this.wanted || !this.pending) return;
    if (!this.coming) {
      if (this.shown !== null && !this.deferred) {
        this.deferred = true;
        return;
      }
      const { layout, mode, density } = this.wanted;
      const pictures = scenePictures(layout, mode);
      const maskKey = slabShadowKey(layout);
      if (this.shadowMask?.key !== maskKey) {
        this.shadowMask = { key: maskKey, shape: slabShadowShape(layout) };
      }
      const shadow = slabShadow(layout, mode, this.shadowMask.shape);
      this.coming = { scene: this.wanted, pictures, shadow, bake: new Bake(renderer, pictures, density) };
    } else {
      try {
        if (this.coming.bake.step(budget)) this.show(this.coming);
      } catch (error) {
        this.giveUp();
        throw error;
      }
    }
  }

  destroy(): void {
    this.giveUp();
    this.wanted = null;
    this.shadowMask = null;
    this.clear();
    this.board.node.destroy({ context: true });
    this.back.destroy();
  }

  /** Swaps the whole room, old for new, between two frames. */
  private show(build: Build): void {
    this.clear();
    this.shown = build;
    this.coming = null;
    this.deferred = false;
    this.builds++;
    const { layout } = build.scene;
    this.back.addChild(build.shadow, ...this.sprites('room'), this.board.node);

    const racks = layout.furniture.filter((f) => f.kind === 'RACK');
    this.racks = racks.map((f, i) => new RackLeds(i, f.x, f.y));
    this.standing = build.pictures.flatMap(({ id, stands }) => {
      if (stands.length === 0) return [];
      const lights = this.racks[racks.findIndex((f) => f.id === id)]?.node;
      return this.sprites(id).map((sprite, i): Standing => {
        const node = new Container();
        node.addChild(sprite);
        if (lights) node.addChild(lights);
        const { x, y, w, d } = stands[i];
        return { node, k: depthKey(x + w / 2, y + d / 2) };
      });
    });
    this.setRunners(this.runners);
    this.hangCards();
  }

  /** New sprites for the pieces of a picture. */
  private sprites(id: string): Sprite[] {
    return (this.shown?.bake.baked.get(id) ?? []).map((baked) => {
      const sprite = place(new Sprite(), baked, this.small);
      this.pieces.push({ sprite, baked });
      return sprite;
    });
  }

  private get small(): boolean {
    return this.shown !== null && this.scale * 2 <= this.shown.bake.scale;
  }

  private hangCards(): boolean {
    if (!this.shown || !this.counts) return false;
    const { layout, mode } = this.shown.scene;
    return this.board.show(layout.furniture.find((f) => f.kind === 'SPRINT_BOARD'), this.counts, getFloorPalette(mode));
  }

  private giveUp(): void {
    this.coming?.shadow.destroy();
    this.coming?.bake.destroy();
    this.coming = null;
  }

  private clear(): void {
    this.back.removeChild(this.board.node);
    for (const child of this.back.removeChildren()) child.destroy();
    for (const { node } of this.standing) node.destroy({ children: true, context: true });
    this.standing = [];
    this.racks = [];
    this.pieces = [];
    this.shown?.bake.destroy();
    this.shown = null;
  }
}

/** Shows a baked piece where it belongs. */
function place(sprite: Sprite, { full, half, bounds }: Baked, small: boolean): Sprite {
  sprite.texture = small ? half : full;
  sprite.position.set(bounds.x, bounds.y);
  sprite.setSize(bounds.w, bounds.h);
  return sprite;
}
