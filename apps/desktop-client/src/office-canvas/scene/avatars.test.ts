// @vitest-environment node
// People of plan P3.4 against `design/Office-Iso.dc.html`: everyone in the drawing, seated, standing
// and walking, with their halos, shape by shape and in the same order of painting.

import { Container } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { VISIBLE_STATES } from '../../design/status';
import { floorLayout } from '../fixtures';
import type { Look } from '../floorModel';
import { hitTest, personTarget, type Pose } from '../hitTest';
import { parseColor, STATE_COLORS, type FloorMode, type HairStyle } from '../palette';
import { project } from '../projection';
import { artboardParts, artboardTables, random, repoFile, ROOM_THINGS } from '../testing';
import { avatarPictures, Figure, Halo, pulseOutline, SPECKS, StandingFigure } from './avatars';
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

it('the specks of a burst end where DS-Floor-Kit has them', () => {
  const [, card] = /<section(?:(?!<section)[\s\S])*?>((?:(?!<section)[\s\S])*?Handoff burst)/.exec(repoFile('design/DS-Floor-Kit.dc.html'))!;
  const burst = card.slice(card.lastIndexOf('height: 52px'));
  const drawn = [...burst.matchAll(/left: calc\(50% ([+-]) (\d+)px\); top: (\d+)px; width: (\d+)px; height: (\d+)px; border-radius: 999px; background: (#\w{6})/g)].map(([, sign, left, top, w, h, css]) => {
    const [width, height] = [Number(w), Number(h)];
    // From the middle of the packet, which is in the middle of a field 52 px high.
    return { x: (sign === '-' ? -1 : 1) * Number(left) + width / 2, y: Number(top) + height / 2 - 26, size: width, css };
  });
  expect(drawn).toEqual(SPECKS);
});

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

  // DS-Floor-Kit: "Handoff burst. Four blue specks for 400 ms when a packet lands."
  it('let four specks fly from the packet when it lands', () => {
    const mia = upright('mia', 9.2, 11.05);
    const before = shown(mia.node);
    const [px, py] = project(9.2, 11.05);
    /** Where the specks are, from the middle of the packet. */
    const specks = (share: number) => {
      mia.burst(share);
      const drawn = shown(mia.node);
      expect(drawn.slice(0, before.length)).toEqual(before);
      return drawn.slice(before.length).map(({ at: [x, y, r], colour, opacity }) => ({ x: +(x - px - 14.5).toFixed(6), y: +(y - py + 54).toFixed(6), size: 2 * r, colour, opacity }));
    };
    expect(specks(0).map(({ x, y, opacity }) => [x, y, opacity])).toEqual(Array(4).fill([0, 0, 1]));
    expect(specks(0.999).map(({ x, y, size, colour }) => [Math.round(2 * x) / 2, Math.round(2 * y) / 2, size, colour])).toEqual(SPECKS.map(({ x, y, size, css }) => [x, y, size, parseColor(css).hex]));
    const [half] = specks(0.5);
    expect([half.x / SPECKS[0].x, half.y / SPECKS[0].y, half.opacity].map((v) => +v.toFixed(2))).toEqual([0.88, 0.88, 0.68]);
    // All of them are gone at the end, and none is left for the next walk.
    expect(specks(1)).toEqual([]);
    mia.burst(0.9);
    mia.burst(null);
    expect(shown(mia.node)).toEqual(before);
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

  // Issue #7: "State halo ellipse (`0.14` day / `0.22` night alpha) + dashed selection ring".
  it.each([
    ['nobody', 0],
    ['nora', 17],
    ['theo', 17],
    ['mia', 13],
    ['sam', 13],
  ])('have a halo in the colour of their state, and a dashed ring while selected (%s)', (selected, dashes) => {
    const drawn = artboardParts('live', mode, selected);
    const halos = [...TEAM.filter((id) => id !== 'mia').map((id) => [id, 'seated'] as const), ['mia', 'standing'] as const, ['sam', 'standing'] as const].map(([id, pose]) => {
      const halo = new Halo(prints, pose, pulseOutline(pose));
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

  // DS-Layout's pulse is a shadow without blur: a ring that begins at the edge of the halo. Here it
  // lies on the floor.
  it.each<Pose>(['seated', 'standing'])('have a ring around their halo that pulses while they work (%s)', (pose) => {
    const outline = pulseOutline(pose);
    const [kai, mia] = [new Halo(prints, pose, outline), new Halo(prints, pose, outline)];
    kai.show('working', false);
    mia.show('working', true);
    const [still] = [shown(kai.node)];
    const [{ at }] = still;
    for (const [width, opacity] of [
      [10, 0.1],
      [4, 0.3],
    ]) {
      outline.grow(width);
      for (const halo of [kai, mia]) halo.setPulse(opacity);
      const [ring, ...rest] = shown(kai.node);
      expect(rest).toEqual(still);
      expect(ring).toMatchObject({ kind: 'ring', colour: parseColor(STATE_COLORS.working.ring).hex, opacity });
      // It is as wide as the pulse to the sides, half as wide up and down, and starts where the
      // halo ends.
      expect(ring.at.map((v) => +v.toFixed(4))).toEqual([0, 0, at[2], at[3], at[2] + width, at[3] + width / 2].map((v) => +v.toFixed(4)));
      expect(shown(mia.node)[0]).toEqual(ring);
    }
    // Everybody else has none, and neither has a pulse that has faded or not begun.
    for (const state of VISIBLE_STATES) {
      kai.show(state, false);
      expect(shown(kai.node).some((s) => s.kind === 'ring'), state).toBe(state === 'working');
    }
    kai.show('working', false);
    kai.setPulse(0);
    expect(shown(kai.node)).toEqual(still);
    kai.setPulse(1);
    outline.grow(0);
    expect(shown(kai.node)).toEqual(still);
  });

  // Plan P3.2: `hitTest` finds people by an outline. It has to be around what is drawn here.
  it.each<[Pose, () => Shape[]]>([
    ['seated', () => shown(seated('lena', 0).chair.node)],
    ['standing', () => shown(upright('lena', SLOTS[0].seat.x, SLOTS[0].seat.y).node)],
  ])('are found where they are drawn: %s', (pose, draw) => {
    // The shade on the floor is not part of anybody.
    const [, ...body] = draw();
    const { x, y } = SLOTS[0].seat;
    const target = [personTarget('lena', x, y, pose)];
    const [px, py] = project(x, y);
    const rnd = random(4);
    const count = { both: 0, drawing: 0, outline: 0 };
    for (let i = 0; i < 40_000; i++) {
      const at = [px - 30 + rnd() * 60, py - 110 + rnd() * 120] as const;
      const [drawn, found] = [body.some((s) => covers(s, ...at)), hitTest(target, ...at) !== null];
      if (drawn && found) count.both++;
      else if (drawn) count.drawing++;
      else if (found) count.outline++;
    }
    // Every px of them, and little more: the gaps beside their arms and between their legs.
    expect(count.drawing).toBe(0);
    expect(count.outline / count.both).toBeLessThan(0.35);
  });
});
