// @vitest-environment node
// Sprites that keep to their pictures (plan P3.3, P3.4): through new bakes, zooming and changes.

import { Texture } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { SCALE_MAX } from '../camera';
import { Bake, type Picture } from './bake';
import { drawing, fill } from './isoBox';
import { Prints } from './prints';
import { RecordingRenderer } from './testing';

/** A rectangle that is not at the origin, in two pieces if it has a cut. */
const picture = (id: string, x: number, y: number, w: number, h: number, cuts?: number[]): Picture => ({
  id,
  cuts,
  parts: [
    () => {
      const g = drawing();
      fill(g, [[[x, y], [x + w, y], [x + w, y + h], [x, y + h]]], '#FFFFFF');
      return g;
    },
  ],
});

function bake(...pictures: Picture[]) {
  const work = new Bake(new RecordingRenderer().pixi, pictures, 1);
  while (!work.step(1000));
  return work;
}
const FIRST = [picture('desk', -20, -30, 60, 40), picture('chair', 5, -50, 20, 50), picture('wall', 0, 0, 80, 30, [40])];

describe('prints', () => {
  it('put a picture where the sprite is: its origin on the sprite’s place', () => {
    const { baked } = bake(...FIRST);
    const prints = new Prints();
    prints.load(baked);
    const desk = prints.sprite('desk');
    desk.position.set(100, 200);
    const { x, y, w, h } = baked.get('desk')![0].bounds;
    const { minX, minY, maxX, maxY } = desk.getBounds();
    [minX - (100 + x), minY - (200 + y), maxX - (100 + x + w), maxY - (200 + y + h)].forEach((off) => expect(off).toBeCloseTo(0, 6));
    expect(desk.texture).toBe(baked.get('desk')![0].full);
  });

  it('give a sprite for every piece of a picture, and none for a picture there is not', () => {
    const { baked } = bake(...FIRST);
    const prints = new Prints();
    prints.load(baked);
    expect(prints.pieces('wall').map((s) => s.texture)).toEqual(baked.get('wall')!.map((b) => b.full));
    expect(prints.pieces('window')).toEqual([]);
  });

  it('change a sprite over to another picture and leave its place, tint and opacity alone', () => {
    const { baked } = bake(...FIRST);
    const prints = new Prints();
    prints.load(baked);
    const sprite = prints.sprite('desk');
    sprite.position.set(7, 8);
    sprite.tint = 0x123456;
    sprite.alpha = 0.5;
    prints.show(sprite, 'chair');
    expect(sprite.texture).toBe(baked.get('chair')![0].full);
    expect([sprite.x, sprite.y, sprite.tint, sprite.alpha]).toEqual([7, 8, 0x123456, 0.5]);
    expect(sprite.width).toBeCloseTo(baked.get('chair')![0].bounds.w, 6);
  });

  it('move every sprite over to new pictures at once, the ones made before there were any too', () => {
    const prints = new Prints();
    const early = prints.sprite('chair');
    const [old, next] = [bake(...FIRST), bake(picture('desk', 0, 0, 10, 10), picture('chair', 0, 0, 30, 90))];
    prints.load(old.baked);
    const late = prints.sprite('desk');
    expect([early.texture, late.texture]).toEqual([old.baked.get('chair')![0].full, old.baked.get('desk')![0].full]);
    prints.load(next.baked);
    expect([early.texture, late.texture]).toEqual([next.baked.get('chair')![0].full, next.baked.get('desk')![0].full]);
    expect(early.height).toBeCloseTo(next.baked.get('chair')![0].bounds.h, 6);
    // Nobody needs the old ones any more.
    old.destroy();
    expect([early, late].map((s) => s.texture.destroyed)).toEqual([false, false]);
  });

  it('show the copy at half size when the floor is drawn at less than half, old sprites and new ones', () => {
    const { baked } = bake(...FIRST);
    const prints = new Prints();
    prints.load(baked);
    const sprite = prints.sprite('desk');
    const at = () => Object.values(sprite.getBounds()).slice(0, 4).map((v) => +v.toFixed(6));
    const place = at();
    prints.setScale(SCALE_MAX / 2);
    expect([sprite.texture, prints.sprite('chair').texture]).toEqual([baked.get('desk')![0].half, baked.get('chair')![0].half]);
    expect(at()).toEqual(place);
    prints.setScale(SCALE_MAX / 2 + 0.001);
    expect(sprite.texture).toBe(baked.get('desk')![0].full);
  });

  it('let go of sprites that were destroyed', () => {
    const { baked } = bake(...FIRST);
    const prints = new Prints();
    prints.load(baked);
    const sprite = prints.sprite('desk');
    sprite.destroy();
    // Touching it now would throw.
    prints.setScale(0.1);
    prints.load(new Map());
  });

  it('clears to Texture.EMPTY on context loss and restores all tracked sprites on load', () => {
    const { baked } = bake(...FIRST);
    const prints = new Prints();
    prints.load(baked);
    const sprite = prints.sprite('desk');
    prints.clear();
    expect(sprite.texture).toBe(Texture.EMPTY);
    const rebuilt = bake(...FIRST);
    prints.load(rebuilt.baked);
    expect(sprite.texture).toBe(rebuilt.baked.get('desk')![0].full);
  });
});
