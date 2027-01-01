// Who shows which baked picture (plan P3.3, P3.4). Pictures are baked again for another theme,
// floor plan or screen density, and after the graphics context was lost. The sprites on the floor
// stay: each keeps to its picture through every bake, and through zooming, where small views show
// the half-size copy. A sprite's position is where the picture's (0, 0) goes.

import { Sprite, Texture } from 'pixi.js';
import type { Baked } from './bake';

export type Pictures = ReadonlyMap<string, readonly Baked[]>;

export class Prints {
  private pictures: Pictures = new Map();
  /** Every sprite in use, with its picture and which piece of it. */
  private readonly shown = new Map<Sprite, readonly [id: string, piece: number]>();
  private scale = Infinity;

  /** A sprite that shows a picture. It lets go of it when it is destroyed. */
  sprite(id: string, piece = 0): Sprite {
    const sprite = new Sprite();
    sprite.once('destroyed', () => this.shown.delete(sprite));
    this.show(sprite, id, piece);
    return sprite;
  }

  /** A sprite for each piece of a picture, from left to right. */
  pieces(id: string): Sprite[] {
    return (this.pictures.get(id) ?? []).map((_, i) => this.sprite(id, i));
  }

  /** Lets a sprite show another picture. Returns true if its picture changed. */
  show(sprite: Sprite, id: string, piece = 0): boolean {
    const now = this.shown.get(sprite);
    if (now?.[0] === id && now[1] === piece) return false;
    this.shown.set(sprite, [id, piece]);
    this.place(sprite, id, piece);
    return true;
  }

  /** Drops baked references on context loss while keeping live sprites registered for the next `load`. */
  clear(): void {
    this.pictures = new Map();
    for (const sprite of this.shown.keys()) {
      if (!sprite.destroyed) sprite.texture = Texture.EMPTY;
    }
  }

  /** New pictures. Everybody who showed one of the old ones changes over at once. */
  load(pictures: Pictures): void {
    this.pictures = pictures;
    this.placeAll();
  }

  /** How large the floor is drawn, in screen px per world px. */
  setScale(scale: number): void {
    if (scale === this.scale) return;
    this.scale = scale;
    this.placeAll();
  }

  private placeAll(): void {
    for (const [sprite, [id, piece]] of this.shown) this.place(sprite, id, piece);
  }

  private place(sprite: Sprite, id: string, piece: number): void {
    if (sprite.destroyed) return;
    const baked = this.pictures.get(id)?.[piece];
    if (!baked) {
      sprite.texture = Texture.EMPTY;
      return;
    }
    const { full, half, scale, bounds } = baked;
    const texture = this.scale * 2 <= scale ? half : full;
    if (sprite.texture === texture) return;
    sprite.texture = texture;
    sprite.anchor.set(-bounds.x / bounds.w, -bounds.y / bounds.h);
    sprite.setSize(bounds.w, bounds.h);
  }
}
