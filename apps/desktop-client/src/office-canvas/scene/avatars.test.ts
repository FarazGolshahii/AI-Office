// @vitest-environment node
// People of plan P3.4 against `design/Office-Iso.dc.html`: everyone in the drawing, seated, standing
// and walking, with their halos, shape by shape and in the same order of painting.

import { Container } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { VISIBLE_STATES } from '../../design/status';
import { floorLayout } from '../fixtures';
import type { Look } from '../floorModel';
import { personOutline, type Pose } from '../hitTest';
import type { FloorMode, HairStyle } from '../palette';
import { contains, project } from '../projection';
import { artboardParts, artboardTables, random, ROOM_THINGS } from '../testing';
import { avatarPictures, Figure, Halo, StandingFigure } from './avatars';
import { deskPictures, Workplace } from './desks';
import { covers, difference, NONE, paintedBy, printsOf, shapesOf, shownBy, type Shape } from './testing';

const MODES: readonly FloorMode[] = ['day', 'night'];
/** The team in the order of their desks. */
const TEAM = ['nora', 'omar', 'lena', 'theo', 'kai', 'ravi', 'mia', 'sara'];
const SLOTS = floorLayout(8).desk_slots;
/** After eight desks with their chairs the artboard has whoever walks, and Sam. */
const NEXT = ROOM_THINGS + 16;
const BUG_REPORT = '#E5484D';

/** How the artboard dresses somebody. */
function lookOf(id: string): Look {
  const { shirt, hi, lo, skin, hair, style } = artboardTables('day').PPL[id];
  return { shirt, hi, lo, skin, hair, style: style as HairStyle };
}

/** The same shape seen in a mirror that stands at world x = 0. */
function mirrored({ at: [x, ...rest], ...shape }: Shape): Shape {
  return { ...shape, at: [shape.kind === 'pill' ? -x - rest[1] : -x, ...rest] };
}

describe.each(MODES)('people by %s', (mode) => {
  const pictures = [...deskPictures(mode), ...avatarPictures(mode)];
  const shapes = shapesOf(pictures);
  const prints = printsOf(pictures);
  const shown = (node: Container) => shownBy(node, shapes);
  const live = artboardParts('live', mode);
  const done = artboardParts('done', mode);

  /** Somebody in the chair of a desk. */
  function seated(id: string, slot: number): Workplace {
    const place = new Workplace(prints);
    place.show({ ...SLOTS[slot], state: 'idle', papers: 0 });
    const figure = new Figure(prints, 'seated');
    figure.dress(lookOf(id));
    place.seat.addChild(figure.node);
    return place;
  }
  /** Somebody on their feet at a point of the floor. */
  function upright(id: string, x: number, y: number): StandingFigure {
    const figure = new StandingFigure(prints);
    figure.dress(lookOf(id));
    figure.node.position.set(...project(x, y));
    return figure;
  }

  it('sit in their chairs with their own shirt, skin and hair', () => {
    TEAM.forEach((id, slot) => expect(difference(shown(seated(id, slot).chair.node), paintedBy(done.objs[ROOM_THINGS + 2 * slot + 1].sh)), id).toEqual(NONE));
    expect(new Set(TEAM.map((id) => lookOf(id).style)).size).toBe(3);
  });

  it('stand at the board', () => {
    expect(difference(shown(upright('sam', 1.35, 3.85).node), paintedBy(done.objs[NEXT].sh))).toEqual(NONE);
  });

  it('walk with a packet in their hand', () => {
    const mia = upright('mia', 9.2, 11.05);
    mia.step(0.25);
    mia.carry(BUG_REPORT);
    expect(difference(shown(mia.node), paintedBy(live.objs[NEXT].sh))).toEqual(NONE);
    mia.carry(null);
    expect(shown(mia.node)).toHaveLength(paintedBy(live.objs[NEXT].sh).length - 3);
  });

  it('put one foot before the other, twice for every tile, and both on the floor when they stop', () => {
    const kai = new StandingFigure(prints);
    const legs = (walked: number) => {
      kai.step(walked);
      return shown(kai.node.children[0] as Container);
    };
    const [still, left, right] = [legs(0), legs(0.01), legs(0.5)];
    expect(difference(right, left.map(mirrored))).toEqual(NONE);
    expect(difference(left, still)).not.toEqual(NONE);
    for (const [walked, wanted] of [
      [0.49, left],
      [0.99, right],
      [1, still],
      [1.2, left],
      [6.7, right],
      [7, still],
    ] as const) {
      expect(legs(walked), String(walked)).toEqual(wanted);
    }
  });

  it('look the same whatever they wore before', () => {
    const looks = [...TEAM, 'sam'].map(lookOf);
    const wrong: string[] = [];
    for (const pose of ['seated', 'standing'] as const) {
      const used = new Figure(prints, pose);
      const fresh = looks.map((look) => {
        const figure = new Figure(prints, pose);
        figure.dress(look);
        return shown(figure.node);
      });
      for (const from of looks) {
        looks.forEach((to, i) => {
          used.dress(from);
          used.dress(to);
          if (JSON.stringify(shown(used.node)) !== JSON.stringify(fresh[i])) wrong.push(`${pose}: ${from.shirt} → ${to.shirt}`);
        });
      }
    }
    expect(wrong).toEqual([]);
  });

  // Row 7.7: "Halo 0.14 day / 0.22 night, dashed selection ring".
  it.each([
    ['nobody', 0],
    ['nora', 17],
    ['theo', 17],
    ['mia', 13],
    ['sam', 13],
  ])('have a halo in the colour of their state, and a dashed ring while selected (%s)', (selected, dashes) => {
    const drawn = artboardParts('live', mode, selected);
    const halos = [...TEAM.filter((id) => id !== 'mia').map((id) => [id, 'seated'] as const), ['mia', 'standing'] as const, ['sam', 'standing'] as const].map(([id, pose]) => {
      const halo = new Halo(prints, pose);
      halo.show(drawn.st[id], id === selected);
      const { seat } = SLOTS[TEAM.indexOf(id)] ?? {};
      const at = id === 'mia' ? { x: 9.2, y: 11.05 } : (seat ?? { x: 1.35, y: 3.85 });
      halo.node.position.set(...project(at.x, at.y));
      return shown(halo.node);
    });
    // Before them the artboard has the light, the rugs and Mia's route.
    const wanted = paintedBy(drawn.dec.slice(8));
    expect(difference(halos.flat(), wanted)).toEqual(NONE);
    expect(wanted.filter((s) => s.dash)).toHaveLength(dashes);
    expect(new Set(Object.values(drawn.st)).size).toBe(VISIBLE_STATES.length);
  });

  // Plan P3.2: `hitTest` finds people by an outline. It has to be around what is drawn here.
  it.each<[Pose, () => Shape[]]>([
    ['seated', () => shown(seated('lena', 0).chair.node)],
    ['standing', () => shown(upright('lena', SLOTS[0].seat.x, SLOTS[0].seat.y).node)],
  ])('are found where they are drawn: %s', (pose, draw) => {
    // The shade on the floor is not part of anybody.
    const [, ...body] = draw();
    const { x, y } = SLOTS[0].seat;
    const outline = personOutline(x, y, pose);
    const [px, py] = project(x, y);
    const rnd = random(4);
    const count = { both: 0, drawing: 0, outline: 0 };
    for (let i = 0; i < 40_000; i++) {
      const at = [px - 30 + rnd() * 60, py - 110 + rnd() * 120] as const;
      const [drawn, found] = [body.some((s) => covers(s, ...at)), contains(outline, ...at)];
      if (drawn && found) count.both++;
      else if (drawn) count.drawing++;
      else if (found) count.outline++;
    }
    // Every px of them, and little more: the gaps beside their arms and between their legs.
    expect(count.drawing).toBe(0);
    expect(count.outline / count.both).toBeLessThan(0.35);
  });
});
